"""S3 spike — Gujarati subtitle burn-in (FFmpeg + libass), Pillow RAQM text, and rembg cut-out.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s3_gujarati.py
Outputs → storage/spikes/s3/
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps, features

ROOT = Path(__file__).resolve().parents[2]
S1 = ROOT / "storage" / "spikes" / "s1"
OUT = ROOT / "storage" / "spikes" / "s3"
FONTS = ROOT / "assets" / "fonts"
LINE = "ક્ષમા, જ્ઞાન, શ્રદ્ધા, બુદ્ધિ, કાર્ય — શિયાળભાઈ!"
W, H = 1920, 1080
PAPER = (244, 232, 205)


def background() -> tuple[Path, str]:
    for name in ("plate-river-4b.png", "plate-river-9b.png", "style-plate.png"):
        src = S1 / name
        if src.exists():
            img = ImageOps.fit(Image.open(src).convert("RGB"), (W, H), Image.LANCZOS)
            break
    else:
        img, name = Image.new("RGB", (W, H), PAPER), "paper (no S1 plate yet)"
    path = OUT / "bg.png"
    img.save(path)
    return path, name


ASS = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Noto Sans Gujarati,64,&H00FFFFFF,&H00FFFFFF,&H60101010,&H60101010,-1,0,0,0,100,100,0,0,3,14,0,2,160,160,110,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:03.00,Sub,,0,0,0,,{line}
"""


def burn_subtitles(bg: Path) -> dict:
    (OUT / "test.ass").write_text(ASS.replace("{line}", LINE), encoding="utf-8")
    fontsdir = os.path.relpath(FONTS, OUT).replace("\\", "/")
    vf = f"ass=test.ass:fontsdir={fontsdir}"
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "verbose", "-loop", "1", "-i", bg.name, "-t", "3", "-r", "24",
           "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "subtitle-test.mp4"]
    t0 = time.time()
    run = subprocess.run(cmd, cwd=OUT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    (OUT / "ffmpeg.log").write_text(run.stderr, encoding="utf-8")
    if run.returncode != 0:
        return {"ok": False, "error": run.stderr[-1500:]}
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", "1", "-i", "subtitle-test.mp4", "-frames:v", "1", "subtitle-test.png"],
                   cwd=OUT, check=True)
    fontselect = sorted(set(re.findall(r"fontselect: \(([^)]*)\) -> ([^\r\n]+)", run.stderr)))
    return {"ok": True, "seconds": round(time.time() - t0, 2), "fontselect": [f"{a} -> {b}" for a, b in fontselect],
            "glyphMissing": "Glyph" in run.stderr and "not found" in run.stderr}


def pillow_text(bg: Path) -> dict:
    raqm = features.check("raqm")
    img = Image.open(bg).convert("RGB").resize((1280, 720))
    d = ImageDraw.Draw(img)
    kwargs = {"layout_engine": ImageFont.Layout.RAQM} if raqm else {}
    title = ImageFont.truetype(str(FONTS / "NotoSerifGujarati-Bold.ttf"), 64, **kwargs)
    body = ImageFont.truetype(str(FONTS / "NotoSansGujarati-Regular.ttf"), 44, **kwargs)
    d.text((640, 260), "શિયાળ અને મગર", font=title, fill=(250, 240, 220), anchor="mm", stroke_width=4, stroke_fill=(40, 20, 10))
    d.text((640, 420), LINE, font=body, fill=(250, 240, 220), anchor="mm", stroke_width=3, stroke_fill=(40, 20, 10))
    img.save(OUT / "pillow-text.png")
    return {"raqm": raqm, "pillow": Image.__version__}


def checkerboard(size, cell=24):
    board = Image.new("RGB", size, (255, 255, 255))
    d = ImageDraw.Draw(board)
    for y in range(0, size[1], cell):
        for x in range(0, size[0], cell):
            if (x // cell + y // cell) % 2:
                d.rectangle([x, y, x + cell - 1, y + cell - 1], fill=(200, 200, 200))
    return board


def cutout() -> dict:
    candidates = sorted(S1.glob("pose-4b-from4b-talk.png")) + sorted(S1.glob("pose-*.png")) + sorted(S1.glob("sheet-*.png"))
    if not candidates:
        return {"ok": False, "error": "no S1 pose/sheet found — run S1 first"}
    from rembg import new_session, remove  # imported lazily: first run downloads the model (~170 MB)

    src = candidates[0]
    img = Image.open(src).convert("RGB")
    session = new_session("isnet-general-use")
    results, timings = {}, {}
    for name, kwargs in {"plain": {}, "matting": {"alpha_matting": True, "alpha_matting_foreground_threshold": 240,
                                                  "alpha_matting_background_threshold": 15, "alpha_matting_erode_size": 6}}.items():
        t0 = time.time()
        rgba = remove(img, session=session, **kwargs)
        timings[name] = round(time.time() - t0, 2)
        rgba.save(OUT / f"cutout-{name}.png")
        results[name] = rgba
    preview = Image.new("RGB", (img.width * 3, img.height), (255, 255, 255))
    preview.paste(img, (0, 0))
    for i, name in enumerate(("plain", "matting"), start=1):
        board = checkerboard(img.size)
        board.paste(results[name], (0, 0), results[name])
        preview.paste(board, (img.width * i, 0))
    preview.thumbnail((2400, 2400))
    preview.save(OUT / "cutout-preview.png")
    return {"ok": True, "source": src.name, "model": "isnet-general-use", "seconds": timings}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    bg, bg_name = background()
    report = {"line": LINE, "background": bg_name}
    report["ass"] = burn_subtitles(bg)
    report["pillowText"] = pillow_text(bg)
    try:
        report["rembg"] = cutout()
    except Exception as exc:  # report and keep the other results
        report["rembg"] = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    print()


if __name__ == "__main__":
    main()
