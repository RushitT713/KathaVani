"""Build the S1 contact sheet from storage/spikes/s1/manifest.json.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1_contact_sheet.py
"""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
S1 = ROOT / "storage" / "spikes" / "s1"
CELL = 360
LABEL_H = 92
PAD = 12
ROWS = [
    ("Style plate (4B)", lambda i: i["group"] == "style-plate"),
    ("Sheets", lambda i: i["group"] == "sheet"),
    ("Poses — 4B from 4B sheet", lambda i: i["id"].startswith("pose-4b-from4b")),
    ("Poses — 4B from 9B sheet", lambda i: i["id"].startswith("pose-4b-from9b")),
    ("Poses — 9B from 9B sheet", lambda i: i["id"].startswith("pose-9b")),
    ("River plate", lambda i: i["group"] == "plate"),
]


def font(size: int, bold: bool = False):
    for name in (["arialbd.ttf", "segoeuib.ttf"] if bold else ["arial.ttf", "segoeui.ttf"]):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def thumb(path: Path) -> Image.Image:
    img = Image.open(path).convert("RGB")
    img.thumbnail((CELL, CELL))
    canvas = Image.new("RGB", (CELL, CELL), (236, 228, 210))
    canvas.paste(img, ((CELL - img.width) // 2, (CELL - img.height) // 2))
    return canvas


def label(item: dict) -> list[str]:
    j = item.get("judge") or {}
    judge = "judge: n/a"
    if "styleMatch" in j:
        cm = j.get("characterMatch")
        judge = f"style {j['styleMatch']} · char {cm if cm is not None else '–'} · {'PASS' if j.get('pass') else 'retry'}"
    return [item["id"], f"{item['modelShort']} · seed {item['seed']} · {item['neurons']:.0f} n · {item['ms'] / 1000:.1f}s", judge]


def main() -> None:
    manifest = json.loads((S1 / "manifest.json").read_text(encoding="utf-8"))
    items = [i for i in manifest["items"] if not i.get("error") and i["group"] != "probe"]
    rows = [(title, [i for i in items if pred(i)]) for title, pred in ROWS]
    rows = [r for r in rows if r[1]]
    cols = max(len(r[1]) for r in rows)
    title_h = 34
    width = PAD + cols * (CELL + PAD) + 200
    height = 70 + len(rows) * (title_h + CELL + LABEL_H + PAD)
    sheet = Image.new("RGB", (width, height), (250, 245, 234))
    d = ImageDraw.Draw(sheet)
    t = manifest.get("totals", {})
    d.text((PAD, 14), f"Kathavani S1 — Klein spike · {t.get('images', 0)} images · {t.get('neurons', 0):.0f} neurons (4B {t.get('neurons4b', 0):.0f} / 9B {t.get('neurons9b', 0):.0f})", fill=(40, 30, 20), font=font(24, True))
    y = 64
    for title, row in rows:
        d.text((PAD, y + 4), title, fill=(150, 60, 30), font=font(20, True))
        y += title_h
        for c, item in enumerate(row):
            x = PAD + c * (CELL + PAD)
            sheet.paste(thumb(S1 / item["file"]), (x, y))
            for n, line in enumerate(label(item)):
                d.text((x, y + CELL + 6 + n * 26), line, fill=(40, 30, 20), font=font(17, n == 0))
        y += CELL + LABEL_H + PAD
    out = S1 / "contact-sheet.png"
    sheet.save(out)
    print(out)


if __name__ == "__main__":
    main()
