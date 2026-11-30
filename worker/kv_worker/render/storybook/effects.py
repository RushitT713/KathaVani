"""Storybook effects (reference fx.py), all in set-image pixels and pure functions of t:
glow (warm additive light), rain (slanted paint streaks + darken), birds (2-frame sky sprites), falling leaves,
stars (twinkling glows), Ash (top-down dissolve into rising particles), shake, vignette.
"""

from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from .actor import comp
from .layers import PAINT


def glow(canvas, cx, cy, r, strength, color=(255, 214, 150)) -> None:
    if strength <= 0 or r <= 0:
        return
    H, W = canvas.shape[:2]
    y0, y1, x0, x1 = int(max(0, cy - r)), int(min(H, cy + r)), int(max(0, cx - r)), int(min(W, cx + r))
    if y1 <= y0 or x1 <= x0:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1]
    d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / r
    g = (np.clip(1 - d, 0, 1) ** 2 * strength).astype(np.float32)
    roi = canvas[y0:y1, x0:x1]
    roi += g[..., None] * (np.asarray(color, np.float32) - roi) * 0.85


def rain(canvas, t, strength, seed=3, paint=PAINT) -> None:
    if strength <= 0:
        return
    H, W = canvas.shape[:2]
    rng = np.random.default_rng(int(seed))
    n = 220
    xs, ys = rng.uniform(0, W + 300, n), rng.uniform(0, H, n)
    sp, ln = rng.uniform(900, 1300, n), rng.uniform(18, 34, n)
    ov = np.zeros((H, W), np.float32)
    for i in range(n):
        y = (ys[i] + sp[i] * t) % (H + 60) - 30
        x = (xs[i] - 0.25 * sp[i] * t) % (W + 300) - 150
        cv2.line(ov, (int(x), int(y)), (int(x - ln[i] * 0.25), int(y - ln[i])), 1.0, 2, cv2.LINE_AA)
    a = (ov * 0.55 * strength)[..., None]
    canvas += (np.asarray(paint, np.float32) - canvas) * a
    canvas *= 1 - 0.12 * strength


class Sprites:
    """Two-frame sky sprites (assets/sky/<name>_a/_b.png), repainted, cached per height."""

    def __init__(self, sky_dir: Path, paint=PAINT):
        self.dir, self.paint, self.cache = Path(sky_dir), paint, {}

    def get(self, name: str, h: int) -> list[np.ndarray]:
        key = (name, h)
        if key not in self.cache:
            frames = []
            for s in ("a", "b"):
                im = Image.open(self.dir / f"{name}_{s}.png").convert("RGBA")
                im = im.crop(im.getbbox())
                im = im.resize((max(1, int(im.width * h / im.height)), h), Image.LANCZOS)
                a = np.asarray(im).astype(np.float32)
                frames.append(np.dstack([np.broadcast_to(np.asarray(self.paint, np.float32), a[..., :3].shape), a[..., 3:] / 255]).astype(np.float32))
            self.cache[key] = frames
        return self.cache[key]


def default_flock(direction: str, count: int, y: float, speed: float, W: int) -> list[list[float]]:
    out = []
    for i in range(int(count)):
        if direction == "ltr":
            out.append([-120 - 70 * i, y + 35 * ((i * 7) % 3) - 30, speed + 4 * (i % 3), 1.1 * i])
        else:
            out.append([W + 64 + 80 * i, y + 35 * ((i * 5) % 3) - 30, -(speed + 4 * (i % 3)), 1.1 * i])
    return out


def birds(canvas, t, flock, frames) -> None:
    for x0, y0, vx, ph in flock:
        x = x0 + vx * t
        y = y0 + 6 * math.sin(t * 1.3 + ph)
        comp(canvas, frames[int(t * 4 + ph) % 2], int(x), int(y))


class Leaves:
    def __init__(self, n, region, seed=1):
        rng = np.random.default_rng(int(seed))
        x0, y0, x1, y1 = region
        self.p = [dict(x=rng.uniform(x0, x1), y=rng.uniform(y0, y1), t0=rng.uniform(0, 6), vy=rng.uniform(35, 60), amp=rng.uniform(15, 40),
                       f=rng.uniform(.5, 1), sz=rng.uniform(7, 11), rot=rng.uniform(0, 6)) for _ in range(int(n))]

    def draw(self, canvas, t, wind=0.0, paint=PAINT):
        H, W = canvas.shape[:2]
        pc = np.asarray(paint, np.float32)
        for p in self.p:
            tt = (t + p["t0"]) % 9
            y = p["y"] + p["vy"] * tt
            x = p["x"] + p["amp"] * math.sin(tt * p["f"] * 2 * math.pi) + wind * tt
            if y > H - 40:
                continue
            fade = min(1, tt / 0.8) * min(1, (H - 40 - y) / 80)
            ang = math.degrees(p["rot"] + math.sin(tt * 2) * 0.8)
            r = int(p["sz"]) + 3
            xi, yi = int(x), int(y)
            if xi - r < 0 or yi - r < 0 or xi + r >= W or yi + r >= H:
                continue
            m = np.zeros((2 * r, 2 * r), np.float32)
            cv2.ellipse(m, (r, r), (int(p["sz"]), max(2, int(p["sz"] * 0.42))), ang, 0, 360, 1.0, -1, cv2.LINE_AA)
            m = (m * 0.9 * fade)[..., None]
            roi = canvas[yi - r:yi + r, xi - r:xi + r]
            roi += (pc - roi) * m


def stars(canvas, t, pts, r, strength):
    for x, y, ph in pts:
        glow(canvas, x, y, r, strength * (0.5 + 0.5 * math.sin(t * 2.2 + ph)))


def star_points(count, region, seed):
    rng = np.random.default_rng(int(seed))
    x0, y0, x1, y1 = region
    return [(rng.uniform(x0, x1), rng.uniform(y0, y1), rng.uniform(0, 6)) for _ in range(int(count))]


class Ash:
    """Dissolve an actor top-down into rising ash particles (progress p: 0 → 1 over its duration)."""

    def __init__(self, L, x, y, seed=5, paint=PAINT):
        a = L[..., 3]
        ys, xs = np.nonzero(a > 0.5)
        rng = np.random.default_rng(int(seed))
        k = rng.choice(len(ys), min(1400, len(ys)), replace=False) if len(ys) else np.zeros(0, int)
        self.px, self.py = xs[k] + x, ys[k] + y
        self.h, self.y0 = L.shape[0], y
        self.vx, self.vy = rng.normal(0, 40, len(k)), rng.uniform(-140, -40, len(k))
        self.life = rng.uniform(1.2, 2.4, len(k))
        self.noise = cv2.resize(rng.random((16, 16)).astype(np.float32), (L.shape[1], L.shape[0]))
        self.color = np.asarray(paint, np.float32) * 0.75 + np.array([60, 55, 50], np.float32) * 0.25
        self.start = (self.py - self.y0) / (1.25 * self.h)

    def mask(self, L, p):
        nz = self.noise if self.noise.shape == L.shape[:2] else cv2.resize(self.noise, (L.shape[1], L.shape[0]))
        rows = np.arange(L.shape[0])[:, None] + nz * 60
        M = L.copy()
        M[..., 3] *= (rows > p * 1.25 * self.h).astype(np.float32)
        return M

    def particles(self, canvas, p):
        H, W = canvas.shape[:2]
        for i in np.nonzero(p > self.start)[0]:
            age = (p - self.start[i]) * 2.2
            if age > self.life[i]:
                continue
            x = int(self.px[i] + self.vx[i] * age)
            y = int(self.py[i] + self.vy[i] * age - 20 * age * age)
            f = 1 - age / self.life[i]
            r = 2 if i % 3 else 3
            if r <= x < W - r and r <= y < H - r:
                roi = canvas[y - r:y + r, x - r:x + r]
                roi += (self.color - roi) * f


def shake_offset(t, at, dur, amp, freq) -> tuple[float, float]:
    if at < t < at + dur:
        return math.sin(t * freq[0]) * amp[0], math.cos(t * freq[1]) * amp[1]
    return 0.0, 0.0


def vignette(W: int, H: int) -> np.ndarray:
    yy, xx = np.mgrid[0:H, 0:W]
    d = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
    return (1 - np.clip(d - 0.75, 0, 1) * 0.45).astype(np.float32)[..., None]
