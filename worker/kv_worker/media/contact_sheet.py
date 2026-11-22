"""Review contact sheet of a project's approved Cast & World assets (adapted from the S1e sheet.py layout), plus an
A/B flip GIF per pose pair. Labels are English/ASCII only: Pillow has no RAQM, so no Gujarati is drawn here."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .cutout import DAY_WALL

SHEET_W, PAD, TILE, PLATE_W = 1800, 14, 200, 560
BG, INK, MUTED, ACCENT = (250, 245, 234), (40, 30, 20), (110, 90, 70), (169, 52, 43)


def font(size: int, bold: bool = False):
    for name in (["arialbd.ttf", "DejaVuSans-Bold.ttf"] if bold else ["arial.ttf", "DejaVuSans.ttf"]):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def fit(img: Image.Image, w: int, h: int, bg=DAY_WALL) -> Image.Image:
    """Image scaled into a w x h tile on the wall colour (RGBA composited)."""
    tile = Image.new("RGBA", (w, h), bg + (255,))
    im = img.convert("RGBA")
    im.thumbnail((w - 8, h - 8), Image.LANCZOS)
    tile.alpha_composite(im, ((w - im.width) // 2, (h - im.height) // 2))
    return tile.convert("RGB")


def flip_gif(a: Image.Image, b: Image.Image, out: Path, fps: int = 8, cycles: int = 6, size: int = 360) -> Path:
    frames = [fit(x, size, size) for x in (a, b)] * cycles
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=int(1000 / fps), loop=0)
    return out


def build_sheet(sections: list[dict], title: str, subtitle: str = "") -> Image.Image:
    """sections: [{heading, rows: [{label, tiles: [(Image, caption)], wide?: bool}]}]"""
    f_title, f_head, f_label, f_cap = font(30, True), font(22, True), font(16, True), font(13)
    blocks = []
    for sec in sections:
        rows = []
        for row in sec["rows"]:
            tw = PLATE_W if row.get("wide") else TILE
            th = int(PLATE_W * 3 / 8) if row.get("wide") else TILE
            per_line = max(1, (SHEET_W - 2 * PAD) // (tw + PAD))
            lines = [row["tiles"][i:i + per_line] for i in range(0, len(row["tiles"]), per_line)] or [[]]
            rows.append((row, tw, th, lines))
        blocks.append((sec, rows))
    height = 90 + sum(40 + sum(26 + len(lines) * (th + 34) for _, _, th, lines in rows) for _, rows in blocks)
    sheet = Image.new("RGB", (SHEET_W, height), BG)
    d = ImageDraw.Draw(sheet)
    d.text((PAD, 14), title, fill=INK, font=f_title)
    d.text((PAD, 54), subtitle, fill=MUTED, font=f_cap)
    y = 90
    for sec, rows in blocks:
        d.line([(PAD, y + 6), (SHEET_W - PAD, y + 6)], fill=ACCENT, width=3)
        d.text((PAD, y + 12), sec["heading"], fill=ACCENT, font=f_head)
        y += 40
        for row, tw, th, lines in rows:
            d.text((PAD, y + 4), row["label"], fill=INK, font=f_label)
            y += 26
            for line in lines:
                x = PAD
                for img, cap in line:
                    sheet.paste(img if img.size == (tw, th) else fit(img, tw, th), (x, y))
                    while cap and d.textlength(cap, font=f_cap) > tw:  # clip to the tile width
                        cap = cap[:-2] + "…" if len(cap) > 2 else ""
                    d.text((x, y + th + 4), cap, fill=MUTED, font=f_cap)
                    x += tw + PAD
                y += th + 34
    return sheet
