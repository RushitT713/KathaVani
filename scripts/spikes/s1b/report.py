"""S1b report — frame detector results + S1 vs S1b contact sheet.

Run (after generate.mjs): worker\\.venv\\Scripts\\python scripts/spikes/s1b/report.py
Outputs: storage/spikes/s1b/frames.json, storage/spikes/s1b/contact-sheet.png
Labels are English only (Pillow has no RAQM; never draw Gujarati with Pillow).
"""

from __future__ import annotations

import json
import sys
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
from kv_worker.media.frame_detect import detect_frame  # noqa: E402

S1 = ROOT / "storage" / "spikes" / "s1"
OUT = ROOT / "storage" / "spikes" / "s1b"
STYLE = ROOT / "assets" / "style"
CELL, LABEL_H, PAD, GAP = 300, 128, 10, 40
LEFT_COLS, RIGHT_COLS = 3, 2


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


def verdict(j: dict | None) -> list[str]:
    if not j or j.get("error"):
        return ["judge: n/a"]
    head = f"{'PASS' if j['pass'] else 'FAIL'} · score {j['score']}"
    fails = ", ".join(f.replace("costume:", "missing ") for f in j["failures"]) or "all checks ok"
    return [head] + textwrap.wrap(fails, 40)[:3]


def frames() -> dict:
    targets = sorted(S1.glob("*plate*.png")) + sorted(OUT.glob("plate-*.png")) + sorted((STYLE / "refs").glob("*.png"))
    result = {}
    for p in targets:
        r = detect_frame(Image.open(p)).to_dict()
        result[str(p.relative_to(ROOT)).replace("\\", "/")] = r
    (OUT / "frames.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def main() -> None:
    s1 = json.loads((S1 / "manifest.json").read_text(encoding="utf-8"))
    rejudge = json.loads((OUT / "rejudge-s1.json").read_text(encoding="utf-8"))["items"]
    s1b = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    fr = frames()

    def frame_line(path: Path) -> str:
        r = fr.get(str(path.relative_to(ROOT)).replace("\\", "/"))
        return "" if r is None else ("frame: " + (r["reason"] if r["hasFrame"] else "none (full-bleed)"))

    def s1_cells(pred):
        cells = []
        for i in s1["items"]:
            if i.get("error") or not pred(i):
                continue
            path = S1 / i["file"]
            lines = [i["id"], f"{i['modelShort']} · {i['neurons']:.0f} n"] + verdict(rejudge.get(i["id"], {}).get("judge"))
            if "plate" in i["group"]:
                lines.append(frame_line(path))
            cells.append((path, lines))
        return cells

    def s1b_cells(pred):
        cells = []
        for i in s1b["items"]:
            if i.get("error") or not pred(i):
                continue
            path = OUT / i["file"]
            lines = [i["id"] + (" ★" if s1b.get("chosen", {}).get("sheet") == i["id"] else ""), f"4B · seed {i['seed']} · {i['neurons']:.0f} n"] + verdict(i.get("judge"))
            if i["group"] == "plate":
                lines.append(frame_line(path))
            cells.append((path, lines))
        return cells

    rows = [
        ("References", s1_cells(lambda i: i["id"] == "style-plate-4b-a"),
         [(STYLE / "style-swatch.png", ["style-swatch (S1b style ref)"]), (STYLE / "jackal-identity.png", ["jackal-identity (S1b sheet ref)"])]),
        ("Character sheet", s1_cells(lambda i: i["group"] == "sheet"), s1b_cells(lambda i: i["group"] == "sheet")),
    ]
    for pose in ("talk", "scared", "run"):
        rows.append((f"Pose: {pose}", s1_cells(lambda i, p=pose: i["group"] == "pose" and i["id"].endswith(p))[:LEFT_COLS],
                     s1b_cells(lambda i, p=pose: i["group"] == "pose" and i["id"].startswith(f"pose-{p}-"))))
    rows.append(("River plate", s1_cells(lambda i: i["group"] == "plate"), s1b_cells(lambda i: i["group"] == "plate")))

    width = PAD + LEFT_COLS * (CELL + PAD) + GAP + RIGHT_COLS * (CELL + PAD)
    row_h = 30 + CELL + LABEL_H + PAD
    sheet = Image.new("RGB", (width, 110 + len(rows) * row_h), (250, 245, 234))
    d = ImageDraw.Draw(sheet)
    t = s1b.get("totals", {})
    d.text((PAD, 12), f"Kathavani S1 vs S1b · S1b: {t.get('images', 0)} images, {t.get('neurons', 0):.0f} neurons (4B only), {t.get('passed', 0)} pass the checklist judge",
           fill=(40, 30, 20), font=font(22, True))
    split_x = PAD + LEFT_COLS * (CELL + PAD) + GAP // 2
    d.text((PAD, 52), "S1 (old prompts; re-judged with the checklist judge)", fill=(120, 60, 30), font=font(19, True))
    d.text((split_x + PAD, 52), "S1b (swatch + STYLE_CORE + identity ref)", fill=(30, 80, 120), font=font(19, True))
    d.line([(split_x, 50), (split_x, sheet.height)], fill=(150, 130, 100), width=3)
    y = 90
    for title, left, right in rows:
        d.text((PAD, y), title, fill=(150, 60, 30), font=font(20, True))
        y += 30
        for col, (path, lines) in enumerate(left[:LEFT_COLS]):
            x = PAD + col * (CELL + PAD)
            sheet.paste(thumb(path), (x, y))
            for n, line in enumerate(lines[:7]):
                d.text((x, y + CELL + 4 + n * 17), line, fill=(40, 30, 20), font=font(14, n == 0))
        for col, (path, lines) in enumerate(right[:RIGHT_COLS]):
            x = split_x + GAP // 2 + col * (CELL + PAD)
            sheet.paste(thumb(path), (x, y))
            for n, line in enumerate(lines[:7]):
                d.text((x, y + CELL + 4 + n * 17), line, fill=(40, 30, 20), font=font(14, n == 0))
        y += CELL + LABEL_H + PAD
    out = OUT / "contact-sheet.png"
    sheet.save(out)
    print(out)
    for k, r in fr.items():
        print(f"{'FRAME' if r['hasFrame'] else 'clean'}  {k}  {r['reason']}")


if __name__ == "__main__":
    main()
