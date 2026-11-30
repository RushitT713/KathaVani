"""Storybook camera (reference movie.Cam + engine.camera): keyframes in set-image pixels, cosine ease between keys.

A plan key {at, target, zoom, offset?, travel?, until?, drift?} is a move that ARRIVES at `at` after `travel`
seconds (default 1.5, never starting before the previous hold ends), then a hold until the next move starts; with
`until` the hold drifts to zoom + drift. Targets: "wide" (whole width, bottom-aligned, zoom 1), a character (aimed at
its pose's top-left + offset, default the upper-middle of the figure) or {x, y}.

Framing rules, in priority order (solve_frame):
 1. the target's FULL figure (layer bbox: raised hands, horns, crown … to the feet) is inside the frame with a 4 %
    margin at the top and sides; the zoom is min(requested, the largest zoom that fits it);
 2. feet may sit behind the subtitle band (as in v3), but stay inside the frame;
 3. nobody is left partly in frame: another character more than SLIVER inside is included (a two-shot, zooming out),
    a smaller sliver is pushed fully out by shifting (or included when no shift can);
 4. close-ups zoom at most 1.3 (more only for a small figure), "wide" is zoom 1.
Timing rules (retime): the camera never moves during a pop-up (it finishes before or starts after), and never
arrives on a character that has not popped up yet (no waiting on an empty spot).
`framing_clips` reports every character clipped by the frame during a hold.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import cv2
import numpy as np

MARGIN = 0.04  # top / side margin around an included figure, share of the frame
SLIVER = 0.15  # share of another character's bbox inside the frame above which it is included, not pushed out
MAX_CLOSE = 1.3  # close-up zoom cap …
SMALL_FILL = 0.5  # … unless the figure fills less than this share of the frame height at that cap
MAX_ZOOM = 2.0
TRAVEL = 1.5  # default move duration (s)
MIN_TRAVEL = 0.6
POP_SETTLE = 0.1  # still time after a pop-up ends
POP_OVERSHOOT = 0.13  # ease_out_back(1.9) peaks at 1.12 × height: the head rises that much during the pop
VARY_ZOOM = 0.06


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


# ---- figures ----
Box = tuple[float, float, float, float]  # x0, y0, x1, y1 in set pixels


def union(boxes) -> Box | None:
    boxes = [b for b in boxes if b]
    if not boxes:
        return None
    return min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)


@dataclass
class Figure:
    """A character's on-screen extent over time: poses [(from_t, box)] (first from_t = -inf), visible [t_in, t_out),
    pop = (start, end) of its pop-up (the box is taller by POP_OVERSHOOT then)."""
    name: str
    poses: list[tuple[float, Box]]
    t_in: float = -math.inf
    t_out: float = math.inf
    pop: tuple[float, float] | None = None

    def visible(self, t: float) -> bool:
        return self.t_in <= t < self.t_out

    def box(self, t: float) -> Box | None:
        if not self.visible(t):
            return None
        b = [p for p in self.poses if p[0] <= t][-1][1] if self.poses[0][0] <= t else self.poses[0][1]
        if self.pop and self.pop[0] <= t < self.pop[1]:  # the actor never rises past the image top (y 0)
            b = (b[0], max(min(b[1], 0.0), b[1] - POP_OVERSHOOT * (b[3] - b[1])), b[2], b[3])
        return b

    def span(self, t0: float, t1: float) -> Box | None:
        """Union of every box shown in [t0, t1] (pop overshoot included), None if not visible then."""
        a, b = max(t0, self.t_in), min(t1, self.t_out)
        if a > b or (a == b and not self.visible(a)):
            return None
        ts = [a] + [p[0] for p in self.poses if a < p[0] <= b]
        if self.pop and self.pop[0] <= b and self.pop[1] > a:
            ts.append(max(a, self.pop[0]))
        return union(self.box(t) for t in ts)


def inside_share(b: Box, win: Box) -> float:
    ix = max(0.0, min(b[2], win[2]) - max(b[0], win[0]))
    iy = max(0.0, min(b[3], win[3]) - max(b[1], win[1]))
    area = max(1e-6, (b[2] - b[0]) * (b[3] - b[1]))
    return ix * iy / area


def clipped_edges(b: Box, win: Box, tol: float = 1.0) -> list[str]:
    """Edges of `win` that cut `b` ([] when b is fully inside or fully outside)."""
    if b[2] <= win[0] + tol or b[0] >= win[2] - tol or b[3] <= win[1] + tol or b[1] >= win[3] - tol:
        return []
    return [e for e, cut in (("top", b[1] < win[1] - tol), ("bottom", b[3] > win[3] + tol),
                             ("left", b[0] < win[0] - tol), ("right", b[2] > win[2] + tol)) if cut]


# ---- framing ----
def zoom_cap(box: Box | None, W: int, aspect: float) -> float:
    """MAX_CLOSE, or more for a figure that would fill less than SMALL_FILL of the frame height at MAX_CLOSE."""
    if not box:
        return MAX_CLOSE
    h = box[3] - box[1]
    fill_at = lambda z: h * z * aspect / W  # noqa: E731
    if fill_at(MAX_CLOSE) >= SMALL_FILL:
        return MAX_CLOSE
    return min(MAX_ZOOM, SMALL_FILL * W / (h * aspect))


def _place(W, H, aspect, z, want, inc: list[Box], exc: list[tuple[Box, str]]):
    cw = W / z
    ch = cw / aspect
    if ch > H:
        ch, cw = H, H * aspect
    mx, my = MARGIN * cw, MARGIN * ch
    xlo, xhi, ylo, yhi = 0.0, W - cw, 0.0, H - ch
    for b in inc:
        xlo = max(xlo, min(W, b[2] + mx) - cw)
        xhi = min(xhi, max(0.0, b[0] - mx))
        ylo = max(ylo, min(H, b[3] + 2) - ch)
        yhi = min(yhi, max(0.0, b[1] - my))
    for b, side in exc:
        if side == "right":
            xhi = min(xhi, b[0] - cw)
        else:
            xlo = max(xlo, b[2])
    if xlo > xhi + 1e-6 or ylo > yhi + 1e-6:
        return None
    x0 = min(max(want[0] - cw / 2, xlo), xhi)
    y0 = min(max(want[1] - ch / 2, ylo), yhi)
    return x0, y0, cw, ch


def place(W, H, aspect, z_req, want, inc, exc):
    """Largest zoom ≤ z_req (down to 1) at which every `inc` box fits with margins and every `exc` box is out;
    the window as near `want` (center) as that allows. None if not even zoom 1 works."""
    z = max(1.0, z_req)
    while True:
        r = _place(W, H, aspect, z, want, inc, exc)
        if r or z <= 1.0:
            return r, z
        z = max(1.0, z - 0.005)


def solve_frame(W: int, H: int, aspect: float, z_req: float, want: tuple[float, float], target: str | None,
                boxes: dict[str, Box]) -> tuple[tuple[float, float, float], list[str]]:
    """(cx, cy, z) obeying the framing rules for the characters `boxes` (name → bbox during the hold)."""
    inc = [target] if target in boxes else []
    exc: dict[str, str] = {}
    notes: list[str] = []
    for _ in range(4 * len(boxes) + 2):
        r, z = place(W, H, aspect, z_req, want, [boxes[n] for n in inc], [(boxes[n], s) for n, s in exc.items()])
        if r is None:
            if exc:  # can't push it out: include it after all
                n = list(exc)[-1]
                del exc[n]
                inc.append(n)
                continue
            # even zoom 1 can't hold everyone: best effort, keep the target
            r, z = place(W, H, aspect, 1.0, want, [boxes[target]] if target in boxes else [], [])
            if r is None:
                cw = W
                r = (0.0, H - cw / aspect, cw, cw / aspect)
            notes.append("cannot frame " + ", ".join(inc) + " fully")
            break
        x0, y0, cw, ch = r
        win = (x0, y0, x0 + cw, y0 + ch)
        partial = [(inside_share(b, win), n) for n, b in boxes.items() if n not in inc and n not in exc and clipped_edges(b, win)]
        if not partial:
            break
        share, n = max(partial)
        if share > SLIVER:
            inc.append(n)
            if n != target and target:
                notes.append(f"widened to include {n}")
        else:
            b = boxes[n]
            exc[n] = "right" if (b[0] + b[2]) / 2 > x0 + cw / 2 else "left"
    x0, y0, cw, ch = r
    return (x0 + cw / 2, y0 + ch / 2, z), notes


# ---- keys ----
@dataclass
class _Key:
    i: int
    a: float  # arrival
    s: float  # move start
    travel: float
    entry: dict
    until: float | None = None


def _retime(ks: list[_Key], figures: dict[str, Figure], duration: float, warns: list[str]) -> list[_Key]:
    """Move windows [s, a]: start `travel` before the arrival, never before the previous hold ends, never during a
    pop-up (finish just before it, or start after it when the move heads for the popping character), never arriving
    on a character before its pop-up is over."""
    busy: list[list] = []  # merged pop-up windows [start, end + settle, {names}]
    for p0, p1, n in sorted((f.pop[0], f.pop[1] + POP_SETTLE, n) for n, f in figures.items() if f.pop):
        if busy and p0 <= busy[-1][1]:
            busy[-1][1] = max(busy[-1][1], p1)
            busy[-1][2].add(n)
        else:
            busy.append([p0, p1, {n}])

    def end_of(k: _Key) -> float:
        return max(k.a, k.until if k.until is not None else k.a)

    def free(s: float, a: float) -> bool:
        return not any(s < p1 and a > p0 for p0, p1, _ in busy)

    def after(t: float) -> float:
        """first moment ≥ t outside every pop-up window"""
        for p0, p1, _ in busy:
            if p0 <= t < p1:
                t = p1
        return t

    def chain():
        for j, k in enumerate(ks):
            if j == 0:
                k.s = k.a
            else:
                k.s = max(k.s, end_of(ks[j - 1]))
                if k.a < k.s + MIN_TRAVEL:
                    k.a = k.s + k.travel
            if k.until is not None and k.until < k.a:
                k.until = k.a

    for k in ks:
        k.s = k.a - k.travel
    chain()
    planned = {k.i: (k.s, k.a) for k in ks}
    for j, k in enumerate(ks):
        tgt = k.entry.get("target")
        f = figures.get(tgt) if isinstance(tgt, str) else None
        next_a = ks[j + 1].a if j + 1 < len(ks) else math.inf
        ready = f.pop[1] + POP_SETTLE if f and f.pop and f.pop[0] < next_a else -math.inf
        if j > 0 and k.a < ready:  # never wait on the spot where a character is about to pop up
            k.s = max(k.s, ready)
            k.a = k.s + k.travel
        if j > 0 and not free(k.s, k.a):
            opts = []
            s = max(k.s, end_of(ks[j - 1]))
            while True:  # start after the pop-ups
                s2 = after(s)
                if free(s2, s2 + k.travel):
                    opts.append((s2, s2 + k.travel))
                    break
                s = next(p1 for p0, p1, _ in busy if s2 < p1 and s2 + k.travel > p0)
            first = next(p0 for p0, p1, _ in busy if k.s < p1 and k.a > p0)
            ea = first - 0.05  # or finish just before them
            es = max(end_of(ks[j - 1]), ea - k.travel)
            if ea - es >= MIN_TRAVEL and es >= ready and free(es, ea):
                opts.append((es, ea))
            k.s, k.a = min(opts, key=lambda o: abs(o[1] - planned[k.i][1]))
        if k.until is not None:  # a drifting hold stops drifting when a pop-up starts
            k.until = min([k.until] + [p0 for p0, p1, _ in busy if k.a < p0 < k.until])
        chain()
    for k in ks:
        s0, a0 = planned[k.i]
        if abs(k.a - a0) > 0.05:
            warns.append(f"camera[{k.i}]: moved to {k.s:.2f}→{k.a:.2f} s (was →{a0:.2f}) to keep still during pop-ups")
    kept = []
    for k in ks:
        if kept and k.s >= duration - 0.2:
            warns.append(f"camera[{k.i}]: dropped (pushed past the scene end)")
            continue
        k.a = min(k.a, duration)
        kept.append(k)
    return kept


def _same_shot(a: tuple, b: tuple, W: int) -> bool:
    cw = W / max(a[2], b[2])
    return abs(a[0] - b[0]) < 0.03 * cw and abs(a[1] - b[1]) < 0.03 * cw and abs(a[2] - b[2]) < 0.04


def _fits(f: tuple, boxes: dict[str, Box], W: int, H: int, aspect: float) -> bool:
    x0, y0, cw, ch = crop(W, H, *f, aspect)
    win = (x0, y0, x0 + cw, y0 + ch)
    return not any(clipped_edges(b, win) for b in boxes.values())


def build_keys(entries: list[dict], resolve: Callable, figures: dict[str, Figure], W: int, H: int, aspect: float,
               duration: float) -> tuple[list[tuple[float, float, float, float]], list[tuple[float, float]], list[str]]:
    """entries: plan camera keys; resolve(ref) → scene seconds; figures: name → Figure.
    Returns (Cam keys (t, cx, cy, z), holds [(t0, t1)] when the camera is still or drifting, warnings)."""
    warns: list[str] = []
    ks = []
    for i, e in enumerate(entries):
        k = _Key(i=i, a=resolve(e["at"]), s=0.0, travel=float(e.get("travel") or TRAVEL), entry=e)
        if "until" in e:
            k.until = resolve(e["until"])
        ks.append(k)
    ks.sort(key=lambda k: k.a)
    if not ks:
        ks = [_Key(i=-1, a=0.0, s=0.0, travel=TRAVEL, entry={"target": "wide"})]
    ks = _retime(ks, figures, duration, warns)
    keys, holds = [], []
    last_push: dict[str, tuple] = {}
    prev_end = None
    for j, k in enumerate(ks):
        e = k.entry
        hold_end = ks[j + 1].s if j + 1 < len(ks) else duration
        hold_end = max(hold_end, k.a)
        boxes = {n: b for n, f in figures.items() if (b := f.span(k.a, hold_end))}
        tgt = e.get("target", "wide")
        z = float(e.get("zoom") or 1.0)
        drift = float(e.get("drift") or 0.0)
        target = None
        if tgt == "wide":
            want, z = (W / 2, H), 1.0
        elif isinstance(tgt, dict):
            want, z = (tgt["x"], tgt["y"]), min(z, MAX_CLOSE)
        else:
            target = tgt
            f = figures[tgt]
            b = f.span(k.a, hold_end) or f.box(max(k.a, f.t_in)) or f.poses[0][1]
            x, y, w, h = b[0], b[1], b[2] - b[0], b[3] - b[1]
            ox, oy = e.get("offset") or (w * 0.5, h * 0.4)
            want = (x + ox, y + oy)
            sig = (round(want[0]), round(want[1]), round(z, 3))
            if z > 1.0 and last_push.get(tgt) == sig:
                z += VARY_ZOOM
                drift = -drift
                warns.append(f"camera[{k.i}]: same push on {tgt} as last time; varied (zoom {z:.2f}, drift reversed)")
            if z > 1.0:
                last_push[tgt] = sig
            z = min(z, zoom_cap(b, W, aspect))
        (cx, cy, zz), notes = solve_frame(W, H, aspect, z, want, target, boxes)
        warns += [f"camera[{k.i}]: {n}" for n in notes]
        if prev_end is not None and _same_shot(prev_end, (cx, cy, zz), W) and _fits(prev_end, boxes, W, H, aspect):
            cx, cy, zz = prev_end  # a near-identical framing: keep holding instead of a tiny move
        if prev_end is not None and k.s > keys[-1][0] + 1e-3:
            keys.append((k.s, *prev_end))
        keys.append((k.a, cx, cy, zz))
        end = (cx, cy, zz)
        if k.until is not None and k.until > k.a:
            z_end = max(1.0, zz + drift)
            if target:
                z_end = min(z_end, zoom_cap(boxes.get(target), W, aspect) + max(0.0, drift))
            (cx2, cy2, z2), _ = solve_frame(W, H, aspect, z_end, (cx, cy), target, boxes)
            keys.append((k.until, cx2, cy2, z2))
            end = (cx2, cy2, z2)
        prev_end = end
        holds.append((k.a, hold_end))
    keys.sort(key=lambda q: q[0])
    return keys, holds, warns


def framing_clips(cam: Cam, holds: list[tuple[float, float]], figures: dict[str, Figure], W: int, H: int, aspect: float,
                  step: float = 0.1) -> list[dict]:
    """Every character whose bbox is cut by the frame during a hold: [{character, from, to, edges}] (scene seconds)."""
    out: list[dict] = []
    for t0, t1 in holds:
        n = max(1, int(math.ceil((t1 - t0) / step)))
        open_: dict[str, dict] = {}
        for i in range(n + 1):
            t = min(t1, t0 + i * step)
            if t >= t1 and i > 0 and t1 - t0 > 1e-6:
                t = t1 - 1e-3
            x0, y0, cw, ch = crop(W, H, *cam.at(t), aspect)
            win = (x0, y0, x0 + cw, y0 + ch)
            seen = set()
            for name, f in figures.items():
                b = f.box(t)
                edges = clipped_edges(b, win) if b else []
                if not edges:
                    continue
                seen.add(name)
                c = open_.get(name)
                if c:
                    c["to"] = t
                    c["edges"] = sorted(set(c["edges"]) | set(edges))
                else:
                    open_[name] = {"character": name, "from": t, "to": t, "edges": edges}
            for name in [k for k in open_ if k not in seen]:
                out.append(open_.pop(name))
        out += open_.values()
    return sorted(out, key=lambda c: c["from"])
