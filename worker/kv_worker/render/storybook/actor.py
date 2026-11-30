"""Actor (reference movie.Actor + engine.actor_frame): one character on the set, drawn as a pure function of t.

Pop-up hinge: scaleY follows ease-out-back 0 → 1 (overshoot) while the top widens 0.55 → 1 (a page standing up),
alpha in the first quarter. Breathing scaleY ±1.2 % (3.5 s) and sway ±0.4° (5 s) about the feet, per-actor phase.
Pose swaps crossfade over `xfade`; exit fades out; ash dissolves the figure top-down into particles.
"""

from __future__ import annotations

import math

import cv2
import numpy as np


def ease_out_back(t: float, s: float = 1.9) -> float:
    t = min(max(t, 0.0), 1.0) - 1
    return 1 + t * t * ((s + 1) * t + s)


def warp_layer(L: np.ndarray, sy: float, topw: float, sx: float = 1.0) -> np.ndarray:
    h, w = L.shape[:2]
    nh, nw = max(1, int(h * sy)), max(1, int(w * sx))
    if nh == h and nw == w and topw >= 0.999:
        return L
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    c = (nw * (1 - topw)) / 2
    dst = np.float32([[c, 0], [nw - c, 0], [nw, nh], [0, nh]])
    M = cv2.getPerspectiveTransform(src, dst)
    return cv2.warpPerspective(L, M, (nw, nh), flags=cv2.INTER_LINEAR, borderValue=0)


def comp(canvas: np.ndarray, L: np.ndarray, x: int, y: int) -> None:
    h, w = L.shape[:2]
    H, W = canvas.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0:
        return
    sub = L[y0 - y:y1 - y, x0 - x:x1 - x]
    a = sub[..., 3:4]
    roi = canvas[y0:y1, x0:x1]
    roi += (sub[..., :3] - roi) * a


def shadow(canvas: np.ndarray, cx: float, by: float, w: float, strength: float) -> None:
    if strength <= 0:
        return
    H, W = canvas.shape[:2]
    rx, ry = int(w * 0.45), int(w * 0.07)
    pad = int(w * 0.15) + 4
    x0, y0, x1, y1 = int(cx - rx - pad), int(by - ry - pad), int(cx + rx + pad), int(by + ry + pad)
    X0, Y0, X1, Y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    if X1 <= X0 or Y1 <= Y0:
        return
    m = np.zeros((y1 - y0, x1 - x0), np.float32)
    cv2.ellipse(m, (int(cx - x0), int(by - y0)), (rx, max(1, ry)), 0, 0, 360, 1, -1)
    m = cv2.GaussianBlur(m, (0, 0), w * 0.05 + 1) * 0.35 * strength
    canvas[Y0:Y1, X0:X1] *= 1 - m[Y0 - y0:Y1 - y0, X0 - x0:X1 - x0, None]


class Actor:
    """poses: [(t or None, layer float32 h×w×4, x, y, xfade)] in time order; t_in None = on stage from the start."""

    def __init__(self, L, x, y, *, t_in=None, phase=0.0, pop=0.75, xfade=0.3):
        self.poses = [(None, L, x, y, xfade)]
        self.t_in, self.phase, self.pop, self.xf = t_in, phase, pop, xfade
        self.out = None  # (t, dur)
        self.ash = None  # (t, dur, effects.Ash)

    def swap(self, t, L, x, y, xfade=None):
        self.poses.append((t, L, x, y, self.xf if xfade is None else xfade))
        self.poses.sort(key=lambda p: -1e9 if p[0] is None else p[0])
        return self

    def pose_at(self, t):
        cur = [p for p in self.poses if p[0] is None or p[0] <= t]
        return cur[-1] if cur else self.poses[0]

    def box_at(self, t):
        _, L, x, y, _ = self.pose_at(t)
        return x, y, L.shape[1], L.shape[0]

    def visible(self, t) -> bool:
        if self.t_in is not None and t < self.t_in:
            return False
        return not (self.out and t >= self.out[0] + self.out[1])

    def draw(self, c: np.ndarray, t: float) -> None:
        if not self.visible(t):
            return
        cur = [p for p in self.poses if p[0] is None or p[0] <= t]
        items = [(cur[-1], 1.0)]
        if len(cur) > 1:
            xf = cur[-1][4]
            if xf > 0 and t - cur[-1][0] < xf:
                k = (t - cur[-1][0]) / xf
                items = [(cur[-2], 1 - k), (cur[-1], k)]
        for (_, L, x, y, _), w in items:
            self._draw1(c, t, L, x, y, w)

    def _draw1(self, c, t, L, x, y, w):
        h, wd = L.shape[:2]
        p = 99.0 if self.t_in is None else (t - self.t_in) / self.pop
        if p < 1:  # the overshoot never lifts the figure past the image top
            sy, topw, al = min(ease_out_back(p), max(1.0, (y + h) / h)), 0.55 + 0.45 * min(1, p * 1.3), min(1, p * 4)
        else:
            sy, topw, al = 1.0, 1.0, 1.0
        if self.out:
            q = (t - self.out[0]) / self.out[1]
            if q > 0:
                al *= max(0.0, 1 - q)
        sy *= 1 + 0.012 * math.sin(2 * math.pi * t / 3.5 + self.phase)
        sway = 0.4 * math.sin(2 * math.pi * t / 5 + self.phase * 1.7)
        Lw = warp_layer(L, max(sy, 0.01), topw)
        ashing = self.ash is not None and t >= self.ash[0]
        if ashing:
            prog = (t - self.ash[0]) / self.ash[1]
            Lw = self.ash[2].mask(Lw, prog)
            self.ash[2].particles(c, prog)
        if abs(sway) > 0.01:
            hh, ww = Lw.shape[:2]
            M = cv2.getRotationMatrix2D((ww / 2, hh), sway, 1)
            Lw = cv2.warpAffine(Lw, M, (ww, hh), borderValue=0)
        elif Lw is L:
            Lw = L.copy()
        Lw[..., 3] *= al * w
        bx, by = x + wd / 2, y + h
        if w > 0.5 and self.ash is None:
            shadow(c, bx, by, wd, min(1, max(0, p)) * al)
        comp(c, Lw, int(bx - Lw.shape[1] / 2), int(by - Lw.shape[0]))
