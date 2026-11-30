"""Living tableau shot renderer (motion style "living_tableau"; "classic" stays scene.ShotRenderer, unchanged).

Same layout, plate, sky ambients and key-moment glow as the classic renderer (it subclasses ShotRenderer); what
changes is how cast and camera move:
- one static pose per character per shot (an `_b` frame is replaced by its `_a`; no mouth swaps, no walk cycles);
- idle life: breathing (scaleY 1 → 1.012, 3.5 s sine, anchored at the feet) + sway ±0.4°, random phase each;
- entrance: pop-up book reveal the first time a character appears in a scene (hinge up from the ground line:
  scaleY 0 → 1.08 → 0.97 → 1.0 with a slight skew, 0.7 s, 0.25 s stagger, a soft shadow growing under it);
  `walk_out` folds back down at the end of the shot;
- key-pose swap: a 0.3 s crossfade when the pose changes from the previous shot of the scene, or while a line's
  emotion maps to a pose the character has (talk → happy/laugh, sad, scared, angry);
- camera per shot from tableau_plan (deterministic rules);
- ambience: a banyan/tree prop sways very gently; a few leaves fall where a tree is (prop or painted).
"""

from __future__ import annotations

import math
import random

import numpy as np
from PIL import Image, ImageDraw

from ..media.cutout import PAD
from . import tableau_plan as tp
from .motion import FPS
from .scene import PAINT_RGB, ShotRenderer, _paste, _transform

BREATH_PERIOD, BREATH_AMP = 3.5, 0.012
SWAY_DEG, SWAY_PERIOD = 0.4, 5.2
ENTER_SEC, ENTER_STAGGER, ENTER_DELAY = 0.7, 0.25, 0.10
EXIT_SEC = 0.6
XFADE_SEC = 0.3
TREE_SWAY_DEG, TREE_SWAY_PERIOD = 0.5, 6.5
LEAVES = 4
# a line's emotion → the single pose shown while the character speaks it (first frame the character has)
EMOTION_POSE = {
    "happy": ("happy", "laugh_a"), "excited": ("happy", "laugh_a"), "joy": ("happy", "laugh_a"), "joyful": ("happy", "laugh_a"),
    "laughing": ("laugh_a", "happy"), "sad": ("sad",), "scared": ("scared",), "afraid": ("scared",), "fear": ("scared",),
    "angry": ("angry",),
}
TALK_POSES = ("talk_a",)  # only a talking/idle pose gives way to an emotion pose (never bite, scared, sit…)


def ease_out_cubic(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return 1 - (1 - x) ** 3


def popup_scale(u: float) -> float:
    """Entrance scaleY over u = 0..1, an ease-out-back shape with a settle: 0 → 1.08 (fast out, at 50 %) → 0.97
    (75 %) → 1.0."""
    if u <= 0:
        return 0.0
    if u >= 1:
        return 1.0
    if u < 0.5:
        return 1.08 * ease_out_cubic(u / 0.5)
    if u < 0.75:
        return 1.08 - 0.11 * tp.ease_in_out_sine((u - 0.5) / 0.25)
    return 0.97 + 0.03 * tp.ease_in_out_sine((u - 0.75) / 0.25)


def static_frame(name: str | None) -> str:
    name = name or "talk_a"
    return name[:-2] + "_a" if name.endswith("_b") else name


class TableauShotRenderer(ShotRenderer):
    def __init__(self, db, cfg, span, out_size, *, border_1080, sky, plan: tp.ShotPlan, prev_poses: dict | None = None, seed: int = 7):
        super().__init__(db, cfg, span, out_size, border_1080=border_1080, sky=sky, seed=seed)
        self.plan = plan
        rng = random.Random(f"tableau-{span.shot.get('shotId')}-{seed}")
        prev_poses = prev_poses or {}
        order = {k: i for i, k in enumerate(plan.entrants)}
        for a in self.actors:
            a.phase = rng.uniform(0, 2 * math.pi)
            a.sway_phase = rng.uniform(0, 2 * math.pi)
            if a.kind != "cast":
                continue
            a.static = static_frame(a.key_frame)
            if a.static not in a.pose_ids and a.static not in a.frames:
                a.static = a.key_frame
            a.enter_at = ENTER_DELAY + ENTER_STAGGER * order[a.key] if a.key in order else None
            a.events = self._pose_events(a, prev_poses.get(a.key) if a.key not in order else None)
        self.speaker_box = self._box_of(plan.speaker)
        self.pan_dir = -1 if (self.camera.get("move") == "pan-left") else 1
        self._setup_leaves(rng)

    # ── poses ────────────────────────────────────────────────────────────────────────────────────────────────────
    def _has(self, a, name: str) -> bool:
        return name in a.pose_ids or name in a.frames

    def _pose_events(self, a, prev: str | None) -> list[tuple[float, str]]:
        """[(shot time, frame)]: the frame shown from that time on (crossfaded over XFADE_SEC)."""
        ev = [(-1.0, prev if prev and prev != a.static and self._has(a, prev) else a.static)]
        if ev[0][1] != a.static:
            ev.append((0.0, a.static))
        if a.static in TALK_POSES:
            for ln in self.span.lines:
                if ln.target != a.key:
                    continue
                emo = next((f for f in EMOTION_POSE.get((ln.emotion or "").lower(), ()) if self._has(a, f)), None)
                if emo:
                    t0 = ln.start - self.span.start
                    ev += [(t0, emo), (t0 + ln.dur + 0.15, a.static)]
        ev.sort(key=lambda e: e[0])
        return ev

    def pose_at(self, a, t: float) -> tuple[str, str | None, float]:
        """(frame, previous frame or None, crossfade weight of `frame` 0..1)."""
        cur, before, since = a.events[0][1], None, -99.0
        for t0, f in a.events[1:]:
            if t >= t0 and f != cur:
                before, cur, since = cur, f, t0
        w = (t - since) / XFADE_SEC
        return (cur, before, tp.ease_in_out_sine(w)) if before and w < 1 else (cur, None, 1.0)

    def end_poses(self) -> dict:
        """Frame each character shows at the end of the shot (the next shot of the scene crossfades from it)."""
        return {a.key: self.pose_at(a, self.span.dur)[0] for a in self.actors if a.kind == "cast"}

    def _box_of(self, key: str | None):
        a = self.by_key.get(key) if key else None
        if a is None:
            return None
        _, fw, fh = self.sprite(a, a.static)
        return (a.cx - fw / 2, a.base - fh, a.cx + fw / 2, a.base)

    # ── ambience ─────────────────────────────────────────────────────────────────────────────────────────────────
    def _setup_leaves(self, rng: random.Random) -> None:
        """A few falling leaves under a tree prop, or under the painted tree's canopy (densest painted columns)."""
        W, H = self.W, self.H
        spans = []
        for a in self.actors:
            if a.kind == "prop" and "tree" in a.key:
                _, fw, fh = self.sprite(a, a.key_frame)
                spans.append((a.cx - 0.4 * fw, a.cx + 0.4 * fw, a.base - fh * 0.85, a.base))
        if not spans and any("tree" in p for p in self.painted):
            rows = self.paint_a[int(0.15 * H): int(0.5 * H), :, 0].mean(axis=0)
            if rows.max() > 0.05:
                sm = np.convolve(rows, np.ones(max(3, W // 40)) / max(3, W // 40), mode="same")
                c = int(sm.argmax())
                hw = 0.12 * W
                spans.append((max(0.0, c - hw), min(float(W), c + hw), 0.22 * H, self.ground))
        self.leaves = []
        for k in range(LEAVES if spans else 0):
            x0, x1, y0, y1 = spans[k % len(spans)]
            self.leaves.append({"x0": x0, "x1": x1, "y0": y0, "y1": y1, "period": rng.uniform(6.5, 9.5), "ph": rng.uniform(0, 1),
                                "seed": rng.randrange(1 << 30), "size": rng.uniform(0.010, 0.014) * H})

    def _draw_leaves(self, img: Image.Image, gt: float) -> None:
        if not self.leaves:
            return
        d = ImageDraw.Draw(img, "RGBA")
        dark = tuple(int(c * 0.55) for c in self.mood_rgb)
        for lf in self.leaves:
            cyc = gt / lf["period"] + lf["ph"]
            k, u = int(cyc), cyc - int(cyc)
            r = random.Random(lf["seed"] + k)
            x = r.uniform(lf["x0"], lf["x1"]) + 0.03 * self.W * math.sin(2 * math.pi * u * 1.6 + r.uniform(0, 6))
            y = lf["y0"] + (lf["y1"] - lf["y0"]) * u
            al = int(230 * min(1.0, u / 0.08, (1 - u) / 0.12))
            if al <= 6:
                continue
            ang = math.radians(35 * math.sin(2 * math.pi * u * 2 + r.uniform(0, 6)))
            s = lf["size"]
            pts = [(-s, 0), (0, -0.45 * s), (s, 0), (0, 0.45 * s)]  # a small almond leaf
            poly = [(x + px * math.cos(ang) - py * math.sin(ang), y + px * math.sin(ang) + py * math.cos(ang)) for px, py in pts]
            d.polygon(poly, fill=(*PAINT_RGB, al), outline=(*dark, al))

    # ── one frame ────────────────────────────────────────────────────────────────────────────────────────────────
    def frame(self, t: float, gt: float, wall_rgb=None) -> Image.Image:
        n = int(round(t * FPS))
        arr = self.shimmer(self.base(wall_rgb or self.mood_rgb), gt)
        img = Image.fromarray(arr, "RGBA")
        self._sky(img, gt)
        self._ground_life(img, gt)
        for i in self.order:
            self._actor(img, self.actors[i], t, n, gt)
        self._draw_leaves(img, gt)
        if self.span.key_moment:
            self._effects(img, t)
        return self._camera(img, t)

    def _life(self, a, t: float) -> tuple[float, float]:
        """(scaleY, angle°): breathing + sway."""
        br = 0.5 + 0.5 * math.sin(2 * math.pi * t / BREATH_PERIOD + a.phase)
        return 1 + BREATH_AMP * br, SWAY_DEG * math.sin(2 * math.pi * t / SWAY_PERIOD + a.sway_phase)

    def _reveal(self, a, t: float) -> tuple[float, float, float]:
        """(scaleY factor, shear, shadow 0..1) of the entrance / exit hinge at shot time t."""
        sy, shear, shadow = 1.0, 0.0, 0.0
        if getattr(a, "enter_at", None) is not None:
            u = (t - a.enter_at) / ENTER_SEC
            if u < 1:
                sy = popup_scale(u)
                shear = -0.10 * (1 - ease_out_cubic(max(0.0, u))) * (1 if sy > 0 else 0)  # top trails, then snaps upright
            shadow = min(1.0, max(0.0, u)) * max(0.0, min(1.0, (1.4 - u) / 0.4)) if u < 1.4 else 0.0
        if a.behavior == "walk_out":
            u = (t - (self.span.dur - EXIT_SEC - 0.15)) / EXIT_SEC
            if u > 0:
                sy *= max(0.0, 1 - tp.ease_in_out_sine(u))
                shear += 0.10 * tp.ease_in_out_sine(u)
                shadow = max(shadow, min(1.0, u * 2) * max(0.0, 1 - u))
        return sy, shear, shadow

    def _actor(self, img: Image.Image, a, t: float, n: int, gt: float) -> None:
        if a.kind == "prop":
            spr, fw, fh = self.sprite(a, a.key_frame)
            if "tree" in a.key:  # very gentle sway about the root
                ang = TREE_SWAY_DEG * math.sin(2 * math.pi * t / TREE_SWAY_PERIOD + a.sway_phase)
                canvas, (px, py) = _transform(spr, fw, fh, 1.0, 1.0, 0.0, ang, 1.0)
                _paste(img, canvas, int(round(a.cx - px)), int(round(a.base - py)))
            else:
                _paste(img, spr, int(round(a.cx - fw / 2 - PAD)), int(round(a.base - fh - PAD)))
            return
        sy_life, ang = self._life(a, t)
        sy_rev, shear, shadow = self._reveal(a, t)
        if a.on and a.on in self.by_key:  # a rider sits on its carrier's back: it rises with the carrier
            c = self.by_key[a.on]
            sy_rev = min(sy_rev, self._reveal(c, t)[0]) if getattr(a, "enter_at", None) is None else sy_rev
        sy = sy_life * sy_rev
        if sy <= 0.01:
            return
        dy = 0.0
        if a.on and a.on in self.by_key:
            c = self.by_key[a.on]
            c_sy = self._life(c, t)[0] * self._reveal(c, t)[0]
            dy = (a.base - c.base) * (c_sy - 1)  # carrier's top moves with its scale (anchored at its feet)
        if a.behavior == "swim":
            dy += 0.012 * self.sprite(a, a.static)[2] * math.sin(2 * math.pi * t / 2.6 + a.phase)  # floating, no strokes
        elif a.behavior == "tremble":
            dy += 0.003 * self.sprite(a, a.static)[2] * math.sin(2 * math.pi * 9 * t)
        if shadow > 0.01:
            self._contact_shadow(img, a, shadow)
        cur, before, w = self.pose_at(a, t)
        layers = [(cur, 1.0)] if before is None else [(before, 1 - w), (cur, w)]
        for name, alpha in layers:
            spr, fw, fh = self.sprite(a, name)
            canvas, (px, py) = _transform(spr, fw, fh, 1.0, sy, shear * a.dir, ang * a.dir, 1.0)
            if alpha < 0.999:
                canvas = canvas.copy()
                canvas.putalpha(canvas.getchannel("A").point(lambda v, al=alpha: int(v * al)))
            _paste(img, canvas, int(round(a.cx - px)), int(round(a.base - py + dy)))

    def _contact_shadow(self, img: Image.Image, a, g: float) -> None:
        _, fw, fh = self.sprite(a, a.static)
        rx, ry = 0.38 * fw * (0.3 + 0.7 * g), 0.035 * fh + 2
        sh = Image.new("RGBA", (int(2 * rx) + 8, int(2 * ry) + 8), (0, 0, 0, 0))
        ImageDraw.Draw(sh).ellipse((4, 4, 4 + 2 * rx, 4 + 2 * ry), fill=(0, 0, 0, int(110 * g)))
        _paste(img, sh, int(round(a.cx - rx - 4)), int(round(a.base - ry - 4)))

    def _camera(self, img: Image.Image, t: float) -> Image.Image:
        box = tp.camera_at(self.plan.move, t, self.span.dur, self.W, self.H, speaker_box=self.speaker_box,
                           cast_box=self.cast_box, pan_dir=self.pan_dir)
        return img.convert("RGB").resize((self.W, self.H), Image.BILINEAR, box=box)
