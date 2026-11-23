"""Subtitles (PRD FR-29): ASS burn-in and the matching .srt. Timing = the line audio.

Placement (M5 fix): ONE line of Noto Sans Gujarati at 78 px (1.4x the M4 56 px) centred on the bottom border strip,
on a dark box exactly the strip's height, so a subtitle never covers the picture (characters stand above the strip).
At 78 px the Gujarati ink (matras + lower vowel signs) is 62 px tall, inside the 64 px strip; libass's own opaque box
follows the font's line height (80 px), so the box is an ASS drawing sized to each event's measured libass width.
A line too long for one line is split at sentence punctuation (else a space) near the character-share point, snapped
to the quietest audio frame nearby (S1e). Gujarati is never drawn with Pillow: libass shapes it (HarfBuzz) in FFmpeg.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from .motion import FPS

FONT = "Noto Sans Gujarati"
FONT_PX = 78  # at 1080p (1.4 x 56)
MAX_CHARS = 60  # per subtitle event (one line; ≈ 22-26 px per character at 78 px → ≤ 1560 px)
MAX_W = 0.86  # a line wider than this share of the frame is squeezed horizontally (\fscx)
PAD_X = 28  # box padding left/right at 1080p
BOX_ALPHA = "&H33&"  # ≈ 80 % opaque: the strip's white triangles must not show through the letters
MAX_LINES = 1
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


def split_text(text: str, width: int = MAX_CHARS) -> list[str]:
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


def _head(W: int, H: int, fs: int) -> str:
    return f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,{FONT},{fs},&H00E2EDF3,&H00FFFFFF,&H00100C0A,&H00100C0A,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1
Style: Box,{FONT},{fs},&H00100C0A,&H00100C0A,&H00100C0A,&H00100C0A,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def measure_widths(ffmpeg: str, fonts_dir: Path, texts: list[str], size: tuple[int, int], work: Path) -> list[int]:
    """Ink width (px) of each text as libass draws it at the subtitle size: one stacked frame, one FFmpeg run."""
    from .cards import filter_path

    if not texts:
        return []
    W, H = size
    fs = round(FONT_PX * H / 1080)
    row = int(fs * 1.6)
    cw, ch = W * 2, row * len(texts) + row
    body = "".join(f"Dialogue: 0,0:00:00.00,0:00:01.00,Sub,,0,0,0,,{{\\pos({cw // 2},{row * (i + 1)})}}{_esc(t)}\n" for i, t in enumerate(texts))
    work.mkdir(parents=True, exist_ok=True)
    (work / "measure.ass").write_text(_head(cw, ch, fs) + body, encoding="utf-8")
    png = work / "measure.png"
    subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=black:s={cw}x{ch}:d=1", "-frames:v", "1",
                    "-vf", f"ass=measure.ass:fontsdir={filter_path(fonts_dir, work)}", png.name], cwd=work, check=True)
    a = np.asarray(Image.open(png).convert("L")) > 40
    out = []
    for i in range(len(texts)):
        y = row * (i + 1)
        xs = np.nonzero(a[max(0, y - row // 2): y + row // 2].any(axis=0))[0]
        out.append(int(xs.max() - xs.min() + 1) if xs.size else int(len(texts[i]) * fs * 0.33))
    return out


def ass_doc(evts, size: tuple[int, int], strip: tuple[int, int] | None = None, widths: list[int] | None = None) -> str:
    """strip = the bottom border strip rows (y0, y1) at this size; widths = measure_widths of the event texts."""
    W, H = size
    k = H / 1080
    fs = round(FONT_PX * k)
    y0, y1 = strip or (round(1016 * k), H)
    cy = (y0 + y1) / 2
    pad = round(PAD_X * k)
    body = []
    for i, (a, b, t) in enumerate(evts):
        w = widths[i] if widths and i < len(widths) else round(len(t) * fs * 0.3)
        sx = min(100.0, 100.0 * MAX_W * W / max(1, w))  # squeeze an over-long line instead of a second line
        bw = round(w * sx / 100) + 2 * pad
        bx = round((W - bw) / 2)
        box = f"{{\\an7\\pos({bx},{y0})\\p1\\1a{BOX_ALPHA}\\bord0\\shad0}}m 0 0 l {bw} 0 {bw} {y1 - y0} 0 {y1 - y0}{{\\p0}}"
        sq = f"\\fscx{sx:.1f}" if sx < 99.95 else ""
        body.append(f"Dialogue: 0,{ass_time(a)},{ass_time(b)},Box,,0,0,0,,{box}\n")
        body.append(f"Dialogue: 1,{ass_time(a)},{ass_time(b)},Sub,,0,0,0,,{{\\an5\\pos({W // 2},{cy:.1f}){sq}}}{_esc(t)}\n")
    return _head(W, H, fs) + "".join(body)


def _esc(s: str) -> str:
    return s.replace("\\", "").replace("{", "(").replace("}", ")")


def srt_doc(evts) -> str:
    return "".join(f"{i}\n{srt_time(a)} --> {srt_time(b)}\n{chr(10).join(wrap(t))}\n\n" for i, (a, b, t) in enumerate(evts, 1))
