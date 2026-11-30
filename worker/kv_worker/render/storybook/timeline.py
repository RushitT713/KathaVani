"""Storybook timing: line durations → per-scene line times, scene durations, scene offsets with xfade, time refs.

Scene-local line times follow reference movie.timeline: t = lead; per line t += extra[id]; line = (t, t + dur);
t = end + gap. Scene duration = last end + tail. Scene i starts at sum(D[:i]) − i·xfade (assemble.py).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

# "L04", "L04+0.5", "L04.end-0.6", "L11@0.55", "end", "end-2.5"
TIME_REF = re.compile(r"^(?P<id>[A-Za-z][A-Za-z0-9_]*)(?:(?P<end>\.end)|@(?P<frac>\d+(?:\.\d+)?))?(?P<off>[+-]\d+(?:\.\d+)?)?$")


@dataclass(frozen=True)
class SceneTimes:
    lines: dict[str, tuple[float, float]]  # line id → (start, end), scene-local seconds
    duration: float


def scene_times(ids: list[str], durs: dict[str, float], *, lead: float, gap: float, tail: float,
                extra: dict[str, float] | None = None) -> SceneTimes:
    extra = extra or {}
    out, t = {}, lead
    for i in ids:
        t += float(extra.get(i, 0.0))
        out[i] = (t, t + float(durs[i]))
        t = out[i][1] + gap
    end = (t - gap) if ids else lead
    return SceneTimes(lines=out, duration=end + tail)


def scene_offsets(durations: list[float], xfade: float) -> tuple[list[float], float]:
    """Start of each scene in the final video and the total length (each join overlaps by `xfade`)."""
    offs, o = [], 0.0
    for i, d in enumerate(durations):
        offs.append(o)
        o += d - (xfade if i < len(durations) - 1 else 0.0)
    return offs, o


def parse_ref(ref) -> tuple | None:
    """Syntax check only: a number, or (id, kind, value, offset); None if invalid."""
    if isinstance(ref, bool):
        return None
    if isinstance(ref, (int, float)):
        return ("abs", float(ref))
    if not isinstance(ref, str):
        return None
    m = TIME_REF.match(ref.strip())
    if not m:
        return None
    off = float(m.group("off") or 0.0)
    if m.group("end"):
        return (m.group("id"), "end", None, off)
    if m.group("frac") is not None:
        return (m.group("id"), "frac", float(m.group("frac")), off)
    return (m.group("id"), "start", None, off)


def resolve(ref, times: SceneTimes) -> float:
    """A time ref → scene-local seconds. `end` = the scene's duration; a line id = its start (.end, @fraction)."""
    p = parse_ref(ref)
    if p is None:
        raise ValueError(f"bad time ref {ref!r}")
    if p[0] == "abs":
        return p[1]
    lid, kind, val, off = p
    if lid == "end":
        if kind != "start":
            raise ValueError(f"bad time ref {ref!r}")
        return times.duration + off
    if lid not in times.lines:
        raise ValueError(f"time ref {ref!r}: line {lid} is not in this scene")
    a, b = times.lines[lid]
    base = b if kind == "end" else a + (b - a) * val if kind == "frac" else a
    return base + off
