"""One storybook scene (reference scenes.py, now built from the plan): empty set + actors + effects + camera.

`SceneRenderer(spec).frame(t)` → uint8 (OH, OW, 3): set canvas → under effects → actors in cast order → over
effects → camera (+ shake) → vignette → subtitle gradient band. Every frame is a pure function of t, so any frame
range can be rendered in any process.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from . import effects as fx
from .actor import Actor
from .camera import Cam, Figure, build_keys, framing_clips, shoot
from .layers import load_bg, load_layer
from .plan import locate
from .subtitles import band_alpha, draw_band
from .timeline import SceneTimes, resolve


@dataclass
class SceneSpec:
    """Everything a process needs to draw a scene (picklable)."""
    plan: dict
    index: int
    times: SceneTimes
    roots: dict
    cuts: dict  # "full|empty" → [{file, x, y, w, h, area}]
    out: tuple[int, int]
    sky_dir: str
    subs: list = field(default_factory=list)  # [(start, end, n_lines)] scene-local visible windows


def _scaled(L: np.ndarray, x: float, y: float, s: float):
    """A layer scaled by s about its bottom-centre (the feet stay where they were painted); x, y = unscaled top-left."""
    if abs(s - 1.0) < 1e-3:
        return L, x, y
    h, w = L.shape[:2]
    nw, nh = max(1, round(w * s)), max(1, round(h * s))
    R = cv2.resize(L, (nw, nh), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC)
    R[..., 3] = np.clip(R[..., 3], 0, 1)
    return R.astype(np.float32), round(x + (w - nw) / 2), round(y + h - nh)


def cut_key(full: str, empty: str) -> str:
    return f"{full}|{empty}"


class SceneRenderer:
    def __init__(self, spec: SceneSpec):
        self.spec = spec
        plan, s = spec.plan, spec.plan["scenes"][spec.index]
        self.scene, self.paint = s, tuple(plan["paint"])
        self.R = lambda ref: resolve(ref, spec.times)
        self.D = spec.times.duration
        self.bg = load_bg(locate(s["location"], spec.roots))
        self.H, self.W = self.bg.shape[:2]
        self.warnings: list[str] = []
        self.actors: dict[str, Actor] = {}
        for name, c in s["cast"].items():
            L, x, y = self._layer(c)
            t_in = None
            pop = c["pop"]
            at = self.R(c["at"])
            if c["enter"] == "popup":
                t_in = at
            elif at > 0:
                t_in, pop = at, 0.05
            a = Actor(L, x, y, t_in=t_in, phase=c["phase"], pop=pop, xfade=c["xfade"])
            if c.get("exit"):
                a.out = (self.R(c["exit"]["at"]), c["exit"]["dur"])
            self.actors[name] = a
        for w in s["swaps"]:
            L, x, y = self._layer(w)
            self.actors[w["character"]].swap(self.R(w["at"]), L, x, y, w.get("xfade"))
        ashes = [(n, c["ash"]["at"], c["ash"]["dur"], 5) for n, c in s["cast"].items() if c.get("ash")]
        ashes += [(e["target"], e["at"], e["dur"], e["seed"]) for e in s["effects"] if e["type"] == "ash"]
        for name, at, dur, seed in ashes:
            a = self.actors[name]
            t = self.R(at)
            _, L, x, y, _ = a.pose_at(t)
            a.ash = (t, dur, fx.Ash(L, x, y, seed=seed, paint=self.paint))
        self.sprites = fx.Sprites(Path(spec.sky_dir), self.paint)
        self.fx = [self._prep(e) for e in s["effects"] if e["type"] not in ("ash",)]
        OW, OH = spec.out
        self.figures = {n: self._figure(n, a) for n, a in self.actors.items()}
        keys, self.holds, warns = build_keys(s["camera"], self.R, self.figures, self.W, self.H, OW / OH, self.D)
        self.warnings += [f"{s['id']}.{w}" for w in warns]
        self.cam = Cam(keys or [(0.0, self.W / 2, float(self.H), 1.0)])
        self.clips = framing_clips(self.cam, self.holds, self.figures, self.W, self.H, OW / OH)
        self.vig = fx.vignette(OW, OH)

    @staticmethod
    def _figure(name: str, a: Actor) -> Figure:
        poses = []
        for t, L, x, y, _ in a.poses:
            ys, xs = np.nonzero(L[..., 3] > 0.08)
            box = (x + xs.min(), y + ys.min(), x + xs.max() + 1, y + ys.max() + 1) if len(xs) else (x, y, x + L.shape[1], y + L.shape[0])
            poses.append((-np.inf if t is None else t, tuple(float(v) for v in box)))
        t_out = np.inf
        if a.out:
            t_out = a.out[0] + a.out[1]
        if a.ash:
            t_out = min(t_out, a.ash[0] + a.ash[1])
        t_in = -np.inf if a.t_in is None else a.t_in
        pop = (a.t_in, a.t_in + a.pop) if a.t_in is not None and a.pop > 0.1 else None
        return Figure(name, poses, t_in=t_in, t_out=float(t_out), pop=pop)

    def _layer(self, c: dict):
        im = c["image"]
        if isinstance(im, dict):
            meta = self.spec.cuts[cut_key(im["cut"], im.get("empty") or self.scene["location"])]
            if im["index"] >= len(meta):
                raise ValueError(f"{self.scene['id']}: cut {im['cut']} has {len(meta)} figures, index {im['index']} asked")
            m = meta[im["index"]]
            return _scaled(load_layer(Path(m["file"]), self.paint), c.get("x", m["x"]), c.get("y", m["y"]), c.get("scale", 1.0))
        return _scaled(load_layer(locate(im, self.spec.roots), self.paint), c["x"], c["y"], c.get("scale", 1.0))

    def _point(self, e: dict, t_ref: float) -> tuple[float, float]:
        if e.get("target"):
            x, y, w, h = self.actors[e["target"]].box_at(t_ref)
            ox, oy = e.get("offset") or (w * 0.5, h * 0.45)
            return x + ox, y + oy
        return e["x"], e["y"]

    def _prep(self, e: dict) -> dict:
        p = dict(e)
        for k in ("from", "to", "at"):
            if p.get(k) is not None:
                p[k] = self.R(p[k])
        typ = p["type"]
        if p.get("to") is None and typ in ("rain", "birds", "leaves", "stars"):
            p["to"] = self.D
        if typ in ("glow", "flash"):
            p["pt"] = self._point(p, p["at"] if p.get("at") is not None else (p.get("from") or 0.0))
        elif typ == "sun":
            p["pt"] = (p["x"] if p.get("x") is not None else self.W / 2, p["y"])
        elif typ == "birds":
            p["flock"] = p["flock"] or fx.default_flock(p["dir"], p["count"], p["y"], p["speed"], self.W)
        elif typ == "leaves":
            p["obj"] = fx.Leaves(p["count"], p["region"] or (0, 80, self.W, 420), p["seed"])
        elif typ == "stars":
            p["pts"] = fx.star_points(p["count"], p["region"] or (0, 0, self.W, 600), p["seed"])
        return p

    def _draw_fx(self, c: np.ndarray, t: float, over: bool) -> None:
        for e in self.fx:
            typ = e["type"]
            if typ == "shake" or bool(e.get("over")) != over:
                continue
            if typ == "rain":
                if t < e["from"]:
                    continue
                s = 1.0 if t < e["to"] - e["fade"] else max(0.0, (e["to"] - t) / max(e["fade"], 1e-6))
                fx.rain(c, t, s * e["strength"], e["seed"], self.paint)
            elif typ == "sun":
                if t < e["from"] or (e.get("to") is not None and t > e["to"]):
                    continue
                k = 1.0 if e["rise"] <= 0 else min(1.0, (t - e["from"]) / e["rise"])
                fx.glow(c, *e["pt"], e["r"], e["strength"] * k + e["wobble"] * np.sin(t * e["speed"]), e["color"])
            elif typ == "birds":
                if e["from"] <= t <= e["to"]:
                    fx.birds(c, t - e["from"], e["flock"], self.sprites.get("bird", int(e["h"])))
            elif typ == "leaves":
                if e["from"] <= t <= e["to"]:
                    e["obj"].draw(c, t, e["wind"], self.paint)
            elif typ == "stars":
                if e["from"] <= t <= e["to"]:
                    fx.stars(c, t, e["pts"], e["r"], e["strength"])
            elif typ in ("glow", "flash"):
                if e.get("at") is not None:
                    g = max(0.0, 1 - abs(t - e["at"]) / e["width"]) * e["strength"]
                else:
                    if t < e["from"] or (e.get("to") is not None and t > e["to"]):
                        continue
                    g = e["strength"] + e.get("wobble", 0.0) * np.sin(t * e.get("speed", 1.4))
                if g > 0:
                    fx.glow(c, *e["pt"], e["r"], g, e["color"])

    def shake(self, t: float) -> tuple[float, float]:
        dx = dy = 0.0
        for e in self.fx:
            if e["type"] == "shake":
                a, b = fx.shake_offset(t, e["at"], e["dur"], e["amp"], e["freq"])
                dx, dy = dx + a, dy + b
        return dx, dy

    def canvas(self, t: float) -> np.ndarray:
        c = self.bg.copy()
        self._draw_fx(c, t, over=False)
        for a in self.actors.values():
            a.draw(c, t)
        self._draw_fx(c, t, over=True)
        return c

    def frame(self, t: float) -> np.ndarray:
        c = self.canvas(t)
        cx, cy, z = self.cam.at(t)
        sx, sy = self.shake(t)
        fr = shoot(c, cx + sx, cy + sy, z, self.spec.out)
        fr *= self.vig
        for a, b, n in self.spec.subs:
            al = band_alpha(t, a, b)
            if al > 0:
                draw_band(fr, n, al)
        return np.clip(fr, 0, 255).astype(np.uint8)
