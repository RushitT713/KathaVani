"""Motion curves (M4): smooth continuous transforms on cut-outs; only mouths, legs, wings and tails swap frames.

Every function is pure: (time, actor facts) → a Pose. Transforms are in figure units (fractions of the figure's
height/width) so they work at any output size. Pivots: feet (bottom-centre), hips (45 % up), neck (80 % up).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

FPS = 24
BREATH_PERIOD, BREATH_AMP = 3.6, 0.012  # idle breath: vertical scale 1 + 1.2 %, 3.6 s
TALK_THR = 0.35  # mouth open while RMS > 0.35 x the line's p95 (PRD FR-27)
MOUTH_STEP = 3  # frames per mouth frame while voiced (8 fps)
LEG_STEP = 3  # walk legs at 8 fps
SWIM_STEP = 6  # tail at 4 fps
LAUGH_STEP = 4  # laugh at 6 fps
HOLD_FRAMES = 2  # mouth stays open this many frames after the voice dips


@dataclass
class Pose:
    frame: str  # cut-out frame name to show (talk_a, walk_b, ...)
    dx: float = 0.0  # figure widths
    dy: float = 0.0  # figure heights (negative = up)
    sx: float = 1.0
    sy: float = 1.0
    shear: float = 0.0  # top moves shear x figure height horizontally (a lean / nod forward when > 0 toward facing)
    angle: float = 0.0  # degrees about `pivot`
    pivot: str = "feet"
    clip_below: float | None = None  # sink: hide rows below the original base (figure heights from the top)


def ease(x: float) -> float:
    """Smoothstep on [0, 1], clamped."""
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def ease_in_out_sine(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return 0.5 - 0.5 * math.cos(math.pi * x)


def breath(t: float, phase: float) -> float:
    """0..1 breathing cycle (smooth sine)."""
    return 0.5 + 0.5 * math.sin(2 * math.pi * t / BREATH_PERIOD + phase)


def p95(rms: list[float]) -> float:
    if not rms:
        return 1.0
    s = sorted(rms)
    return max(1e-3, s[min(len(s) - 1, int(0.95 * (len(s) - 1)))])


class MouthState:
    """RMS-driven a/b mouth swap with a short hold (S1e), plus a smoothed speech level for the bob/nod."""

    def __init__(self) -> None:
        self.hold = 0
        self.phase = 0
        self.level = 0.0

    def step(self, r: float | None, thr: float, top: float) -> tuple[bool, float]:
        """One video frame. r = this frame's RMS (None = not speaking). Returns (mouth open, smoothed level 0..1)."""
        raw = 0.0
        if r is not None and r > thr:
            self.hold = HOLD_FRAMES
            raw = min(1.0, r / top)
        elif r is not None and self.hold > 0:
            self.hold -= 1
            raw = min(1.0, r / top)
        voiced = raw > 0
        self.phase = self.phase + 1 if voiced else 0
        k = 0.35 if raw > self.level else 0.15  # quick attack, slower release: no jitter
        self.level += (raw - self.level) * k
        return voiced and ((self.phase - 1) // MOUTH_STEP) % 2 == 0, self.level


def pair(frames: set[str], base: str, idx: int, fallback: str) -> str:
    """`base`_a / `base`_b by step index when both exist, else `fallback`."""
    a, b = f"{base}_a", f"{base}_b"
    if a in frames and b in frames:
        return b if idx % 2 else a
    return a if a in frames else fallback


def behaviour_pose(behavior: str, t: float, dur: float, n: int, frames: set[str], key: str, *, phase: float = 0.0,
                   speaking: bool = False, mouth_open: bool = False, level: float = 0.0, fig_w_over_h: float = 1.0,
                   enter_dist: float = 0.0, exit_dist: float = 0.0) -> Pose:
    """The pose of one cast member at shot time t (seconds) / frame n. `key` = its key-frame cut-out (first frame).
    enter_dist / exit_dist: how far (figure widths, signed toward facing) a walker travels in or out."""
    b = behavior or "idle"
    br = breath(t, phase)
    pose = Pose(frame=key, sy=1 + BREATH_AMP * br, sx=1 + 0.3 * BREATH_AMP * br)

    # mouths: a speaker swaps talk (or laugh) a/b on the voice; a gentle bob + nod with the speech level
    def talk_frame() -> str:
        if b == "laugh" and "laugh_a" in frames:
            return "laugh_b" if mouth_open and "laugh_b" in frames else "laugh_a"
        if "talk_a" in frames and key in ("talk_a", "talk_b"):
            return "talk_b" if mouth_open and "talk_b" in frames else "talk_a"
        if key.endswith("_a") and key[:-1] + "b" in frames:
            return key[:-1] + "b" if mouth_open else key
        return key

    if b in ("idle", "talk"):
        if speaking:
            pose.frame = talk_frame()
    elif b == "laugh":
        pose.frame = pair(frames, "laugh", n // LAUGH_STEP, key) if not speaking else talk_frame()
        pose.dy -= 0.012 * abs(math.sin(math.pi * n / LAUGH_STEP))
    elif b in ("walk_in", "walk_out"):
        # walk_in: slide from off-frame to the mark over the first 60 %; walk_out: from the mark off-frame, from 15 %
        if b == "walk_in":
            u = ease_in_out_sine(t / max(0.1, 0.6 * dur))
            pose.dx = -enter_dist * (1 - u)
            moving = u < 1
        else:
            u = ease_in_out_sine((t - 0.15 * dur) / max(0.1, 0.85 * dur))
            pose.dx = exit_dist * u
            moving = 0 < u < 1
        if moving:
            pose.frame = pair(frames, "walk", n // LEG_STEP, key)
            pose.dy -= 0.025 * abs(math.sin(math.pi * n / LEG_STEP))
        elif speaking:
            pose.frame = talk_frame()
    elif b == "hop":
        # two eased hops forward between 25 % and 75 % of the shot
        for k, (t0, t1) in enumerate(((0.25, 0.47), (0.53, 0.75))):
            u = (t / max(0.1, dur) - t0) / (t1 - t0)
            if 0 <= u <= 1:
                pose.dy -= 0.22 * 4 * u * (1 - u)
                pose.angle = -6 * math.sin(math.pi * u)
                pose.frame = pair(frames, "walk", 0 if u < 0.5 else 1, key)
            pose.dx += 0.18 * ease(u)
    elif b == "tremble":
        pose.frame = "scared" if "scared" in frames else key
        pose.dx += 0.006 * math.sin(2 * math.pi * 11 * t) + 0.004 * math.sin(2 * math.pi * 17.3 * t + 1.1)
        pose.dy += 0.004 * math.sin(2 * math.pi * 13 * t + 0.4)
    elif b == "sink":
        pose.frame = "sad" if "sad" in frames else key
        pose.dy += 0.35 * ease((t - 0.2 * dur) / max(0.1, 0.7 * dur))
        pose.clip_below = 1.0
    elif b in ("jab", "bite"):
        # bite (holding someone): a slow tug back and forth; jab: one quick lunge forward and back at 35-60 %
        if b == "bite":
            pose.dx -= 0.012 * math.sin(2 * math.pi * t / 1.4)
            pose.angle = 0.6 * math.sin(2 * math.pi * t / 1.4)
        else:
            u = (t / max(0.1, dur) - 0.35) / 0.25
            if 0 <= u <= 1:
                pose.dx += 0.07 * math.sin(math.pi * u)
                pose.frame = pair(frames, "bite", 1 if 0.25 < u < 0.75 else 0, key)
    elif b == "swim":
        pose.frame = pair(frames, "swim", n // SWIM_STEP, key)
        pose.dx += 0.10 * (t / max(0.1, dur))
        pose.dy += 0.03 * math.sin(2 * math.pi * t / 2.2 + phase)
        pose.angle = 1.2 * math.sin(2 * math.pi * t / 2.2 + phase + 0.8)
    elif b in ("bow", "lean"):
        pose.pivot = "hips"
        pose.angle = (12 if b == "bow" else 5) * ease_in_out_sine(t / max(0.1, 0.4 * dur))

    if speaking:  # head nod / bob with the voice (the figure leans a touch toward whom it speaks to)
        pose.dy -= 0.018 * level
        pose.shear += 0.03 * level * math.sin(2 * math.pi * t / 0.9)
    return pose


def drift(t: float, dur: float, purpose: str, move: str, zoom_end: float) -> tuple[float, float, float]:
    """Camera at shot time t → (zoom, pan x, pan y) as fractions of the frame (zoom ≥ 1, pan is the crop centre
    offset). Push-in eases to zoom_end; establishing/travel/transition drift; dialogue holds with a very slow drift."""
    u = t / max(0.1, dur)
    if move == "push-in" and zoom_end > 1.001:
        return 1 + (zoom_end - 1) * ease_in_out_sine(u), 0.0, 0.0
    if move == "pull-out":
        return 1.06 - 0.06 * ease_in_out_sine(u), 0.0, 0.0
    if purpose == "dialogue":
        return 1.004 + 0.004 * u, 0.0015 * math.sin(math.pi * u), 0.0
    if move == "pan-right":
        return 1.03, -0.012 + 0.024 * ease_in_out_sine(u), 0.0
    if move == "pan-left":
        return 1.03, 0.012 - 0.024 * ease_in_out_sine(u), 0.0
    return 1.006 + 0.014 * ease_in_out_sine(u), 0.004 * math.sin(math.pi * u), 0.0
