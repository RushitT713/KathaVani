"""Shot compositor (PRD §4.7, FR-24): one key frame = the shot's first frame, no motion.

wall (texture x mood colour) → plate paint scaled so its ground line sits on the frame's ground row → props + cast
(anchor, height table x shot size, flip for facing, z-order, mood-coloured outline + shadow) → border.

Staging rules (M2 review / M3):
  caught: a `bite` crocodile's jaw tip is moved onto the hind foot of the figure it holds (z decides who is in front)
  ride:   an entry with `on: <key>` sits on that carrier's back (its base on the carrier's top edge at the rider's x)
  eat:    plain placement (jackal `sit` beside the watermelon patch); nothing special here
The accent prop (palette "accent") keeps its painted colours: its cut-out is composited as is, never repainted.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageOps

from .cutout import PAD, outline_shadow
from .heights import SHOT_SIZE_FRAC, is_length
from .plate import mood_wall

W, H = 1920, 1080
ANCHOR_X = {"left": 0.16, "center-left": 0.33, "center": 0.50, "center-right": 0.67, "right": 0.84}
RIVER_DROP = 0.05  # swimmers sit this fraction of H below the ground row, in the river band
RIDE_SINK = 0.08  # a rider's base sinks this fraction of the carrier's height into its back
CAUGHT_OVERLAP = 0.06  # the jaw tip reaches this fraction of the held figure's width past its hind foot
PULL_OUT_ZOOM = 0.06  # pull-out starts zoomed in by 6 % x intensity (key frame = first frame)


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
        return v / 3 if is_length(k) else v

    return max(cast, key=lambda i: standing(i.height_key)).height_key


def size_factor(item: Item, table: dict, shot_size: str, tallest: str | None, frame_h: int = H) -> float:
    """Scale for this item's cut-out: height (or width for *Length keys) from the table x shot size."""
    values = table["values"]
    rel = values.get(item.height_key, 1.0)
    if tallest:
        t = values.get(tallest, 1.0)
        target = rel * SHOT_SIZE_FRAC.get(shot_size, 0.20) * frame_h / (t / 3 if is_length(tallest) else t)
    else:
        target = rel * table["basePx"] * frame_h / table["frameH"]
    ref_w, ref_h = item.ref_size
    return target / max(1, ref_w if is_length(item.height_key) else ref_h)


def plate_layer(paint: Image.Image, texture: Image.Image, plate_ground_y: float, mood_rgb, ground_row: float, camera: dict) -> tuple[Image.Image, dict]:
    """Wall x mood colour + paint, scaled so the plate's ground line lands on `ground_row`, cropped at the camera's
    first frame (pan-right starts at the left edge, pan-left at the right edge, others centred)."""
    s = max(ground_row / max(1.0, plate_ground_y), W / paint.width)  # never narrower than the frame
    pw, ph = max(W, round(paint.width * s)), max(1, round(paint.height * s))
    p = paint.resize((pw, ph), Image.LANCZOS)
    t = texture.resize((pw, ph), Image.BILINEAR)
    if ph < H:  # extend the wall downwards (texture edge row, empty paint)
        t2 = Image.new("L", (pw, H), 128)
        t2.paste(t, (0, 0))
        t2.paste(t.crop((0, ph - 1, pw, ph)).resize((pw, H - ph)), (0, ph))
        p2 = Image.new("RGBA", (pw, H), (0, 0, 0, 0))
        p2.paste(p, (0, 0))
        p, t, ph = p2, t2, H
    move = (camera or {}).get("move", "hold")
    x = 0 if move == "pan-right" else (pw - W) if move == "pan-left" else (pw - W) // 2
    wall = mood_wall(t.crop((x, 0, x + W, H)), mood_rgb).convert("RGBA")
    wall.alpha_composite(p.crop((x, 0, x + W, H)))
    return wall, {"scale": round(s, 4), "plateW": pw, "cropX": int(x)}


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


def jaw_tip_x(alpha: np.ndarray, facing: str) -> int:
    """Front-most opaque column of a figure (the snout of a crocodile facing that way), relative to its left edge."""
    cols = np.nonzero(alpha.any(axis=0))[0]
    return int(cols.max() if facing == "right" else cols.min())


def hind_foot_x(alpha: np.ndarray, facing: str) -> int:
    """Back-most opaque column in the bottom 12 % of the figure (its hind foot), relative to its left edge."""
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


def compose_frame(*, items: list[Item], table: dict, shot_size: str, mood_rgb, camera: dict | None = None,
                  plate: dict | None = None, border: Image.Image | None = None) -> tuple[Image.Image, dict]:
    """plate: {paint, texture, groundY} (plate pixel coords) or None (plain mood wall).
    Returns (1920x1080 RGB key frame, info with every placement and the staging rules applied)."""
    ground = table.get("groundLine", 0.70) * H
    camera = camera or {"move": "hold", "intensity": 1}
    if plate:
        frame, pinfo = plate_layer(plate["paint"], plate["texture"], plate["groundY"], mood_rgb, ground, camera)
    else:
        frame, pinfo = Image.new("RGBA", (W, H), tuple(mood_rgb) + (255,)), {"plain": True}

    tallest = tallest_key(items, table["values"])
    staging: list[str] = []
    for it in items:
        f = size_factor(it, table, shot_size, tallest)
        spr, alpha = _sprite(it, f, mood_rgb)
        base = ground + it.offset[1] + (RIVER_DROP * H if it.river else 0)
        it.placed = {"f": f, "spr": spr, "alpha": alpha, "fig": (alpha.shape[1], alpha.shape[0]), "cx": ANCHOR_X.get(it.anchor, 0.5) * W + it.offset[0], "base": base}

    # caught: a biting figure's jaw tip onto the hind foot of the held figure
    biters = [i for i in items if i.kind == "cast" and i.behavior == "bite"]
    held = [i for i in items if i.kind == "cast" and i.behavior in ("tremble", "talk", "idle", "laugh") and i.on is None and i not in biters]
    for b in biters:
        if not held:
            break
        target = min(held, key=lambda h: abs(h.placed["cx"] - b.placed["cx"]))
        tp = target.placed
        t_left = tp["cx"] - tp["fig"][0] / 2
        foot = t_left + hind_foot_x(tp["alpha"], target.facing)
        reach = CAUGHT_OVERLAP * tp["fig"][0] * (1 if target.facing == "right" else -1)
        bp = b.placed
        tip_rel = jaw_tip_x(bp["alpha"], b.facing)
        b_left = foot + reach - tip_rel
        bp["cx"] = b_left + bp["fig"][0] / 2 + b.offset[0]
        staging.append(f"caught: {b.key} jaw on {target.key} hind foot (z {b.z} vs {target.z})")

    # ride: rider base on the carrier's back, drawn just above the carrier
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
    return frame.convert("RGB"), {"plate": pinfo, "tallest": tallest, "groundRow": round(ground, 1), "staging": staging, "placements": placements}


def inputs_hash(shot: dict, sources: dict, table: dict, accent: str | None) -> str:
    """Hash of everything a key frame depends on (shot composition fields + source asset ids + heights + accent)."""
    keys = ["locationKey", "shotSize", "mood", "props", "cast", "camera"]
    doc = {"shot": {k: shot.get(k) for k in keys}, "sources": sources, "heights": table, "accent": accent}
    return hashlib.sha1(json.dumps(doc, sort_keys=True, default=str).encode("utf-8")).hexdigest()
