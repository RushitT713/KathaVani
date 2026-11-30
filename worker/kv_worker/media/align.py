"""Voices v2 alignment (Phase 3): snap the aligner's per-line times to real pauses, check every line, cut segments.

The Gemini text model listens to one speaker's take (all of its lines, a <long pause> between them) and returns
[{lineId, start, end, repeated, missing}]. Its times are close but not exact, so each boundary is snapped to the
nearest real pause (an RMS valley ≥ 120 ms, within ±0.6 s); a line the model could not place falls back to the
silence split. Checks per line, against the SPEAKER's own pace (median seconds per word over its lines):
  short (< 0.5× expected) · long (> 1.6×) · repeated (model flag, or a long segment that splits at an inner pause
  into two similar halves) · missing (model flag, no time, or < 0.25 s of speech).
"""

from __future__ import annotations

import statistics

import numpy as np

from .audio import SR, silent_runs

SNAP_WINDOW = 0.6
MIN_PAUSE_MS = 120
PAD_START, PAD_END = 0.04, 0.08
SHORT, LONG = 0.5, 1.6
MIN_SPEECH = 0.25


def pauses(x: np.ndarray, sr: int = SR) -> tuple[list[tuple[float, float]], tuple[float, float] | None]:
    runs, span = silent_runs(x, sr, min_gap_ms=MIN_PAUSE_MS)
    return [(a / sr, b / sr) for a, b in runs], ((span[0] / sr, span[1] / sr) if span else None)


def _nearest(t: float, cands: list[float], window: float) -> float | None:
    near = [c for c in cands if abs(c - t) <= window]
    return min(near, key=lambda c: abs(c - t)) if near else None


def snap(x: np.ndarray, lines: list[dict], sr: int = SR, window: float = SNAP_WINDOW) -> list[dict]:
    """lines: [{lineId, start, end, …}] (seconds or None) in order → the same with snapped start/end (seconds) and
    `snapped` (which ends moved to a pause). Lines without times get None."""
    ps, span = pauses(x, sr)
    total = len(x) / sr
    s0, s1 = span if span else (0.0, total)
    ends = [b for _, b in ps] + [s0]  # a line starts where a pause (or the speech) ends
    starts = [a for a, _ in ps] + [s1]  # and ends where the next pause (or the speech) starts
    out = []
    for ln in lines:
        r = dict(ln)
        if ln.get("start") is None or ln.get("end") is None or ln.get("missing"):
            r.update(start=None, end=None, snapped=[])
            out.append(r)
            continue
        a, b = float(ln["start"]), float(ln["end"])
        sa, sb = _nearest(a, ends, window), _nearest(b, starts, window)
        r["snapped"] = [k for k, v in (("start", sa), ("end", sb)) if v is not None]
        a = sa if sa is not None else a
        b = sb if sb is not None else b
        r["start"], r["end"] = max(0.0, a - PAD_START), min(total, b + PAD_END)
        out.append(r)
    # never overlap: a line starts after the previous one ends (split the difference inside a shared pause)
    prev = None
    for r in out:
        if r["start"] is None:
            continue
        if prev is not None and r["start"] < prev["end"]:
            mid = (r["start"] + prev["end"]) / 2
            prev["end"], r["start"] = mid, mid
        prev = r
    return out


def fallback_split(x: np.ndarray, n: int, sr: int = SR) -> list[tuple[float, float]] | None:
    """The reference method (make_voices.py): cut at the n-1 longest pauses inside the speech."""
    ps, span = pauses(x, sr)
    if not span or len(ps) < n - 1:
        return None
    cuts = sorted(sorted(ps, key=lambda p: p[1] - p[0], reverse=True)[: n - 1])
    bounds = [span[0]] + [c for p in cuts for c in p] + [span[1]]
    return [(bounds[2 * i], bounds[2 * i + 1]) for i in range(n)]


def _halves(x: np.ndarray, a: float, b: float, sr: int = SR) -> bool:
    """True when [a, b] holds two similar parts around one clear inner pause (a line read twice)."""
    seg = x[int(a * sr):int(b * sr)]
    ps, span = pauses(seg, sr)
    inner = [p for p in ps if p[1] - p[0] >= 0.25]
    if not inner or not span:
        return False
    p0, p1 = max(inner, key=lambda p: p[1] - p[0])
    left, right = p0 - span[0], span[1] - p1
    return left > 0 and right > 0 and 0.35 <= left / (left + right) <= 0.65


def check(x: np.ndarray, lines: list[dict], sr: int = SR) -> list[dict]:
    """lines: snapped [{lineId, words, start, end, repeated, missing}] → + {durationSec, expectSec, ratio, flags}."""
    spoken = [ln for ln in lines if ln.get("start") is not None and ln["end"] - ln["start"] >= MIN_SPEECH]
    rates = [(ln["end"] - ln["start"]) / max(1, ln.get("words") or 1) for ln in spoken]
    spw = statistics.median(rates) if rates else 0.45
    out = []
    for ln in lines:
        r = dict(ln)
        flags = []
        exp = round(max(0.6, (ln.get("words") or 1) * spw), 2)
        if ln.get("start") is None or ln["end"] - ln["start"] < MIN_SPEECH:
            flags.append("missing")
            dur, ratio = 0.0, 0.0
        else:
            dur = round(ln["end"] - ln["start"], 2)
            ratio = round(dur / exp, 2)
            if ratio < SHORT:
                flags.append("short")
            if ratio > LONG:
                flags.append("long")
            if ln.get("repeated") or (ratio > 1.4 and _halves(x, ln["start"], ln["end"], sr)):
                flags.append("repeated")
        r.update(durationSec=dur, expectSec=exp, ratio=ratio, flags=flags)
        out.append(r)
    return out


def align(x: np.ndarray, lines: list[dict], sr: int = SR) -> tuple[list[dict], dict]:
    """Snap + fallback + checks. Returns (lines with start/end/flags, info)."""
    snapped = snap(x, lines, sr)
    info = {"method": "aligner", "fallback": False}
    if all(ln["start"] is None for ln in snapped):
        cuts = fallback_split(x, len(lines), sr)
        if cuts:
            info.update(method="silence-split", fallback=True)
            snapped = [{**ln, "start": a, "end": b, "snapped": []} for ln, (a, b) in zip(lines, cuts)]
    info["snapped"] = sum(len(ln.get("snapped") or []) for ln in snapped)
    return check(x, snapped, sr), info
