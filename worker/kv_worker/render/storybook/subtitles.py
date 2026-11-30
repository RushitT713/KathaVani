"""Storybook subtitles and titles (look of reference fx.subtitle / scenes.title_text, drawn by libass, not Pillow:
Pillow has no RAQM on Windows, so it cannot shape Gujarati).

Subtitle: Noto Serif Gujarati SemiBold 46 px @1080, cream fill, 5 px dark-brown outline, wrapped at 1500 px,
lines 66 px apart, bottom margin 26 px, shown from a − 0.15 to b + 0.35 with 0.25 s fades. The dark gradient band
behind it is drawn into the frames (band_params + draw_band) so it fades with the text.
Wrapping: each text's libass width is measured once (one FFmpeg run), then split into the fewest balanced lines.
"""

from __future__ import annotations

import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from ..subs import ass_time

FONT = "Noto Serif Gujarati SemiBold"
SIZE, LH, MAXW, BOTTOM, OUTLINE = 46, 66, 1500, 26, 5  # reference (Pillow) units @1080
# libass sizes a font by its line height; Noto Serif Gujarati's tall metrics make libass 81 ≈ Pillow 46 (measured
# against a v3 frame: same glyph size and line width), so every Pillow size is multiplied by this.
LIBASS_SCALE = 81 / 46
PRE, POST, FADE = 0.15, 0.35, 0.25
FILL, EDGE = (250, 240, 226), (45, 12, 6)
TITLE_FILL = (250, 238, 220)
BAND_COLOR = np.array([30, 8, 4], np.float32)
PLAY = (1920, 1080)


def _bgr(c) -> str:
    r, g, b = (int(x) for x in c)
    return f"&H{b:02X}{g:02X}{r:02X}&"


def _esc(t: str) -> str:
    return t.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", " ")


def _head(w: int, h: int) -> str:
    return ("[Script Info]\nScriptType: v4.00+\nWrapStyle: 2\nScaledBorderAndShadow: yes\n"
            f"PlayResX: {w}\nPlayResY: {h}\n\n[V4+ Styles]\n"
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, "
            "StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
            f"Style: Sub,{FONT},{round(SIZE * LIBASS_SCALE)},{_bgr(FILL)},&H000000FF&,{_bgr(EDGE)},&H00000000&,0,0,0,0,100,100,0,0,1,{OUTLINE},0,8,0,0,0,1\n\n"
            "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n")


def measure(ffmpeg: str, fonts_dir: Path, texts: list[str], work: Path) -> list[int]:
    """libass ink width (px @1080, subtitle style) of each text."""
    from ..cards import filter_path

    if not texts:
        return []
    row = 90
    cw, ch = 8000, row * (len(texts) + 1)
    body = "".join(f"Dialogue: 0,0:00:00.00,0:00:01.00,Sub,,0,0,0,,{{\\an4\\bord0\\pos(20,{row * (i + 1)})}}{_esc(t)}\n" for i, t in enumerate(texts))
    work.mkdir(parents=True, exist_ok=True)
    (work / "measure.ass").write_text(_head(cw, ch) + body, encoding="utf-8")
    subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=black:s={cw}x{ch}:d=1", "-frames:v", "1",
                    "-vf", f"ass=measure.ass:fontsdir={filter_path(fonts_dir, work)}", "measure.png"], cwd=work, check=True)
    a = np.asarray(Image.open(work / "measure.png").convert("L")) > 40
    out = []
    for i, t in enumerate(texts):
        y = row * (i + 1)
        xs = np.nonzero(a[y - row // 2:y + row // 2].any(axis=0))[0]
        out.append(int(xs.max() - xs.min() + 1) if xs.size else int(len(t) * SIZE * 0.45))
    return out


def wrap(text: str, width: int, maxw: int = MAXW) -> list[str]:
    """Fewest lines ≤ maxw (by the measured width, shared out per character), balanced, broken at spaces."""
    words = text.split()
    n = max(1, math.ceil(width / maxw))
    if n == 1 or len(words) < 2:
        return [text]
    per = width / max(1, len(text))
    while True:
        target = len(text) / n
        lines, cur = [], ""
        for w in words:
            c = (cur + " " + w).strip()
            if cur and len(c) > target * 1.08 and len(lines) < n - 1:
                lines.append(cur)
                cur = w
            else:
                cur = c
        lines.append(cur)
        if max(len(x) for x in lines) * per <= maxw * 1.02 or n >= len(words):
            return lines
        n += 1


def events(items: list[dict]) -> list[dict]:
    """items: [{start, end (global s), lines: [str]}] → subtitle events with their visible window."""
    return [{"start": max(0.0, it["start"] - PRE), "end": it["end"] + POST, "lines": it["lines"]} for it in items]


def band_height(n_lines: int) -> int:
    """Rows (@1080) from the top of the gradient to the bottom of the frame."""
    return LH * n_lines + 30 + BOTTOM + 10


def band_alpha(t: float, start: float, end: float) -> float:
    """Reference: min(1, (t − a + 0.15)/0.25, (b + 0.35 − t)/0.25) on [a − 0.15, b + 0.35]; here start/end = that window."""
    if t < start or t > end:
        return 0.0
    return max(0.0, min(1.0, (t - start) / FADE, (end - t) / FADE))


def draw_band(frame: np.ndarray, n_lines: int, alpha: float) -> None:
    if alpha <= 0:
        return
    H = frame.shape[0]
    h = int(round(band_height(n_lines) * H / PLAY[1]))
    g = (np.linspace(0, 1, h, dtype=np.float32) * 0.55 * alpha)[:, None, None]
    band = frame[H - h:]
    band += (BAND_COLOR - band) * g


def title_box(t: dict, sub_width: int) -> tuple[float, float, float, float]:
    """Ink box (x0, y0, x1, y1 @1920×1080) of a title, from its measured width in the subtitle style."""
    sz = int(t["size"])
    fs = sz * LIBASS_SCALE
    bord = max(3, sz // 14)
    w = sub_width * fs / (SIZE * LIBASS_SCALE) + 2 * bord
    top = t["y"] + sz * 0.3
    return PLAY[0] / 2 - w / 2, top, PLAY[0] / 2 + w / 2, top + fs * 1.05 + bord


def ass_doc(subs: list[dict], titles: list[dict]) -> str:
    """subs: events(); titles: [{text, size, y (top @1080), start, end, fadeIn, fadeOut}] (global seconds)."""
    W, H = PLAY
    out = [_head(W, H)]
    f = int(FADE * 1000)
    for e in subs:
        n = len(e["lines"])
        h = LH * n + 30
        y0 = H - h - BOTTOM
        for i, ln in enumerate(e["lines"]):
            y = y0 + 12 + i * LH
            out.append(f"Dialogue: 1,{ass_time(e['start'])},{ass_time(e['end'])},Sub,,0,0,0,,{{\\an8\\pos({W // 2},{y})\\fad({f},{f})}}{_esc(ln)}\n")
    for t in titles:
        sz = int(t["size"])
        bord = max(3, sz // 14)
        fs = round(sz * LIBASS_SCALE)
        y = int(t["y"] + sz * 0.3)
        fi, fo = int(t.get("fadeIn", 1.0) * 1000), int(t.get("fadeOut", 0.7) * 1000)
        out.append(f"Dialogue: 2,{ass_time(t['start'])},{ass_time(t['end'])},Sub,,0,0,0,,"
                   f"{{\\an8\\pos({W // 2},{y})\\fs{fs}\\bord{bord}\\1c{_bgr(TITLE_FILL)}\\3c{_bgr((50, 12, 6))}\\fad({fi},{fo})}}{_esc(t['text'])}\n")
    return "".join(out)
