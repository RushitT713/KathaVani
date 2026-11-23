"""Subtitles (PRD FR-29): ASS burn-in (Noto Sans Gujarati, bottom-centre inside the border, ≈62 % opaque dark box,
2 lines max) and the matching .srt. Timing = the line audio. A line too long for 2 lines is split at sentence
punctuation (else a space) near the character-share point, snapped to the quietest audio frame nearby (S1e).
Gujarati is never drawn with Pillow: libass shapes it (HarfBuzz) inside FFmpeg.
"""

from __future__ import annotations

import re

from .motion import FPS

MAX_CHARS = 32  # per subtitle line at 1080p (Noto Sans Gujarati 56 px inside the border)
MAX_LINES = 2
HOLD_SEC = 0.15  # a subtitle stays a touch after its audio (never past the next line's start)
BREAKS = re.compile(r"[।!?.,;:]\s")


def ass_time(t: float) -> str:
    t = max(0.0, t)
    cs = int(round(t * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def srt_time(t: float) -> str:
    ms = int(round(max(0.0, t) * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def wrap(text: str, width: int = MAX_CHARS) -> list[str]:
    """Balanced wrap into as few lines as fit `width` (breaks only at spaces)."""
    words = text.split()
    if len(text) <= width or len(words) < 2:
        return [text]
    best, cost = [text], None
    for i in range(1, len(words)):  # two balanced lines
        a, b = " ".join(words[:i]), " ".join(words[i:])
        c = max(len(a), len(b))
        if cost is None or c < cost:
            best, cost = [a, b], c
    return best


def split_text(text: str, width: int = MAX_CHARS * MAX_LINES) -> list[str]:
    """Split a long line into pieces of ≤ `width` chars, preferring sentence punctuation, else the middle space."""
    text = " ".join(text.split())
    if len(text) <= width:
        return [text]
    mid = len(text) / 2
    cands = [m.end() for m in BREAKS.finditer(text)]
    good = [c for c in cands if 0.25 * len(text) < c < 0.75 * len(text)]
    if good:
        cut = min(good, key=lambda c: abs(c - mid))
    else:
        spaces = [i for i, ch in enumerate(text) if ch == " "]
        cut = min(spaces, key=lambda i: abs(i - mid)) if spaces else int(mid)
    return split_text(text[:cut].strip(), width) + split_text(text[cut:].strip(), width)


def events(lines) -> list[tuple[float, float, str]]:
    """Timeline lines → [(start, end, text)] subtitle events (global seconds)."""
    out = []
    lines = sorted(lines, key=lambda ln: ln.start)
    for i, ln in enumerate(lines):
        if not ln.text or ln.dur <= 0:
            continue
        nxt = lines[i + 1].start if i + 1 < len(lines) else ln.start + ln.dur + 1
        end = min(ln.start + ln.dur + HOLD_SEC, nxt - 0.02)
        parts = split_text(ln.text)
        if len(parts) == 1:
            out.append((ln.start, end, parts[0]))
            continue
        total = sum(len(p) for p in parts)
        t, acc = ln.start, 0
        for j, p in enumerate(parts):
            acc += len(p)
            if j == len(parts) - 1:
                out.append((t, end, p))
                break
            guess = ln.dur * acc / total
            cut = guess
            if ln.rms:  # snap to the quietest frame within ±0.4 s
                lo, hi = max(0, int((guess - 0.4) * FPS)), min(len(ln.rms), int((guess + 0.4) * FPS) + 1)
                if hi > lo:
                    k = min(range(lo, hi), key=lambda f: ln.rms[f])
                    cut = k / FPS
            out.append((t, ln.start + cut, p))
            t = ln.start + cut
    return out


def ass_doc(evts, size: tuple[int, int]) -> str:
    W, H = size
    k = H / 1080
    fs, mv, ml, ob = round(56 * k), round(96 * k), round(150 * k), max(4, round(12 * k))
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Noto Sans Gujarati,{fs},&H00E2EDF3,&H00FFFFFF,&H61100C0A,&H61100C0A,-1,0,0,0,100,100,0,0,3,{ob},0,2,{ml},{ml},{mv},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    body = "".join(f"Dialogue: 0,{ass_time(a)},{ass_time(b)},Sub,,0,0,0,,{_esc_lines(t)}\n" for a, b, t in evts)
    return head + body


def _esc(s: str) -> str:
    return s.replace("\\", "").replace("{", "(").replace("}", ")")


def _esc_lines(t: str) -> str:
    return "\\N".join(_esc(x) for x in wrap(t))


def srt_doc(evts) -> str:
    return "".join(f"{i}\n{srt_time(a)} --> {srt_time(b)}\n{chr(10).join(wrap(t))}\n\n" for i, (a, b, t) in enumerate(evts, 1))
