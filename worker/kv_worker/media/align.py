"""Voices v2 alignment (Phase 3): snap the aligner's per-line times to real pauses, check every line, cut segments.

The Gemini text model listens to one speaker's take (all of its lines, a <long pause> between them) and returns
[{lineId, start, end, repeated, missing}]. Its times are close but not exact, so each boundary is snapped to the
nearest real pause (an RMS valley ≥ 120 ms, within ±0.6 s); a line the model could not place falls back to the
silence split. Checks per line, against the SPEAKER's own pace (median seconds per word over its lines):
  short (< 0.5× expected) · long (> 1.6×) · repeated (model flag, or a long segment that splits at an inner pause
  into two similar halves) · missing (model flag, no time, or < 0.25 s of speech) — these get one TTS retry;
  boundary (the cut moved > 0.4 s from the aligner's time: listen to both lines) — review only.
"""

from __future__ import annotations

import statistics

import numpy as np

from .audio import SR, silent_runs

SNAP_WINDOW = 0.6
MIN_PAUSE_MS = 120
PAD_START, PAD_END = 0.04, 0.08
SHORT, LONG = 0.5, 1.6
BOUNDARY_REVIEW = 0.4  # a cut moved this far from the aligner's time → "boundary" (listen; not a TTS retry)
RETRY_FLAGS = ("short", "long", "repeated", "missing")
MIN_SPEECH = 0.25


def pauses(x: np.ndarray, sr: int = SR) -> tuple[list[tuple[float, float]], tuple[float, float] | None]:
    runs, span = silent_runs(x, sr, min_gap_ms=MIN_PAUSE_MS)
    return [(a / sr, b / sr) for a, b in runs], ((span[0] / sr, span[1] / sr) if span else None)


def _nearest(t: float, cands: list[float], window: float) -> float | None:
    near = [c for c in cands if abs(c - t) <= window]
    return min(near, key=lambda c: abs(c - t)) if near else None


def snap(x: np.ndarray, lines: list[dict], sr: int = SR, window: float = SNAP_WINDOW) -> list[dict]:
    """lines: [{lineId, start, end, …}] (seconds or None) in order → the same with snapped start/end (seconds),
    `snapped` (which ends moved to a pause) and `boundaryShift` (how far the cut moved from the model's time).

    Lines are separated by explicit <long pause> tags, so the boundary between two consecutive placed lines is ONE
    inter-line pause: the longest pause overlapping [end_i − window, start_i+1 + window]. Line i ends where it starts,
    line i+1 starts where it ends, so no sound between two lines is ever dropped (seen 2026-11-30: a nearest-pause snap
    dropped a whole word). The first line starts at the speech start, the last ends at the speech end (when the model's
    time is within the window). Lines without times get None."""
    ps, span = pauses(x, sr)
    total = len(x) / sr
    s0, s1 = span if span else (0.0, total)
    out = [dict(ln, snapped=[], boundaryShift=0.0) for ln in lines]
    placed = [r for r in out if r.get("start") is not None and r.get("end") is not None and not r.get("missing")]
    for r in out:
        if r not in placed:
            r.update(start=None, end=None)
    for r in placed:
        r["start"], r["end"] = float(r["start"]), float(r["end"])
    if placed:
        if abs(placed[0]["start"] - s0) <= window or placed[0]["start"] < s0:
            placed[0]["start"] = s0
            placed[0]["snapped"].append("start")
        if abs(placed[-1]["end"] - s1) <= window or placed[-1]["end"] > s1:
            placed[-1]["end"] = s1
            placed[-1]["snapped"].append("end")
    for a, b in zip(placed, placed[1:]):
        lo, hi = a["end"] - window, b["start"] + window
        cands = [p for p in ps if p[1] > lo and p[0] < hi]
        if not cands:
            continue
        p0, p1 = max(cands, key=lambda p: p[1] - p[0])
        shift = max(abs(p0 - a["end"]), abs(p1 - b["start"]))
        a["end"], b["start"] = p0, p1
        a["snapped"].append("end")
        b["snapped"].append("start")
        a["boundaryShift"] = max(a["boundaryShift"], round(shift, 2))
        b["boundaryShift"] = max(b["boundaryShift"], round(shift, 2))
    for r in placed:
        r["start"], r["end"] = max(0.0, r["start"] - PAD_START), min(total, r["end"] + PAD_END)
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
            if (ln.get("boundaryShift") or 0) > BOUNDARY_REVIEW:
                flags.append("boundary")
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
