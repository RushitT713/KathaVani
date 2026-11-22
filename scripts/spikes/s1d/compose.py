"""S1d compose — Tholu screen, cut-outs, one test frame per style, contact sheets.

Run (after generate.mjs): worker\\.venv\\Scripts\\python scripts/spikes/s1d/compose.py
Outputs: storage/spikes/s1d/<style>/{cutouts/*.png, background.png, frame-raw.png, test-frame.png, contact-sheet.png},
         storage/spikes/s1d/frames-side-by-side.png, storage/spikes/s1d/report.json
Labels are English only (Pillow has no RAQM); the Gujarati line is burned with libass/FFmpeg.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
from kv_worker.media.frame_detect import detect_frame  # noqa: E402

HERE = Path(__file__).resolve().parent
OUT = ROOT / "storage" / "spikes" / "s1d"
FONTS = ROOT / "assets" / "fonts"
W, H = 1920, 1080
LINE = "મગરભાઈ, તમે તો મારા સાચા મિત્ર છો!"
CELL, PAD = 260, 10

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
Dialogue: 0,0:00:00.00,0:00:05.00,Sub,,0,0,0,,{line}
"""


def font(size: int, bold: bool = False):
    for name in (["arialbd.ttf", "segoeuib.ttf"] if bold else ["arial.ttf", "segoeui.ttf"]):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


# ---------- backgrounds
def tholu_screen(seed: int = 7) -> Image.Image:
    """Backlit cloth screen: warm-white centre → amber edges, soft vignette, subtle weave."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    r = np.sqrt(((x - W / 2) / (W * 0.62)) ** 2 + ((y - H * 0.45) / (H * 0.62)) ** 2)
    t = np.clip(r, 0, 1) ** 1.6
    centre, edge = np.array([255, 246, 228], np.float32), np.array([217, 150, 63], np.float32)
    img = centre * (1 - t[..., None]) + edge * t[..., None]
    vignette = 1 - 0.28 * np.clip(r - 0.55, 0, 1) ** 1.5
    weave = 1 + 0.012 * (np.sin(x * 2.1) + np.sin(y * 2.3)) + 0.010 * rng.standard_normal((H, W))
    img = img * (vignette * weave)[..., None]
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))


def warli_background(plate: Path) -> tuple[Image.Image, dict]:
    img = Image.open(plate).convert("RGB")
    fr = detect_frame(img).to_dict()
    i = fr["insets"]
    if fr["hasFrame"]:
        img = img.crop((i["left"], i["top"], img.width - i["right"], img.height - i["bottom"]))
    return ImageOps.fit(img, (W, H), Image.LANCZOS), fr


# ---------- cut-outs
_rembg = None


def cut_rembg(img: Image.Image) -> Image.Image:
    global _rembg
    from rembg import new_session, remove

    if _rembg is None:
        _rembg = new_session("isnet-general-use")
    return remove(img, session=_rembg)


def cut_colourkey(img: Image.Image, fallback: str) -> tuple[Image.Image, list[int]]:
    """Key out the terracotta wall: key = median border colour; alpha from RGB distance, wall-darker pixels stay wall."""
    a = np.asarray(img.convert("RGB"), np.float32)
    border = np.concatenate([a[:16].reshape(-1, 3), a[-16:].reshape(-1, 3), a[:, :16].reshape(-1, 3), a[:, -16:].reshape(-1, 3)])
    key = np.median(border, axis=0) if len(border) else np.array([int(fallback[i:i + 2], 16) for i in (1, 3, 5)], np.float32)
    dist = np.linalg.norm(a - key, axis=-1)
    lum, key_lum = a @ [0.299, 0.587, 0.114], float(key @ [0.299, 0.587, 0.114])
    alpha = np.clip((dist - 45) / (120 - 45), 0, 1)
    alpha[lum < key_lum + 15] = 0
    mask = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    rgba = img.convert("RGB").copy()
    rgba.putalpha(mask)
    return rgba, [int(v) for v in key]


def trim(rgba: Image.Image) -> Image.Image:
    box = rgba.getchannel("A").point(lambda v: 255 if v > 24 else 0).getbbox()
    return rgba.crop(box) if box else rgba


# ---------- composition
def place(canvas: Image.Image, cut: Image.Image, cx: float, base: int, max_h: int, max_w: int, flip: bool) -> None:
    c = ImageOps.mirror(cut) if flip else cut
    s = min(max_h / c.height, max_w / c.width)
    c = c.resize((max(1, int(c.width * s)), max(1, int(c.height * s))), Image.LANCZOS)
    canvas.alpha_composite(c, (int(cx * W - c.width / 2), base - c.height))


def burn(style_dir: Path) -> dict:
    (style_dir / "line.ass").write_text(ASS.replace("{line}", LINE), encoding="utf-8")
    fontsdir = os.path.relpath(FONTS, style_dir).replace("\\", "/")
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", "frame-raw.png",
           "-vf", f"ass=line.ass:fontsdir={fontsdir}", "-frames:v", "1", "test-frame.png"]
    run = subprocess.run(cmd, cwd=style_dir, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return {"ok": run.returncode == 0, "stderr": run.stderr[-800:]}


# ---------- contact sheets
def checker(size, cell=16) -> Image.Image:
    board = Image.new("RGB", size, (255, 255, 255))
    d = ImageDraw.Draw(board)
    for y in range(0, size[1], cell):
        for x in range(0, size[0], cell):
            if (x // cell + y // cell) % 2:
                d.rectangle([x, y, x + cell - 1, y + cell - 1], fill=(205, 205, 205))
    return board


def thumb(img: Image.Image, cut: bool = False) -> Image.Image:
    img = img.copy()
    img.thumbnail((CELL, CELL))
    canvas = checker((CELL, CELL)) if cut else Image.new("RGB", (CELL, CELL), (236, 228, 210))
    pos = ((CELL - img.width) // 2, (CELL - img.height) // 2)
    if img.mode == "RGBA":
        canvas.paste(img, pos, img)
    else:
        canvas.paste(img, pos)
    return canvas


def contact_sheet(key: str, label: str, items: list[dict], cuts: dict[str, Image.Image], chosen: str | None, totals: dict, frame: Path) -> Path:
    cols, tile_w, label_h = 3, 2 * CELL + PAD, 44
    rows = (len(items) + cols - 1) // cols
    frame_h = int(H * (cols * (tile_w + PAD) - PAD) / W)
    sheet = Image.new("RGB", (PAD + cols * (tile_w + PAD) + PAD, 80 + rows * (CELL + label_h + PAD) + frame_h + 50), (250, 245, 234))
    d = ImageDraw.Draw(sheet)
    d.text((PAD, 12), f"S1d · {label} · {totals['images']} images · {totals['neurons']:.0f} neurons · {totals['ms'] / 1000:.0f} s total (Klein 4B)",
           fill=(40, 30, 20), font=font(22, True))
    d.text((PAD, 46), "left: generated · right: cut-out on checkerboard · (chosen) = jackal sheet used as the pose reference", fill=(110, 80, 50), font=font(15))
    y0 = 80
    for n, it in enumerate(items):
        x, y = PAD + (n % cols) * (tile_w + PAD), y0 + (n // cols) * (CELL + label_h + PAD)
        src = Image.open(OUT / it["file"]).convert("RGB")
        sheet.paste(thumb(src), (x, y))
        if it["id"] in cuts:
            sheet.paste(thumb(cuts[it["id"]], cut=True), (x + CELL + PAD, y))
        star = " (chosen)" if it["id"] == chosen else ""
        d.text((x, y + CELL + 3), f"{it['id']}{star}", fill=(40, 30, 20), font=font(15, True))
        d.text((x, y + CELL + 22), f"seed {it['seed']} · {it['width']}×{it['height']} · {it['neurons']:.1f} n · {it['ms'] / 1000:.1f} s",
               fill=(70, 55, 40), font=font(14))
    fy = y0 + rows * (CELL + label_h + PAD)
    d.text((PAD, fy + 6), "Test frame (1920×1080, jackal-talk + crocodile, Gujarati subtitle via ASS)", fill=(150, 60, 30), font=font(17, True))
    f = Image.open(frame).convert("RGB").resize((sheet.width - 2 * PAD, frame_h), Image.LANCZOS)
    sheet.paste(f, (PAD, fy + 36))
    out = OUT / key / "contact-sheet.png"
    sheet.save(out)
    return out


def side_by_side(frames: dict[str, Path], labels: dict[str, str]) -> Path:
    w, h = W // 2, H // 2
    out = Image.new("RGB", (w * 2 + 3 * PAD, h + 60), (250, 245, 234))
    d = ImageDraw.Draw(out)
    for n, (k, p) in enumerate(frames.items()):
        x = PAD + n * (w + PAD)
        d.text((x, 16), labels[k], fill=(40, 30, 20), font=font(22, True))
        out.paste(Image.open(p).convert("RGB").resize((w, h), Image.LANCZOS), (x, 50))
    path = OUT / "frames-side-by-side.png"
    out.save(path)
    return path


def main() -> None:
    cfg = json.loads((HERE / "input.json").read_text(encoding="utf-8"))
    manifest = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    items = [i for i in manifest["items"] if not i.get("error")]
    report: dict = {"line": LINE, "styles": {}}
    frames, labels = {}, {}

    for key, style in cfg["styles"].items():
        sdir = OUT / key
        (sdir / "cutouts").mkdir(parents=True, exist_ok=True)
        mine = [i for i in items if i["style"] == key]
        order = {"sheet": 0, "pose": 1, "character": 2, "prop": 3, "plate": 4}
        mine.sort(key=lambda i: (order[i["group"]], i["id"]))
        rep: dict = {"cutout": style["cutout"], "cutoutSeconds": {}}

        cuts = {}
        for it in mine:
            if it["group"] == "plate":
                continue
            src = Image.open(OUT / it["file"]).convert("RGB")
            t0 = time.time()
            if style["cutout"] == "rembg":
                rgba = cut_rembg(src)
            else:
                rgba, rep["keyColour"] = cut_colourkey(src, style.get("keyColour", "#8B4A2B"))
            rep["cutoutSeconds"][it["id"]] = round(time.time() - t0, 2)
            rgba = trim(rgba)
            rgba.save(sdir / "cutouts" / it["file"])
            cuts[it["id"]] = rgba

        if key == "tholu":
            bg = tholu_screen()
            rep["background"] = "procedural screen"
        else:
            bg, rep["plateFrame"] = warli_background(OUT / f"{key}-plate.png")
            rep["background"] = f"{key}-plate.png"
        bg.save(sdir / "background.png")

        canvas = bg.convert("RGBA")
        base = int(H * 0.86)
        place(canvas, cuts[f"{key}-jackal-talk"], 0.30, base, int(H * 0.60), int(W * 0.32), flip=False)
        place(canvas, cuts[f"{key}-crocodile"], 0.70, base, int(H * 0.45), int(W * 0.42), flip=True)
        canvas.convert("RGB").save(sdir / "frame-raw.png")
        rep["burn"] = burn(sdir)

        style_items = manifest["totals"]["byStyle"][key]
        rep["generation"] = style_items
        rep["contactSheet"] = str(contact_sheet(key, style["label"], mine, cuts, cfg["chosen"].get(key), style_items, sdir / "test-frame.png").relative_to(ROOT))
        frames[key], labels[key] = sdir / "test-frame.png", f"{style['label']} · {style_items['neurons']:.0f} n"
        report["styles"][key] = rep

    report["sideBySide"] = str(side_by_side(frames, labels).relative_to(ROOT))
    report["totals"] = manifest["totals"]
    (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    json.dump(report, sys.stdout, ensure_ascii=True, indent=2)  # Windows console is cp1252
    print()


if __name__ == "__main__":
    main()
