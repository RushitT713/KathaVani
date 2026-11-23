"""Title card, end card and thumbnail (PRD FR-31, FR-33): Gujarati text drawn by libass inside FFmpeg (HarfBuzz
shaping, correct conjuncts), never by Pillow (no RAQM)."""

from __future__ import annotations

import os
from pathlib import Path

from ..ffmpeg import run

PAINT_BGR = "&H00E2EDF3"  # #F3EDE2
INK_BGR = "&H00050A2A"  # dark wall-brown outline


def _ass(size: tuple[int, int], events: list[str]) -> str:
    W, H = size
    return f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Noto Serif Gujarati,{round(176 * H / 1080)},{PAINT_BGR},&H00FFFFFF,{INK_BGR},&H80000000,-1,0,0,0,100,100,0,0,1,{max(2, round(5 * H / 1080))},{max(1, round(3 * H / 1080))},5,0,0,0,1
Style: Small,Noto Serif Gujarati,{round(66 * H / 1080)},{PAINT_BGR},&H00FFFFFF,{INK_BGR},&H80000000,0,0,0,0,100,100,0,0,1,{max(1, round(3 * H / 1080))},0,5,0,0,0,1
Style: Thumb,Noto Serif Gujarati,{round(124 * H / 720)},{PAINT_BGR},&H00FFFFFF,&H50100C0A,&H50100C0A,-1,0,0,0,100,100,0,0,3,{round(18 * H / 720)},0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + "".join(f"Dialogue: 0,0:00:00.00,0:00:10.00,{e}\n" for e in events)


def _esc(s: str) -> str:
    return s.replace("\\", "").replace("{", "(").replace("}", ")")


def filter_path(p: Path, work: Path) -> str:
    """A path for an FFmpeg filter argument run with cwd=work: relative when possible (a drive colon breaks the filter
    syntax), else absolute with the colon escaped."""
    try:
        return os.path.relpath(p, work).replace("\\", "/")
    except ValueError:
        return "'" + Path(p).resolve().as_posix().replace(":", "\\:") + "'"


def draw_text(ffmpeg: str, bg: Path, out: Path, size: tuple[int, int], events: list[str], fonts_dir: Path, *, quality: list[str] | None = None) -> Path:
    """Background image scaled to `size` + ASS events → one still (png/jpg)."""
    work = out.parent
    work.mkdir(parents=True, exist_ok=True)
    ass = work / f"{out.stem}.ass"
    ass.write_text(_ass(size, events), encoding="utf-8")
    W, H = size
    run(ffmpeg, ["-i", str(bg), "-vf", f"scale={W}:{H}:flags=lanczos,ass={ass.name}:fontsdir={filter_path(fonts_dir, work)}", "-frames:v", "1",
                 *(quality or []), out.name], cwd=work)
    ass.unlink(missing_ok=True)
    return out


def title_card(ffmpeg: str, assets: Path, title_gu: str, out: Path, size: tuple[int, int]) -> Path:
    W, H = size
    ev = [f"Title,,0,0,0,,{{\\pos({round(0.44 * W)},{round(0.44 * H)})}}{_esc(title_gu)}",
          f"Small,,0,0,0,,{{\\pos({round(0.44 * W)},{round(0.60 * H)})}}કથાવાણી"]
    return draw_text(ffmpeg, assets / "hero" / "title-bg.png", out, size, ev, assets / "fonts")


def end_card(ffmpeg: str, assets: Path, out: Path, size: tuple[int, int]) -> Path:
    W, H = size
    ev = [f"Title,,0,0,0,,{{\\pos({round(0.44 * W)},{round(0.46 * H)})}}કથાવાણી"]
    return draw_text(ffmpeg, assets / "hero" / "title-bg.png", out, size, ev, assets / "fonts")


def thumbnail(ffmpeg: str, assets: Path, title_gu: str, out: Path) -> Path:
    """1280x720 JPEG: the hero thumbnail + the Gujarati title in a dark box at the top left."""
    ev = [f"Thumb,,0,0,0,,{{\\pos(64,78)}}{_esc(title_gu)}"]
    return draw_text(ffmpeg, assets / "hero" / "thumbnail.png", out, (1280, 720), ev, assets / "fonts", quality=["-q:v", "2"])
