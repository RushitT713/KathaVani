"""One shot of the living painting (M4): layout from the key-frame compositor, then a frame at any shot time.

Layout = media.composite.compose_frame on the shot (so frame 0 is the approved key frame: same plate crop, placements,
facing, z, staging). Everything is laid out in "world" pixels (the 1920x1080 key-frame view scaled to the output size);
the camera is a crop of that world, so plate, props, cast and ambients move together.

Per frame, back to front: wall (texture x mood colour, cached) + paint, river shimmer → sun glow, sprite clouds (masked
behind the paint), birds → deer (only where no deer is painted), fish (river bands) → props + cast (smooth transforms,
stepped a/b swaps) → key-moment glow + particles → camera crop.
"""

from __future__ import annotations

import math
import random
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

from ..media.composite import H as KH, W as KW, Item, compose_frame, plate_crop, river_band, source_crop
from ..media.cutout import PAD, outline_shadow
from ..media.plate import MOODS, recolour_mood
from ..store import load_asset_image
from ..tasks.storyboard import build_scene
from . import motion as mo
from .motion import FPS

PAINT_RGB = (243, 237, 226)
DEER_WALK = 0.10  # the grazing deer wanders up to this fraction of the width from its spot (4 steps)


def _dilate(mask: np.ndarray, r: int) -> np.ndarray:
    """Binary dilation by a (2r+1) square (separable running max via cumulative sums)."""
    def run(m, axis):
        c = np.cumsum(np.pad(m.astype(np.int32), [(r + 1, r) if a == axis else (0, 0) for a in range(2)]), axis=axis)
        hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
        lo = np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)
        return (hi - lo) > 0
    return run(run(mask, 0), 1)


def _open_sky(occ: np.ndarray, h: int, y0: int, y1: int, taken: list[tuple[int, int]]):
    """(y, x0, x1): the row band [y, y+h) in [y0, y1) with the widest run of columns free of paint in every row, not
    overlapping already-used bands. None when there is none."""
    best = None
    for y in range(y0, max(y0 + 1, y1 - h), max(4, h // 6)):
        if any(y < b and y + h > a for a, b in taken):
            continue
        free = ~occ[y:y + h].any(axis=0)
        x, n = 0, free.size
        while x < n:
            if free[x]:
                s = x
                while x < n and free[x]:
                    x += 1
                if best is None or x - s > best[2] - best[1]:
                    best = (y, s, x)
            x += 1
    return best


def _ground_stroke(alpha: np.ndarray, ground: float, tol: int) -> np.ndarray:
    """Per column: the top row of the painted ground stroke within ±tol of the ground row, else -1 (no ground there:
    a gap, the band, or the frame edge)."""
    g0, g1 = int(max(0, ground - tol)), int(min(alpha.shape[0], ground + tol + 1))
    hit = alpha[g0:g1] > 0.5
    has = hit.any(axis=0)
    return np.where(has, g0 + hit.argmax(axis=0), -1).astype(np.float32)


@dataclass
class Actor:
    item: Item
    kind: str
    key: str
    behavior: str
    facing: str
    z: float
    cx: float  # world px (output scale), feet x
    base: float  # world px, feet y
    f: float  # cut-out scale at output size
    frames: dict = field(default_factory=dict)  # frame name → cut-out Image (unscaled, facing right)
    pose_ids: dict = field(default_factory=dict)  # frame name → cut-out asset id
    key_frame: str = "talk_a"
    on: str | None = None
    phase: float = 0.0
    mouth: mo.MouthState = field(default_factory=mo.MouthState)
    cache: dict = field(default_factory=dict)  # frame name → (sprite with outline, fig w, fig h)
    enter: float = 0.0
    exit: float = 0.0
    last: tuple = (0.0, 0.0)  # (dx, dy) px of the last frame, for riders

    @property
    def dir(self) -> int:
        return 1 if self.facing == "right" else -1


def _ease(x: float) -> float:
    return mo.ease(x)


class ShotRenderer:
    def __init__(self, db, cfg, span, out_size: tuple[int, int], *, border_1080: Image.Image | None, sky: dict, seed: int = 7):
        self.span = span
        self.shot = shot = span.shot
        self.W, self.H = out_size
        self.k = self.W / KW
        storage = cfg.storage_dir
        project, items, plate, table, _sources, self.warnings, ref = build_scene(db, storage, cfg, shot)
        self.mood = shot.get("mood") or "day"
        self.mood_rgb = MOODS.get(self.mood, MOODS["day"])
        _frame, info = compose_frame(items=items, table=table, shot_size=shot.get("shotSize") or "wide", mood_rgb=self.mood_rgb,
                                     camera=shot.get("camera"), plate=plate, border=border_1080, purpose=shot.get("purpose"), ref_tallest=ref)
        self.info = info
        self.camera = shot.get("camera") or {"move": "hold"}
        self.zoom_end = float(info["camera"].get("zoomEnd") or 1.0) if info["camera"].get("push") else 1.0
        loc = db["locations"].find_one({"projectId": shot["projectId"], "key": shot["locationKey"]}) or {}
        self.painted = set(loc.get("painted") or [])
        self.river = loc.get("band") == "river"
        ground = float(info["groundRow"])
        self.ground = ground * self.k

        # wall texture + paint at output size (the same crop as the key frame)
        if plate:
            tex, paint, _ = plate_crop(plate["paint"], plate["texture"], plate["groundY"], info["plate"]["scale"], ground, self.camera, size=out_size)
            self.tex = np.asarray(tex, np.float32)[..., None] / 128
            pa = np.asarray(paint, np.float32)
            self.paint_rgb, self.paint_a = pa[..., :3], pa[..., 3:] / 255  # paint alpha: analysis only (sun, cloud room)
            if plate.get("source") is not None:  # the original set is what is drawn; recoloured whole per mood
                self.src = np.asarray(source_crop(plate["source"], plate["groundY"], info["plate"]["scale"], ground, self.camera, size=out_size))
                self.src_wall, self.src_paint = plate["colours"]
            rb = river_band(plate)
            sc = info["plate"]["scale"]
            self.band = ((ground + (rb[0] - plate["groundY"]) * sc) * self.k, (ground + (rb[1] - plate["groundY"]) * sc) * self.k) if rb else None
        else:
            self.tex = np.ones((self.H, self.W, 1), np.float32)
            self.paint_rgb = np.zeros((self.H, self.W, 3), np.float32)
            self.paint_a = np.zeros((self.H, self.W, 1), np.float32)
            self.band = None
        if not hasattr(self, "src"):
            self.src = None
        self.paint_alpha_img = Image.fromarray((self.paint_a[..., 0] * 255).astype(np.uint8), "L")
        self._bases: dict = {}

        # actors from the compositor's placements (all frames of each character loaded lazily)
        chars = {c["key"]: c for c in db["characters"].find({"projectId": shot["projectId"]})}
        self.db, self.storage = db, storage
        self.actors: list[Actor] = []
        rng = random.Random(f"{shot.get('shotId')}-{seed}")
        for it in items:
            p = it.placed
            a = Actor(item=it, kind=it.kind, key=it.key, behavior=(it.behavior or "idle") if it.kind == "cast" else "prop", facing=it.facing, z=it.z,
                      cx=p["cx"] * self.k, base=p["base"] * self.k, f=p["f"] * self.k, key_frame=it.frame or "talk_a", on=it.on,
                      phase=rng.uniform(0, 2 * math.pi))
            a.frames[a.key_frame] = it.cut
            if it.kind == "cast":
                ch = chars.get(it.key) or {}
                a.pose_ids = {pp["name"]: pp["cutoutAssetId"] for pp in ch.get("poses", []) if pp.get("cutoutAssetId")}
            else:
                a.pose_ids = {}
            self.actors.append(a)
        self.by_key = {a.key: a for a in self.actors if a.kind == "cast"}
        for a in self.actors:
            if a.behavior in ("walk_in", "walk_out"):
                _, fw, _ = self.sprite(a, a.key_frame)
                if a.behavior == "walk_in":  # enter from the edge behind it
                    edge = -fw * 0.6 if a.dir > 0 else self.W + fw * 0.6
                    a.enter = abs(a.cx - edge) / fw
                else:
                    edge = self.W + fw * 0.6 if a.dir > 0 else -fw * 0.6
                    a.exit = abs(edge - a.cx) / fw
        self.order = sorted(range(len(self.actors)), key=lambda i: (self.actors[i].z, 0 if self.actors[i].kind == "prop" else 1, i))
        self.cast_box = self._cast_box()
        self.sky = sky
        self._setup_ambients(rng)

    # ── sprites ──────────────────────────────────────────────────────────────────────────────────────────────────
    def sprite(self, a: Actor, name: str):
        if name not in a.cache:
            cut = a.frames.get(name)
            if cut is None and name in a.pose_ids:
                _, img = load_asset_image(self.db, self.storage, a.pose_ids[name])
                cut = a.frames[name] = img.convert("RGBA")
            if cut is None:
                return self.sprite(a, a.key_frame)
            w, h = cut.size
            c = cut.resize((max(1, round(w * a.f)), max(1, round(h * a.f))), Image.LANCZOS)
            if a.facing == "left":
                c = ImageOps.mirror(c)
            a.cache[name] = (outline_shadow(c, self.mood_rgb), c.width, c.height)
        return a.cache[name]

    def _cast_box(self):
        boxes = [(a.cx - self.sprite(a, a.key_frame)[1] / 2, a.base - self.sprite(a, a.key_frame)[2], a.cx + self.sprite(a, a.key_frame)[1] / 2, a.base)
                 for a in self.actors if a.kind == "cast"]
        if not boxes:
            return None
        return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))

    # ── ambients ─────────────────────────────────────────────────────────────────────────────────────────────────
    def _setup_ambients(self, rng: random.Random) -> None:
        W, H, k = self.W, self.H, self.k
        sky = self.sky
        # painted sun: the solid disc in the top third (clouds are line art; leaves are smaller than a block)
        self.sun = None
        blk = max(8, int(36 * k))
        a = self.paint_a[: int(0.32 * H), :, 0]
        hb, wb = a.shape[0] // blk, a.shape[1] // blk
        if hb and wb:
            m = a[: hb * blk, : wb * blk].reshape(hb, blk, wb, blk).mean(axis=(1, 3))
            ys, xs = np.nonzero(m > 0.9)
            if len(xs):
                cx, cy = (xs.mean() + 0.5) * blk, (ys.mean() + 0.5) * blk
                r = max(blk, math.sqrt(len(xs) * blk * blk / math.pi))
                self.sun = (cx, cy, r)
        if self.sun:
            R = int(self.sun[2] * 2.6)
            yy, xx = np.mgrid[-R:R + 1, -R:R + 1]
            d = np.sqrt(xx ** 2 + yy ** 2) / R
            g = np.clip(1 - d, 0, 1) ** 2
            self.halo_a = (g * 255).astype(np.uint8)
            self.halo_levels = {}
        # sprite clouds: 1-2, each drifting slowly back and forth inside a stretch of open sky (no painted cloud, sun,
        # mountain or tree anywhere in its rows, plus a margin), so a sprite never overlaps the painted set
        self.clouds = []
        if "cloud" in sky:
            occ = _dilate(self.paint_a[:, :, 0] > 0.15, max(6, int(24 * k)))
            taken_rows: list[tuple[int, int]] = []
            for i in range(rng.choice((1, 2))):
                cw = int(W * rng.uniform(0.10, 0.14))
                img = sky["cloud"].resize((cw, max(1, round(cw * sky["cloud"].height / sky["cloud"].width))), Image.LANCZOS)
                room = _open_sky(occ, img.height, int(0.08 * H), int(0.42 * H), taken_rows)
                if room is None or room[2] - room[1] < 1.25 * cw:
                    break
                y, x0, x1 = room
                taken_rows.append((y, y + img.height))
                self.clouds.append({"img": img, "y": y, "lo": x0, "hi": x1 - cw, "ph": rng.uniform(0, 2 * math.pi), "period": rng.uniform(70, 110)})
        # birds: a small V crossing every ~14 s (not at night)
        self.birds = []
        if "bird_a" in sky and self.mood != "night":
            bh = int(0.045 * H)
            for name in ("bird_a", "bird_b"):
                img = sky[name]
                self.birds.append(img.resize((max(1, round(bh * img.width / img.height)), bh), Image.LANCZOS))
        # deer grazing (only where no deer is painted): on the painted ground line only, never in the river / field
        # band. Every column the deer covers over its whole walk (graze → step → step… ±DEER_WALK of the width) must
        # have the ground stroke at the ground row; its feet stand on that stroke. Farthest from the cast / props.
        self.deer = None
        if "deer" not in self.painted and "deer_a" in sky:
            dh = int(0.22 * H)
            frames = [sky[n].resize((max(1, round(dh * sky[n].width / sky[n].height)), dh), Image.LANCZOS) for n in ("deer_a", "deer_b")]
            taken = [(a.cx - self.sprite(a, a.key_frame)[1] / 2, a.cx + self.sprite(a, a.key_frame)[1] / 2) for a in self.actors]
            dw = max(f.width for f in frames)
            g0, g1 = int(max(0, self.ground - dh)), int(max(1, self.ground - 4 * self.k))
            busy = self.paint_a[g0:g1, :, 0].mean(axis=0)  # painted trees / grass / huts on the ground
            stroke = _ground_stroke(self.paint_a[:, :, 0], self.ground, int(14 * k))  # per column: the ground row or -1
            walk = DEER_WALK * W
            best, bx = -1.0, None
            for x in np.linspace(0.08 * W, 0.92 * W, 43):
                d = 1 if x < W / 2 else -1
                lo_x, hi_x = (x - dw / 2, x + walk + dw / 2) if d > 0 else (x - walk - dw / 2, x + dw / 2)
                c0, c1 = int(max(0, lo_x)), int(min(W, hi_x))
                if lo_x < 0.04 * W or hi_x > 0.96 * W or c1 <= c0:
                    continue
                if busy[c0:c1].mean() > 0.06 or (stroke[c0:c1] < 0).mean() > 0.4:  # (speckled hand-painted stroke)
                    continue
                gap = min([0 if lo - dw < x < hi + dw else min(abs(x - lo), abs(x - hi)) for lo, hi in taken] or [W])
                if gap > best:
                    s_ = stroke[c0:c1]
                    best, bx, bd, ground_y = gap, x, d, float(np.median(s_[s_ >= 0]))
            if bx is not None and best > 0.05 * W:
                self.deer = {"frames": frames, "x": bx, "dir": bd, "ground": ground_y}
        # fish: one jump every ~7 s in a river band, away from the crocodile
        self.fish = None
        if self.river and self.band and "fish_a" in sky:
            fw = int(0.05 * W)
            self.fish = [sky[n].resize((fw, max(1, round(fw * sky[n].height / sky[n].width))), Image.LANCZOS) for n in ("fish_a", "fish_b")]
            self.fish_rng_seed = zlib.crc32(str(self.shot.get("locationKey")).encode()) & 0xFFFF
        # key-moment particles
        self.particles = []
        if self.span.key_moment:
            box = self.cast_box or (0.3 * W, 0.4 * H, 0.7 * W, self.ground)
            for _ in range(42):
                self.particles.append({"x": rng.uniform(box[0] - 0.08 * W, box[2] + 0.08 * W), "y": rng.uniform(box[1] - 0.15 * H, box[3]),
                                       "r": rng.uniform(2.0, 4.5) * k, "v": rng.uniform(10, 26) * k, "ph": rng.uniform(0, 6.3), "sw": rng.uniform(4, 12) * k})
            gx, gy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            R = int(max(box[2] - box[0], box[3] - box[1]) * 0.9)
            yy, xx = np.mgrid[-R:R + 1, -R:R + 1]
            g = np.clip(1 - np.sqrt(xx ** 2 + yy ** 2) / R, 0, 1) ** 2
            self.glow = {"a": (g * 255).astype(np.uint8), "x": gx - R, "y": gy - R}

    # ── background ───────────────────────────────────────────────────────────────────────────────────────────────
    def base(self, wall_rgb) -> np.ndarray:
        key = tuple(int(round(c)) for c in wall_rgb)
        if key not in self._bases:
            out = np.empty((self.H, self.W, 4), np.uint8)
            if self.src is not None:
                out[..., :3] = recolour_mood(self.src, self.src_wall, self.src_paint, key)
            else:
                wall = self.tex * np.array(key, np.float32)[None, None]
                out[..., :3] = np.clip(wall * (1 - self.paint_a) + self.paint_rgb * self.paint_a, 0, 255)
            out[..., 3] = 255
            if len(self._bases) > 3:
                self._bases.pop(next(iter(self._bases)))
            self._bases[key] = out
        return self._bases[key]

    def shimmer(self, arr: np.ndarray, t: float) -> np.ndarray:
        """Water lines shimmer: the river band's rows shift ±3 px (at 1080p) in slow, phase-offset sines."""
        if not (self.river and self.band):
            return arr
        y0, y1 = max(0, int(self.band[0])), min(self.H, int(self.band[1]))
        if y1 - y0 < 4:
            return arr
        arr = arr.copy()
        amp = 3.0 * self.k
        g = max(2, int(5 * self.k))
        for y in range(y0, y1, g):
            s = int(round(amp * math.sin(2 * math.pi * t / 2.6 + (y - y0) * 0.11)))
            if s:
                arr[y:y + g, :, :3] = np.roll(arr[y:y + g, :, :3], s, axis=1)
        return arr

    # ── one frame ────────────────────────────────────────────────────────────────────────────────────────────────
    def frame(self, t: float, gt: float, wall_rgb=None) -> Image.Image:
        """World frame at shot time t (seconds, may run past the ends for transitions), global time gt."""
        n = int(round(t * FPS))
        arr = self.shimmer(self.base(wall_rgb or self.mood_rgb), gt)
        img = Image.fromarray(arr, "RGBA")
        self._sky(img, gt)
        self._ground_life(img, gt)
        for i in self.order:
            self._actor(img, self.actors[i], t, n, gt)
        if self.span.key_moment:
            self._effects(img, t)
        return self._camera(img, t)

    def _sky(self, img: Image.Image, gt: float) -> None:
        W, H = self.W, self.H
        if self.sun:
            lvl = int(10 + 8 * (0.5 + 0.5 * math.sin(2 * math.pi * gt / 4.0)))  # 0.10-0.18 alpha → 16 cached steps
            if lvl not in self.halo_levels:
                a = Image.fromarray((self.halo_a.astype(np.float32) * lvl / 100).astype(np.uint8), "L")
                self.halo_levels[lvl] = Image.merge("RGBA", (*(Image.new("L", a.size, c) for c in PAINT_RGB), a))
            h = self.halo_levels[lvl]
            img.alpha_composite(h, (int(self.sun[0] - h.width / 2), int(self.sun[1] - h.height / 2)))
        for c in self.clouds:  # a slow sine drift inside its open stretch (≈1 % of the width per second at most)
            x = c["lo"] + (c["hi"] - c["lo"]) * (0.5 + 0.5 * math.sin(2 * math.pi * gt / c["period"] + c["ph"]))
            self._masked_paste(img, c["img"], int(x), int(c["y"]))
        if self.birds:
            cyc, fly = 14.0, 7.0
            u = (gt % cyc) / fly
            if u < 1:
                k = int(gt // cyc)
                d = 1 if k % 2 == 0 else -1
                y0 = (0.20 + 0.05 * ((k * 7) % 3)) * H
                for j, (ox, oy) in enumerate(((0, 0), (-0.035, 0.03), (-0.07, 0.06))[: 2 + (k % 2)]):
                    x = (-0.1 + 1.2 * u + ox) * W if d > 0 else (1.1 - 1.2 * u - ox) * W
                    y = y0 + oy * H + 0.008 * H * math.sin(2 * math.pi * (gt * 1.3 + j * 0.3))
                    b = self.birds[(int(gt * FPS) // 3 + j) % 2]
                    if d < 0:
                        b = ImageOps.mirror(b)
                    _paste(img, b, int(x - b.width / 2), int(y - b.height / 2))

    def _masked_paste(self, img: Image.Image, spr: Image.Image, x: int, y: int) -> None:
        """Paste behind the painted plate (a cloud passing behind the tree)."""
        x0, y0, x1, y1 = max(0, x), max(0, y), min(img.width, x + spr.width), min(img.height, y + spr.height)
        if x0 >= x1 or y0 >= y1:
            return
        s = spr.crop((x0 - x, y0 - y, x1 - x, y1 - y))
        a = np.asarray(s.getchannel("A"), np.float32) * (1 - self.paint_a[y0:y1, x0:x1, 0] * 1.5).clip(0, 1) * 0.9
        s.putalpha(Image.fromarray(a.astype(np.uint8), "L"))
        img.alpha_composite(s, (x0, y0))

    def _ground_life(self, img: Image.Image, gt: float) -> None:
        W, H = self.W, self.H
        if self.deer:
            d = self.deer
            cyc = 11.0
            u = gt % cyc
            walk = 6.0 <= u < 9.0  # graze 6 s, step 3 s, graze...
            k = int(gt // cyc)
            step = DEER_WALK * W / 4
            dx = (k % 4 if k % 8 < 4 else 4 - k % 4) * step
            if walk:
                dx += step * _ease((u - 6.0) / 3.0) * (1 if k % 8 < 4 else -1)
            spr = d["frames"][(int(gt * FPS) // 6) % 2 if walk else 0]
            facing = d["dir"] * (1 if k % 8 < 4 else -1)
            if facing < 0:
                spr = ImageOps.mirror(spr)
            bob = -0.004 * H * abs(math.sin(math.pi * gt * 4)) if walk else 0.002 * H * math.sin(2 * math.pi * gt / 2.4)
            x = d["x"] + dx * d["dir"]
            _paste(img, spr, int(x - spr.width / 2), int(d["ground"] - spr.height + min(0.0, bob) + 2 * self.k))
        if self.fish:
            period = 7.0
            k = int(gt // period)
            u = (gt % period - 2.0) / 0.9
            if 0 <= u <= 1:
                r = random.Random(self.fish_rng_seed * 1000 + k)
                bad = [(a.cx - 0.25 * W, a.cx + 0.25 * W) for a in self.actors if a.kind == "cast"]
                for _ in range(8):
                    x0 = r.uniform(0.1 * W, 0.9 * W)
                    if not any(lo < x0 < hi for lo, hi in bad):
                        break
                d = 1 if r.random() < 0.5 else -1
                top = self.band[0] + 0.25 * (self.band[1] - self.band[0])
                x = x0 + d * 0.06 * W * u
                y = top - 0.09 * H * 4 * u * (1 - u)
                ang = -math.degrees(math.atan2(-0.09 * H * 4 * (1 - 2 * u), 0.06 * W)) * d
                spr = self.fish[(int(gt * FPS) // 4) % 2]
                if d < 0:
                    spr = ImageOps.mirror(spr)
                spr = spr.rotate(ang, resample=Image.BICUBIC, expand=True)
                alpha = min(1.0, u / 0.12, (1 - u) / 0.12)
                if alpha < 1:
                    spr = spr.copy()
                    spr.putalpha(spr.getchannel("A").point(lambda v: int(v * alpha)))
                _paste(img, spr, int(x - spr.width / 2), int(y - spr.height / 2))

    def _actor(self, img: Image.Image, a: Actor, t: float, n: int, gt: float) -> None:
        if a.kind == "prop":
            spr, fw, fh = self.sprite(a, a.key_frame)
            _paste(img, spr, int(round(a.cx - fw / 2 - PAD)), int(round(a.base - fh - PAD)))
            return
        line = next((ln for ln in self.span.lines if ln.target == a.key and ln.start <= gt < ln.start + ln.dur + 0.15), None)
        r = None
        if line and line.rms:
            i = int((gt - line.start) * FPS)
            r = line.rms[i] if 0 <= i < len(line.rms) else 0.0
        top = mo.p95(line.rms) if line else 1.0
        open_, level = a.mouth.step(r, mo.TALK_THR * top, top)
        _, fw0, fh0 = self.sprite(a, a.key_frame)
        pose = mo.behaviour_pose(a.behavior, t, self.span.dur, n, set(a.pose_ids) | set(a.frames), a.key_frame, phase=a.phase,
                                 speaking=line is not None, mouth_open=open_, level=level, enter_dist=a.enter, exit_dist=a.exit)
        spr, fw, fh = self.sprite(a, pose.frame)
        dx, dy = pose.dx * fw0 * a.dir, pose.dy * fh0
        if a.on and a.on in self.by_key:  # a rider moves with its carrier
            cdx, cdy = self.by_key[a.on].last
            dx, dy = dx + cdx, dy + cdy
        a.last = (dx, dy)
        piv_y = {"feet": 1.0, "hips": 0.55, "neck": 0.2}.get(pose.pivot, 1.0)
        canvas, (px, py) = _transform(spr, fw, fh, pose.sx, pose.sy, pose.shear * a.dir, pose.angle * a.dir, piv_y)
        x, y = a.cx + dx - px, a.base - fh * (1 - piv_y) + dy - py
        if pose.clip_below is not None:  # sinking: hide what goes below the ground/band line
            cut = int(round(a.base - y))
            if cut <= 0:
                return
            canvas = canvas.crop((0, 0, canvas.width, min(canvas.height, cut)))
        _paste(img, canvas, int(round(x)), int(round(y)))

    def _effects(self, img: Image.Image, t: float) -> None:
        g = self.glow
        lvl = 0.10 + 0.07 * (0.5 + 0.5 * math.sin(2 * math.pi * t / 2.2))
        fade = min(1.0, t / 0.6)
        a = Image.fromarray((g["a"].astype(np.float32) * lvl * fade).astype(np.uint8), "L")
        halo = Image.merge("RGBA", (*(Image.new("L", a.size, c) for c in PAINT_RGB), a))
        _paste(img, halo, int(g["x"]), int(g["y"]))
        d = ImageDraw.Draw(img, "RGBA")
        for p in self.particles:
            y = p["y"] - p["v"] * t
            x = p["x"] + p["sw"] * math.sin(t * 1.3 + p["ph"])
            al = int(200 * fade * (0.5 + 0.5 * math.sin(t * 2.1 + p["ph"])))
            if al > 8:
                d.ellipse((x - p["r"], y - p["r"], x + p["r"], y + p["r"]), fill=(*PAINT_RGB, al))

    def _camera(self, img: Image.Image, t: float) -> Image.Image:
        z, px, py = mo.drift(t, self.span.dur, self.shot.get("purpose") or "", self.camera.get("move") or "hold", self.zoom_end)
        W, H = self.W, self.H
        cw, ch = W / z, H / z
        if self.camera.get("move") == "push-in" and self.cast_box and z > 1.001:
            fx, fy = (self.cast_box[0] + self.cast_box[2]) / 2, (self.cast_box[1] + self.cast_box[3]) / 2
            u = (z - 1) / max(1e-3, self.zoom_end - 1)
            cx, cy = W / 2 + (fx - W / 2) * u, H / 2 + (fy - H / 2) * u
        else:
            cx, cy = W / 2 + px * W, H / 2 + py * H
        cx = min(max(cx, cw / 2), W - cw / 2)
        cy = min(max(cy, ch / 2), H - ch / 2)
        box = (cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)
        return img.convert("RGB").resize((W, H), Image.BILINEAR, box=box)


def _paste(img: Image.Image, spr: Image.Image, x: int, y: int) -> None:
    sx0, sy0 = max(0, -x), max(0, -y)
    sx1, sy1 = min(spr.width, img.width - x), min(spr.height, img.height - y)
    if sx0 >= sx1 or sy0 >= sy1:
        return
    img.alpha_composite(spr if (sx0, sy0, sx1, sy1) == (0, 0, spr.width, spr.height) else spr.crop((sx0, sy0, sx1, sy1)), (max(0, x), max(0, y)))


def _transform(spr: Image.Image, fw: int, fh: int, sx: float, sy: float, shear: float, angle: float, piv_y: float):
    """Scale / shear / rotate a padded sprite about a pivot on its centre line (piv_y = fraction of the figure height
    from the top: 1 = feet). Returns (canvas, pivot position in the canvas)."""
    m = int(0.10 * max(fw, fh)) + 2
    cw, ch = spr.width + 2 * m, spr.height + 2 * m
    P = (m + PAD + fw / 2, m + PAD + fh * piv_y)
    th = math.radians(angle)
    c, s = math.cos(th), math.sin(th)
    # forward A = R @ Shear @ S (y down; positive shear moves the top toward +x)
    A = np.array([[c, s], [-s, c]]) @ np.array([[1, -shear], [0, 1]]) @ np.array([[sx, 0], [0, sy]])
    if np.allclose(A, np.eye(2), atol=1e-4):
        canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        canvas.paste(spr, (m, m))
        return canvas, P
    inv = np.linalg.inv(A)
    # input (in canvas coords before transform) = P + inv @ (out - P); the input canvas is the sprite offset by m
    a, b, d, e = inv[0, 0], inv[0, 1], inv[1, 0], inv[1, 1]
    cx_ = P[0] - a * P[0] - b * P[1] - m
    cy_ = P[1] - d * P[0] - e * P[1] - m
    out = spr.transform((cw, ch), Image.AFFINE, (a, b, cx_, d, e, cy_), resample=Image.BICUBIC)
    return out, P


def load_sky(assets_dir: Path, scale: float = 1.0) -> dict:
    """assets/sky sprites (white paint, transparent wall)."""
    import json

    d = assets_dir / "sky"
    meta = json.loads((d / "sky.json").read_text(encoding="utf-8"))
    out = {}
    for name, m in meta.get("sprites", {}).items():
        p = d / m["file"]
        if p.is_file():
            out[name] = Image.open(p).convert("RGBA")
    return out
