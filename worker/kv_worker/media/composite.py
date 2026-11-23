"""Shot compositor (PRD §4.7, FR-24): one key frame = the shot's first frame, no motion.

wall (texture x mood colour) → plate paint → props + cast (anchor, height table, flip for facing, z-order,
mood-coloured outline + shadow) → border.

Scale (2026-11-23): one character scale per location. The tallest cast member of ALL the shots at a location (the
`ref_tallest` the caller passes) is 32 % of the frame height at wide, so a character never changes size between shots
there. The plate is a full 16:9 scene: its painted ground line is the ground row (no cropping of the painted sky).

Camera (M3 review): the scene is laid out at wide scale; the shot size is a camera zoom on it (heights.ZOOM), plate and
figures together. The plate's ground line stays the anchor: zooming in lowers it in the frame (GROUND_DROP), so a
medium/close crop cuts empty wall above, never the ground. The zoom is pulled back until no cast member exceeds
MAX_CAST_H of the frame height (MAX_CAST_W of its width, for long figures). A medium/close shot with camera `push-in`
is reached by a smooth push (M4): its key frame is the FIRST frame, at wide scale, and camera.zoomEnd is the target.

Staging rules (M2 review / M3 review):
  dialogue: two standing characters at 35 % / 65 % of the width, facing each other (walkers/hoppers keep their
            facing); a single character stays within 40-60 %
  river:    an aquatic character in a river location stands IN the river band (stored on the plate by media.plate,
            detected from the plate paint when missing)
  caught:   a `bite` figure leaves the river band, comes to the bank edge (the held figure's base, a hair lower),
            its jaw tip is moved onto the hind foot of the figure it holds and it is drawn in front;
            with nobody to hold it clamps onto the nearest prop's base, or the painted landmark at the ground (the
            banyan root, s29)
  beside:   an aquatic character with a bride prop (hug, fallen bride) leaves the river, comes up on the bank edge right
            beside her, facing her, snout touching her near side, in front
  ride:     an entry with `on: <key>` sits on that carrier's back (its base on the carrier's top edge at the rider's x)
  fit:      props shrink to fit between the borders and move fully inside the frame
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageOps

from .cutout import PAD, outline_shadow
from .heights import LENGTH_DIV, WIDE_FRAC, ZOOM, is_length
from .plate import mood_wall, plate_colours, recolour_mood

W, H = 1920, 1080
COMPOSITOR_VERSION = 7  # part of the inputs hash: bump when the staging rules change
ANCHOR_X = {"left": 0.16, "center-left": 0.33, "center": 0.50, "center-right": 0.67, "right": 0.84}
DIALOGUE_X = (0.35, 0.65)  # two characters facing each other
SINGLE_X = (0.40, 0.60)  # a lone character stays centre-ish
GROUND_DROP = {"wide": 0.0, "medium": 0.06, "close": 0.10}  # the ground row moves down as the camera zooms in
MAX_CAST_H, MAX_CAST_W = 0.50, 0.60  # no single character taller than half the frame (or wider than 60 %)
BORDER_ROWS = (65, 1015)  # inner rows of assets/style/warli-border.png (top/bottom strips only)
MARGIN = 14  # px kept clear of the border / frame edge
RIVER_BAND = (0.04, 0.12)  # fallback band (fraction of H below the ground row at zoom 1) without a plate
RIVER_DEPTH = 0.7  # a swimmer's base sits this far down the (usable part of the) river band
RIVER_USE = 0.14  # ... where the usable part is at most this fraction of H (x zoom): a band running off the plate is not all water
RIDE_SINK = 0.08  # a rider's base sinks this fraction of the carrier's height into its back
CAUGHT_OVERLAP = 0.06  # the jaw tip reaches this fraction of the held figure's width past its hind foot
ROOT_OVERLAP = 0.05  # ... or this fraction of a bitten prop's width into its base
CONTACT_DROP = 0.012  # a figure in contact with another stands this fraction of H lower (in front of it) on the same bank edge
BEHIDE_OVERLAP = 0.10  # a crocodile's snout reaches this fraction of the bride's width into her near side
BEHIDE = re.compile(r"bride", re.I)  # props a crocodile comes up to on the bank (the hug, the fallen bride)
PULL_OUT_ZOOM = 0.06  # pull-out starts zoomed in by 6 % x intensity (key frame = first frame)
NO_FACE_SWAP = {"walk_in", "walk_out", "hop", "jab"}  # moving away / lunging: keep the planned facing


@dataclass
class Item:
    """One prop or cast member to place. `cut` is the plain cropped cut-out (figure fills it), facing right."""
    kind: str  # "prop" | "cast"
    key: str  # character / prop key
    height_key: str
    cut: Image.Image
    ref_size: tuple[int, int]  # reference frame (w, h) for the size factor: one factor for all frames of a character
    anchor: str = "center"
    facing: str = "right"
    z: float = 0
    offset: tuple[float, float] = (0.0, 0.0)  # px at 1080p
    behavior: str | None = None
    on: str | None = None
    river: bool = False
    frame: str | None = None
    placed: dict = field(default_factory=dict)


def tallest_key(items: list[Item], values: dict) -> str | None:
    cast = [i for i in items if i.kind == "cast"] or items
    if not cast:
        return None

    def standing(k: str) -> float:
        v = values.get(k, 1.0)
        return v / LENGTH_DIV if is_length(k) else v

    return max(cast, key=lambda i: standing(i.height_key)).height_key


def size_factor(item: Item, table: dict, tallest: str | None, frame_h: int = H) -> float:
    """Scale for this item's cut-out at the wide (zoom 1) scale: height (or width for *Length keys) from the table."""
    values = table["values"]
    rel = values.get(item.height_key, 1.0)
    if tallest:
        t = values.get(tallest, 1.0)
        target = rel * WIDE_FRAC * frame_h / (t / LENGTH_DIV if is_length(tallest) else t)
    else:
        target = rel * table["basePx"] * frame_h / table["frameH"]
    ref_w, ref_h = item.ref_size
    return target / max(1, ref_w if is_length(item.height_key) else ref_h)


def inner_rows(border: Image.Image | None) -> tuple[int, int]:
    """First and last+1 rows between the border's top and bottom strips (rows with no border paint)."""
    if border is None:
        return 0, H
    a = np.asarray(border.convert("RGBA").resize((W, H)).getchannel("A")) > 0
    free = np.nonzero(~a.any(axis=1))[0]
    return (int(free.min()), int(free.max()) + 1) if free.size else BORDER_ROWS


def river_band(plate: dict) -> tuple[float, float] | None:
    """River band rows (plate px): the band media.plate stored on the location, else detected on the paint."""
    b = plate.get("band")
    if b and b.get("found"):
        return float(b["y0"]), float(b["y1"])
    from .plate import plate_band  # plates split before bands were stored

    found = plate_band(np.asarray(plate["paint"].getchannel("A"), np.float32) / 255, plate["groundY"])
    return (float(found["y0"]), float(found["y1"])) if found["found"] else None


def landmark_span(paint: Image.Image, ground_y: float, scale: float, crop_x: float) -> tuple[float, float, float] | None:
    """Frame x-range of the biggest painted landmark standing on the ground line (the banyan's roots): the widest run of
    columns that are densely painted just above the ground stroke, plus the left edge of its trunk (the near-solid
    columns 10-40 % of the plate height above the ground, around the densest one). None when the plate has none."""
    a = np.asarray(paint.getchannel("A"), np.float32) / 255 > 0.5
    y1, y0 = int(ground_y - 0.015 * paint.height), int(ground_y - 0.075 * paint.height)
    dens = a[max(0, y0):max(1, y1)].mean(axis=0)
    dens = np.convolve(dens, np.ones(9) / 9, mode="same") > 0.40
    runs, start, gap = [], None, 0
    for x, on in enumerate(dens):
        if on:
            start = x if start is None else start
            gap = 0
        elif start is not None:
            gap += 1
            if gap > 14:
                runs.append((start, x - gap))
                start, gap = None, 0
    if start is not None:
        runs.append((start, len(dens) - 1 - gap))
    runs = [r for r in runs if r[1] - r[0] >= 0.03 * paint.width]
    if not runs:
        return None
    l, r = max(runs, key=lambda r: r[1] - r[0])
    up = a[max(0, int(ground_y - 0.40 * paint.height)):max(1, int(ground_y - 0.10 * paint.height)), l:r + 1].mean(axis=0)
    up = np.convolve(up, np.ones(5) / 5, mode="same")
    k = int(np.argmax(up))
    while k > 0 and up[k - 1] > 0.8 * up.max():
        k -= 1
    return l * scale - crop_x, r * scale - crop_x, (l + k) * scale - crop_x


def plate_scale(paint: Image.Image, plate_ground_y: float, world_ground: float, zoom: float) -> float:
    """Wide scale puts the plate's ground line on the world ground row; the camera zoom multiplies it."""
    return max(world_ground / max(1.0, plate_ground_y) * zoom, W / paint.width)


def plate_layer(paint: Image.Image, texture: Image.Image, plate_ground_y: float, mood_rgb, scale: float, ground_row: float,
                camera: dict, source: Image.Image | None = None, colours=None) -> tuple[Image.Image, dict]:
    """Wall x mood colour + paint at `scale`, its ground line on `ground_row`, cropped at the camera's first frame
    (pan-right starts at the left edge, pan-left at the right edge, others centred). Rows beyond the plate repeat the
    texture's edge row with no paint."""
    tex, pnt, info = plate_crop(paint, texture, plate_ground_y, scale, ground_row, camera)
    if source is not None:  # the original set, recoloured as a whole for the mood (day = untouched): every stroke kept
        src = source_crop(source, plate_ground_y, scale, ground_row, camera)
        wall_c, paint_c = colours if colours is not None else plate_colours(source, paint)
        out = recolour_mood(np.asarray(src), wall_c, paint_c, mood_rgb)
        return Image.fromarray(out, "RGB").convert("RGBA"), info
    wall = mood_wall(tex, mood_rgb).convert("RGBA")
    wall.alpha_composite(pnt)
    return wall, info


def _crop_box(w: int, h: int, plate_ground_y: float, scale: float, ground_row: float, camera: dict | None):
    pw = w * scale
    move = (camera or {}).get("move", "hold")
    x = 0.0 if move == "pan-right" else (pw - W) if move == "pan-left" else (pw - W) / 2
    sy0 = plate_ground_y - ground_row / scale
    return x, (x / scale, sy0, (x + W) / scale, sy0 + H / scale), pw


def source_crop(source: Image.Image, plate_ground_y: float, scale: float, ground_row: float, camera: dict | None,
                size: tuple[int, int] = (W, H)) -> Image.Image:
    """The original set image (RGB) cropped exactly like plate_crop's layers; rows beyond it repeat its edge row."""
    _, (sx0, sy0, sx1, sy1), _ = _crop_box(source.width, source.height, plate_ground_y, scale, ground_row, camera)
    top, bot = max(0, -int(np.floor(sy0))), max(0, int(np.ceil(sy1)) - source.height)
    src = source.convert("RGB")
    if top or bot:
        s2 = Image.new("RGB", (src.width, src.height + top + bot))
        s2.paste(src, (0, top))
        if top:
            s2.paste(src.crop((0, 0, src.width, 1)).resize((src.width, top)), (0, 0))
        if bot:
            s2.paste(src.crop((0, src.height - 1, src.width, src.height)).resize((src.width, bot)), (0, top + src.height))
        src, sy0, sy1 = s2, sy0 + top, sy1 + top
    box = (max(0.0, sx0), max(0.0, sy0), min(float(src.width), sx1), min(float(src.height), sy1))
    return src.resize(size, Image.LANCZOS, box=box)


def plate_crop(paint: Image.Image, texture: Image.Image, plate_ground_y: float, scale: float, ground_row: float,
               camera: dict, size: tuple[int, int] = (W, H)) -> tuple[Image.Image, Image.Image, dict]:
    """The frame-sized wall texture (L) and paint (RGBA) of plate_layer, kept apart (the renderer recolours the wall per
    frame for mood crossfades and shimmers the river). `size` resamples the same 1920x1080 view to another size."""
    pw = paint.width * scale
    move = (camera or {}).get("move", "hold")
    x = 0.0 if move == "pan-right" else (pw - W) if move == "pan-left" else (pw - W) / 2
    sx0, sx1 = x / scale, (x + W) / scale
    sy0 = plate_ground_y - ground_row / scale
    sy1 = sy0 + H / scale
    top, bot = max(0, -int(np.floor(sy0))), max(0, int(np.ceil(sy1)) - paint.height)
    if top or bot:  # pad the source so the crop box lies inside it
        t2 = Image.new("L", (paint.width, paint.height + top + bot))
        p2 = Image.new("RGBA", t2.size, (0, 0, 0, 0))
        t2.paste(texture, (0, top))
        p2.paste(paint, (0, top))
        if top:
            t2.paste(texture.crop((0, 0, paint.width, 1)).resize((paint.width, top)), (0, 0))
        if bot:
            t2.paste(texture.crop((0, paint.height - 1, paint.width, paint.height)).resize((paint.width, bot)), (0, top + paint.height))
        texture, paint, sy0, sy1 = t2, p2, sy0 + top, sy1 + top
    box = (max(0.0, sx0), max(0.0, sy0), min(float(paint.width), sx1), min(float(paint.height), sy1))  # rounding guard
    return texture.resize(size, Image.BILINEAR, box=box), paint.resize(size, Image.LANCZOS, box=box), {"scale": round(scale, 4), "plateW": round(pw), "cropX": round(x)}


def figure_alpha(img: Image.Image) -> np.ndarray:
    return np.asarray(img.getchannel("A"), np.float32) / 255 > 0.5


def _sprite(item: Item, f: float, wall_rgb) -> tuple[Image.Image, np.ndarray]:
    w, h = item.cut.size
    cut = item.cut.resize((max(1, round(w * f)), max(1, round(h * f))), Image.LANCZOS)
    if item.facing == "left":
        cut = ImageOps.mirror(cut)
    return outline_shadow(cut, wall_rgb), figure_alpha(cut)


def _paste(frame: Image.Image, spr: Image.Image, cx: float, base: float, fig_wh: tuple[int, int]) -> tuple[int, int]:
    """Figure bottom-centre at (cx, base); returns the figure's top-left (x0, y0) in frame coords."""
    fw, fh = fig_wh
    x0, y0 = round(cx - fw / 2), round(base - fh)
    _paste_clipped(frame, spr, x0 - PAD, y0 - PAD)
    return x0, y0


def _paste_clipped(frame: Image.Image, spr: Image.Image, x: int, y: int) -> None:
    """alpha_composite at (x, y), cropping whatever falls outside the frame (Pillow refuses negative offsets and
    sprites that overhang the right/bottom edge)."""
    sx0, sy0 = max(0, -x), max(0, -y)
    sx1, sy1 = min(spr.width, frame.width - x), min(spr.height, frame.height - y)
    if sx0 >= sx1 or sy0 >= sy1:
        return
    frame.alpha_composite(spr.crop((sx0, sy0, sx1, sy1)), (max(0, x), max(0, y)))


def standing_others(items: list[Item], me: Item) -> bool:
    """Another cast member that is not a biter or rider (a hug is a two-figure scene only when nobody else is there)."""
    return any(i.kind == "cast" and i is not me and i.on is None for i in items)


def jaw_tip_x(alpha: np.ndarray, facing: str) -> int:
    """Front-most opaque column of a figure (the snout of a crocodile facing that way), relative to its left edge."""
    cols = np.nonzero(alpha.any(axis=0))[0]
    return int(cols.max() if facing == "right" else cols.min())


def hind_foot_x(alpha: np.ndarray, facing: str) -> int:
    """Back-most opaque column in the bottom 12 % of the figure (its hind foot), relative to its left edge.
    For a prop seen from a biter facing `facing`, that is the near side of its base."""
    h = alpha.shape[0]
    low = alpha[int(h * 0.88):]
    cols = np.nonzero(low.any(axis=0))[0]
    if not cols.size:
        cols = np.nonzero(alpha.any(axis=0))[0]
    return int(cols.min() if facing == "right" else cols.max())


def back_top_y(alpha: np.ndarray, x: int, half_window: int) -> int | None:
    """Highest opaque row of a carrier around column x (its back), relative to its top edge."""
    x0, x1 = max(0, x - half_window), min(alpha.shape[1], x + half_window + 1)
    if x0 >= x1:
        return None
    rows = np.nonzero(alpha[:, x0:x1].any(axis=1))[0]
    return int(rows.min()) if rows.size else None


def _fig_wh(item: Item, f: float) -> tuple[float, float]:
    return item.cut.width * f, item.cut.height * f


def _set_facing(item: Item, facing: str, mood_rgb) -> None:
    if item.facing != facing:
        item.facing = facing
        item.placed["spr"], item.placed["alpha"] = _sprite(item, item.placed["f"], mood_rgb)


def compose_frame(*, items: list[Item], table: dict, shot_size: str, mood_rgb, camera: dict | None = None,
                  plate: dict | None = None, border: Image.Image | None = None, purpose: str | None = None,
                  ref_tallest: str | None = None, end_view: bool = False) -> tuple[Image.Image, dict]:
    """plate: {paint, texture, groundY} (plate pixel coords) or None (plain mood wall). ref_tallest: height key of the
    tallest cast member at the location (the one scale for every shot there). end_view: render a push-in at its target.
    Returns (1920x1080 RGB key frame, info with every placement, the camera and the staging rules applied)."""
    world_ground = (plate["groundY"] / plate["paint"].height if plate else table.get("groundLine", 0.70)) * H
    camera = camera or {"move": "hold", "intensity": 1}
    staging: list[str] = []
    in_top, in_bot = inner_rows(border)
    in_top, in_bot = in_top + MARGIN, in_bot - MARGIN

    # 1. camera zoom = the shot size, pulled back until no cast member exceeds half the frame
    tallest = ref_tallest if ref_tallest in table["values"] else tallest_key(items, table["values"])
    f1 = {id(it): size_factor(it, table, tallest) for it in items}
    zoom = ZOOM.get(shot_size, 1.0)
    for it in items:
        if it.kind != "cast":
            continue
        w1, h1 = _fig_wh(it, f1[id(it)])
        cap = min(MAX_CAST_H * H / max(1.0, h1), MAX_CAST_W * W / max(1.0, w1))
        if cap < zoom:
            staging.append(f"camera: zoom {zoom:.2f} → {cap:.2f} ({it.key} capped at {MAX_CAST_H:.0%} height / {MAX_CAST_W:.0%} width)")
            zoom = cap
    zoom_end = zoom
    push = (camera or {}).get("move") == "push-in" and zoom > 1.0 and not end_view
    if push:  # reached by a smooth push-in: the first frame is the wide framing, no hard size change
        zoom = 1.0
        staging.append(f"push-in: starts wide, eases to {zoom_end:.2f}")

    # a biter that has someone / something to grab, and a crocodile beside a bride, is on the bank edge, not in the river
    bride = next((p for p in items if p.kind == "prop" and BEHIDE.search(p.key)), None)
    beside = [i for i in items if i.kind == "cast" and i.river and i.behavior != "bite" and i.on is None and bride and not standing_others(items, i)]
    for it in items:
        if it.kind == "cast" and it.river and (it.behavior == "bite" or it in beside):
            it.river = False

    # 2. ground row: lower as the camera moves in (cuts empty wall above); a river band in use stays on screen
    ground = world_ground + (GROUND_DROP.get(shot_size, 0.0) * H if zoom > 1.0 else 0.0)
    scale = plate_scale(plate["paint"], plate["groundY"], world_ground, zoom) if plate else None
    band = None
    if any(it.river for it in items):
        rb = river_band(plate) if plate else None
        band = ((rb[0] - plate["groundY"]) * scale, (rb[1] - plate["groundY"]) * scale) if rb else (RIVER_BAND[0] * H * zoom, RIVER_BAND[1] * H * zoom)
        band = (band[0], min(band[1], band[0] + RIVER_USE * H * zoom))  # the usable water: its top part
        ground = min(ground, in_bot - (band[0] + RIVER_DEPTH * (band[1] - band[0])))
    ground = min(ground, in_bot)

    if plate:
        frame, pinfo = plate_layer(plate["paint"], plate["texture"], plate["groundY"], mood_rgb, scale, ground, camera,
                                   source=plate.get("source"), colours=plate.get("colours"))
    else:
        frame, pinfo = Image.new("RGBA", (W, H), tuple(mood_rgb) + (255,)), {"plain": True}

    # 3. size + base; a prop too big for the room between the border and the ground row shrinks on its own
    room_h, room_w = ground - in_top, W - 2 * MARGIN
    for it in items:
        f = f1[id(it)] * zoom
        if it.kind == "prop":
            w, h = _fig_wh(it, f)
            fit = min(1.0, room_h / max(1.0, h), room_w / max(1.0, w))
            if fit < 0.999:
                staging.append(f"fit: {it.key} x{fit:.2f} to stay inside the border")
                f *= fit
        spr, alpha = _sprite(it, f, mood_rgb)
        base = ground + it.offset[1] + (band[0] + RIVER_DEPTH * (band[1] - band[0]) if it.river else 0)
        it.placed = {"f": f, "spr": spr, "alpha": alpha, "fig": (alpha.shape[1], alpha.shape[0]), "cx": ANCHOR_X.get(it.anchor, 0.5) * W + it.offset[0], "base": base}
        if it.river:
            staging.append(f"river: {it.key} in the river band")

    # 4. dialogue staging (biters and riders are placed by their own rules)
    biters = [i for i in items if i.kind == "cast" and i.behavior == "bite"]
    standing = [i for i in items if i.kind == "cast" and i.on is None and i not in biters]
    if purpose == "dialogue" and not biters:
        if len(standing) == 2:
            pair = sorted(standing, key=lambda i: (i.placed["cx"], items.index(i)))
            for it, x, face in zip(pair, DIALOGUE_X, ("right", "left")):
                it.placed["cx"] = x * W + it.offset[0]
                if it.behavior not in NO_FACE_SWAP:
                    _set_facing(it, face, mood_rgb)
            staging.append(f"dialogue: {pair[0].key} {DIALOGUE_X[0]:.0%} / {pair[1].key} {DIALOGUE_X[1]:.0%}")
        elif len(standing) == 1:
            it = standing[0]
            cx = min(max(it.placed["cx"], SINGLE_X[0] * W), SINGLE_X[1] * W)
            if abs(cx - it.placed["cx"]) >= 1:
                staging.append(f"single: {it.key} at {cx / W:.0%}")
            it.placed["cx"] = cx

    # 5. caught: a biting figure's jaw tip onto the hind foot of the held figure (or the nearest prop's base); in front
    held = [i for i in standing if i.behavior in ("tremble", "talk", "idle", "laugh")]
    props = [i for i in items if i.kind == "prop"]
    for b in biters:
        bp = b.placed
        if held:
            target = min(held, key=lambda h: abs(h.placed["cx"] - bp["cx"]))
            tp = target.placed
            foot = tp["cx"] - tp["fig"][0] / 2 + hind_foot_x(tp["alpha"], target.facing)
            reach = CAUGHT_OVERLAP * tp["fig"][0] * (1 if target.facing == "right" else -1)
            what = "hind foot"
        elif props:
            target = min(props, key=lambda h: abs(h.placed["cx"] - bp["cx"]))
            tp = target.placed
            _set_facing(b, "right" if tp["cx"] >= bp["cx"] else "left", mood_rgb)
            foot = tp["cx"] - tp["fig"][0] / 2 + hind_foot_x(tp["alpha"], b.facing)  # near side of its base
            reach = ROOT_OVERLAP * tp["fig"][0] * (1 if b.facing == "right" else -1)
            what = "base"
        elif plate and (span := landmark_span(plate["paint"], plate["groundY"], scale, pinfo.get("cropX", 0))):
            _set_facing(b, "right", mood_rgb)  # the banyan stands on the right: the biter comes at its left root
            foot = span[2]  # the jaws at the trunk base
            reach = ROOT_OVERLAP * (span[1] - span[0])
            tp = {"base": ground, "cx": (span[0] + span[1]) / 2, "fig": (span[1] - span[0], 0)}
            target = Item(kind="prop", key="painted banyan trunk", height_key="tree", cut=b.cut, ref_size=b.ref_size, z=0)
            what = "base"
        else:
            continue
        bp["base"] = tp["base"] + CONTACT_DROP * H  # on the bank edge, a hair in front of what it holds
        b_left = foot + reach - jaw_tip_x(bp["alpha"], b.facing)
        bp["cx"] = b_left + bp["fig"][0] / 2 + b.offset[0]
        b.z = max(b.z, target.z + 0.5)
        staging.append(f"caught: {b.key} jaw on {target.key} {what}, in front (z {b.z} vs {target.z})")

    # 5b. beside: a crocodile comes up on the bank right beside the bride, snout touching her near side, in front
    for c in beside:
        bp, tp = c.placed, bride.placed
        side = 1 if bp["cx"] >= tp["cx"] else -1  # which side of her it is on
        _set_facing(c, "left" if side > 0 else "right", mood_rgb)
        edge = tp["cx"] + side * tp["fig"][0] / 2
        tip = edge - side * BEHIDE_OVERLAP * tp["fig"][0]
        c_left = tip - jaw_tip_x(bp["alpha"], c.facing)
        bp["cx"] = c_left + bp["fig"][0] / 2 + c.offset[0]
        bp["base"] = tp["base"] + CONTACT_DROP * H + c.offset[1]
        c.z = max(c.z, bride.z + 0.5)
        staging.append(f"beside: {c.key} on the bank next to {bride.key}, snout on her {'right' if side > 0 else 'left'} side, in front")

    # 6. ride: rider base on the carrier's back, drawn just above the carrier
    for r in [i for i in items if i.on]:
        carrier = next((c for c in items if c.kind == "cast" and c.key == r.on), None)
        if not carrier:
            continue
        cp = carrier.placed
        c_left = cp["cx"] - cp["fig"][0] / 2
        c_top = cp["base"] - cp["fig"][1]
        r.placed["cx"] = cp["cx"] + r.offset[0]
        top = back_top_y(cp["alpha"], round(r.placed["cx"] - c_left), max(4, cp["fig"][0] // 20))
        back = c_top + (top if top is not None else 0)
        r.placed["base"] = back + RIDE_SINK * cp["fig"][1] + r.offset[1]
        r.z = max(r.z, carrier.z + 0.5)
        staging.append(f"ride: {r.key} on {carrier.key}")

    # 7. props fully inside the frame horizontally (their height already fits above the ground row)
    for it in props:
        p = it.placed
        x0, x1 = p["cx"] - p["fig"][0] / 2, p["cx"] + p["fig"][0] / 2
        shift = max(0.0, MARGIN - x0) - max(0.0, x1 - (W - MARGIN))
        if abs(shift) >= 1:
            p["cx"] += shift
            staging.append(f"fit: {it.key} moved {shift:+.0f} px inside the frame")

    order = sorted(range(len(items)), key=lambda k: (items[k].z, 0 if items[k].kind == "prop" else 1, k))
    placements = []
    for k in order:
        it = items[k]
        p = it.placed
        x0, y0 = _paste(frame, p["spr"], p["cx"], p["base"], p["fig"])
        placements.append({"kind": it.kind, "key": it.key, "frame": it.frame, "z": it.z, "facing": it.facing, "box": [x0, y0, x0 + p["fig"][0], y0 + p["fig"][1]], "scale": round(p["f"], 4)})

    move = camera.get("move", "hold")
    if move == "pull-out":  # first frame of a pull-out is the zoomed-in view
        z = 1 + PULL_OUT_ZOOM * max(1, int(camera.get("intensity", 1)))
        cw, ch = round(W / z), round(H / z)
        frame = frame.crop(((W - cw) // 2, (H - ch) // 2, (W - cw) // 2 + cw, (H - ch) // 2 + ch)).resize((W, H), Image.LANCZOS)
    if border is not None:
        frame.alpha_composite(border.convert("RGBA").resize((W, H)) if border.size != (W, H) else border.convert("RGBA"))
    cam = {"zoom": round(zoom, 3), "zoomEnd": round(zoom_end, 3), "push": push, "groundRow": round(ground, 1), "riverBand": [round(ground + b) for b in band] if band else None}
    return frame.convert("RGB"), {"plate": pinfo, "camera": cam, "tallest": tallest, "groundRow": round(ground, 1), "staging": staging, "placements": placements}


def inputs_hash(shot: dict, sources: dict, table: dict, accent: str | None, ref_tallest: str | None = None) -> str:
    """Hash of everything a key frame depends on (compositor version + shot composition fields + source asset ids +
    heights + accent)."""
    keys = ["purpose", "locationKey", "shotSize", "mood", "props", "cast", "camera"]
    doc = {"v": COMPOSITOR_VERSION, "shot": {k: shot.get(k) for k in keys}, "sources": sources, "heights": table, "accent": accent, "refTallest": ref_tallest}
    return hashlib.sha1(json.dumps(doc, sort_keys=True, default=str).encode("utf-8")).hexdigest()
