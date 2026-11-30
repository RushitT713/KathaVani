"""Storybook camera (reference movie.Cam + engine.camera): keyframes in set-image pixels, cosine ease between keys.

A plan key {at, target, zoom, offset?, until?, drift?} arrives at `at` (eased from the previous key) and, with
`until`, holds while drifting to zoom + drift. Targets: "wide" (whole width, bottom-aligned), a character (its
pose's top-left + offset, default the upper-middle of the figure) or {x, y}.
Rules on top of the reference: a character's feet stay above the subtitle band (the crop moves down, then zooms out),
and a push to the same character with the same framing as the last push to it is varied (tighter, drift reversed).
"""

from __future__ import annotations

import math
from typing import Callable

import cv2
import numpy as np

BAND = 0.13  # bottom share of the frame reserved for subtitles (v3: ~1 line + gradient ≈ 130/1080)
VARY_ZOOM = 0.06
TOP_CROP = 0.15  # share of a figure's height that may leave the top of the frame on a push-in


def ease_io(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return 0.5 - 0.5 * math.cos(math.pi * t)


def crop(W: int, H: int, cx: float, cy: float, z: float, aspect: float) -> tuple[float, float, float, float]:
    """(x0, y0, cw, ch) of the camera window, clamped inside the image (reference engine.camera)."""
    cw = W / z
    ch = cw / aspect
    if ch > H:
        ch = H
        cw = ch * aspect
    x0 = min(max(cx - cw / 2, 0), W - cw)
    y0 = min(max(cy - ch / 2, 0), H - ch)
    return x0, y0, cw, ch


def shoot(img: np.ndarray, cx: float, cy: float, z: float, out: tuple[int, int]) -> np.ndarray:
    OW, OH = out
    H, W = img.shape[:2]
    x0, y0, cw, ch = crop(W, H, cx, cy, z, OW / OH)
    M = np.float32([[OW / cw, 0, -x0 * OW / cw], [0, OH / ch, -y0 * OH / ch]])
    return cv2.warpAffine(img, M, (OW, OH), flags=cv2.INTER_LINEAR)


def feet_clamp(W: int, H: int, cx: float, cy: float, z: float, feet: float, aspect: float, band: float = BAND,
               fig_h: float | None = None) -> tuple[float, float]:
    """Keep `feet` (image y) above the subtitle band. A figure too tall for the window (above the band, allowing
    TOP_CROP of it, e.g. raised hands, to leave the top) first gets the zoom eased out to fit; then the window moves
    down, and zooms out only if it already touches the bottom of the image. Returns (cy, z)."""
    if fig_h:
        ch_need = fig_h * (1 - TOP_CROP) / (1 - band - 0.02)
        z = min(z, max(1.0, W / (ch_need * aspect)))
    for _ in range(40):
        x0, y0, cw, ch = crop(W, H, cx, cy, z, aspect)
        limit = y0 + ch * (1 - band)
        if feet <= limit + 0.5:
            return cy, z
        if y0 + ch < H - 0.5:  # room to move down
            cy = cy + (feet - limit)
            continue
        if z <= 1.0:
            return cy, z
        z = max(1.0, z - 0.03)
    return cy, z


class Cam:
    def __init__(self, keys: list[tuple[float, float, float, float]]):
        self.k = sorted(keys, key=lambda k: k[0]) or [(0.0, 0.0, 0.0, 1.0)]

    def at(self, t: float) -> tuple[float, float, float]:
        k = self.k
        if t <= k[0][0]:
            return k[0][1:]
        for a, b in zip(k, k[1:]):
            if t <= b[0]:
                u = ease_io((t - a[0]) / max(1e-6, b[0] - a[0]))
                return tuple(a[i] + (b[i] - a[i]) * u for i in (1, 2, 3))
        return k[-1][1:]


def build_keys(entries: list[dict], resolve: Callable, pose_box: Callable, W: int, H: int, aspect: float,
               band: float = BAND) -> tuple[list[tuple[float, float, float, float]], list[str]]:
    """entries: plan camera keys; resolve(ref) → seconds; pose_box(name, t) → (x, y, w, h) of that character's pose.
    Returns sorted (t, cx, cy, z) keys and warnings."""
    keys, warns = [], []
    last_push: dict[str, tuple] = {}
    for i, e in enumerate(entries):
        t = resolve(e["at"])
        z = float(e.get("zoom") or 1.0)
        tgt = e.get("target", "wide")
        drift = float(e.get("drift") or 0.0)
        feet = fig_h = None
        if tgt == "wide":
            cx, cy = W / 2, H
        elif isinstance(tgt, dict):
            cx, cy = tgt["x"], tgt["y"]
        else:
            x, y, w, h = pose_box(tgt, t)
            ox, oy = e.get("offset") or (w * 0.5, h * 0.4)
            cx, cy, feet, fig_h = x + ox, y + oy, y + h, h
            sig = (round(cx), round(cy), round(z, 3))
            if z > 1.0 and last_push.get(tgt) == sig:
                z += VARY_ZOOM
                drift = -drift
                warns.append(f"camera[{i}]: same push on {tgt} as last time; varied (zoom {z:.2f}, drift reversed)")
            if z > 1.0:
                last_push[tgt] = sig
        if feet is not None:
            cy2, z2 = feet_clamp(W, H, cx, cy, z, feet, aspect, band, fig_h)
            cy, z = cy2, z2
        keys.append((t, cx, cy, z))
        if "until" in e:
            t2 = resolve(e["until"])
            z_end = max(1.0, z + drift)
            if feet is not None:
                cy_e, z_end = feet_clamp(W, H, cx, cy, z_end, feet, aspect, band, fig_h)
            else:
                cy_e = cy
            if t2 > t:
                keys.append((t2, cx, cy_e, z_end))
    keys.sort(key=lambda k: k[0])
    return keys, warns
