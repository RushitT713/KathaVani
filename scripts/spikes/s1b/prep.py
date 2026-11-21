"""S1b prep — style swatch, crop-box overlay and jackal identity ref. No API calls.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1b/prep.py
Outputs: assets/style/style-swatch.png, assets/style/jackal-identity.png,
         storage/spikes/s1b/swatch-crops.png, storage/spikes/s1b/identity-crop.png
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
REFS = ROOT / "assets" / "style" / "refs"
STYLE = ROOT / "assets" / "style"
OUT = ROOT / "storage" / "spikes" / "s1b"
COLORS = [(230, 30, 30), (20, 90, 230), (240, 160, 0), (150, 0, 200)]


def font(size: int):
    for name in ("arialbd.ttf", "segoeuib.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def build_swatch(cfg: dict) -> Image.Image:
    cell = cfg["cell"]
    swatch = Image.new("RGB", (cell * 2, cell * 2))
    for i, c in enumerate(cfg["crops"]):
        crop = Image.open(REFS / c["ref"]).convert("RGB").crop(tuple(c["box"]))
        swatch.paste(ImageOps.fit(crop, (cell, cell), Image.LANCZOS), ((i % 2) * cell, (i // 2) * cell))
    return swatch


def overlay(cfg: dict, identity: dict) -> Image.Image:
    """Each ref used, with its boxes drawn and labelled (English only — Pillow has no RAQM)."""
    boxes: dict[str, list] = {}
    for i, c in enumerate(cfg["crops"]):
        boxes.setdefault(c["ref"], []).append((f"{i + 1}. {c['name']} {tuple(c['box'])}", c["box"], COLORS[i]))
    boxes.setdefault(identity["ref"], []).append((f"identity {tuple(identity['box'])}", identity["box"], (0, 160, 60)))
    panels = []
    for ref, items in boxes.items():
        img = Image.open(REFS / ref).convert("RGB")
        d = ImageDraw.Draw(img)
        for n, (label, box, color) in enumerate(items):
            d.rectangle(box, outline=color, width=6)
            d.rectangle([box[0], box[1], box[0] + 14 * len(label), box[1] + 30], fill=color)
            d.text((box[0] + 4, box[1] + 3), label, fill=(255, 255, 255), font=font(22))
        d.text((10, 10), ref, fill=(255, 255, 255), font=font(28), stroke_width=3, stroke_fill=(0, 0, 0))
        panels.append(img)
    w, h = panels[0].size
    sheet = Image.new("RGB", (w, h * len(panels)), (255, 255, 255))
    for i, p in enumerate(panels):
        sheet.paste(p, (0, i * h))
    sheet.thumbnail((1400, 4000))
    return sheet


def keep_connected(mask: np.ndarray, seed: tuple[int, int]) -> np.ndarray:
    """Binary flood-fill from seed (row, col) inside mask, via repeated 4-neighbour dilation."""
    grown = np.zeros_like(mask)
    grown[seed] = mask[seed]
    while True:
        nxt = grown.copy()
        nxt[1:] |= grown[:-1]
        nxt[:-1] |= grown[1:]
        nxt[:, 1:] |= grown[:, :-1]
        nxt[:, :-1] |= grown[:, 1:]
        nxt &= mask
        if (nxt == grown).all():
            return grown
        grown = nxt


def build_identity(identity: dict) -> tuple[Image.Image, Image.Image]:
    from rembg import new_session, remove  # lazy: heavy import

    x0, y0 = identity["box"][:2]
    crop = Image.open(REFS / identity["ref"]).convert("RGB").crop(tuple(identity["box"]))
    rgba = np.array(remove(crop, session=new_session("isnet-general-use")))
    mask = rgba[..., 3] >= identity["alphaMin"]
    for ex0, ey0, ex1, ey1 in identity.get("erase", []):  # ref coords → crop coords
        mask[max(0, ey0 - y0):ey1 - y0, max(0, ex0 - x0):ex1 - x0] = False
    sx, sy = identity["seed"]
    mask = keep_connected(mask, (sy - y0, sx - x0))
    rgba[..., 3] = np.where(mask, 255, 0).astype(np.uint8)
    rgba = Image.fromarray(rgba)
    bg = Image.new("RGBA", rgba.size, identity["background"])
    bg.alpha_composite(rgba)
    # square canvas, subject centred, ~8% padding
    side = int(max(rgba.size) * 1.08)
    canvas = Image.new("RGB", (side, side), identity["background"])
    canvas.paste(bg.convert("RGB"), ((side - rgba.width) // 2, (side - rgba.height) // 2))
    return crop, canvas


def main() -> None:
    cfg = json.loads((HERE / "input.json").read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    build_swatch(cfg["swatch"]).save(STYLE / "style-swatch.png")
    overlay(cfg["swatch"], cfg["identity"]).save(OUT / "swatch-crops.png")
    crop, identity = build_identity(cfg["identity"])
    crop.save(OUT / "identity-crop.png")
    identity.save(STYLE / "jackal-identity.png")
    for c in cfg["swatch"]["crops"]:
        print(f"swatch  {c['name']:<15} {c['ref']}  box={tuple(c['box'])}")
    print(f"identity {cfg['identity']['ref']}  box={tuple(cfg['identity']['box'])}")


if __name__ == "__main__":
    main()
