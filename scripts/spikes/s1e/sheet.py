"""S1e contact sheet + report (run last).

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1e/sheet.py
Outputs: storage/spikes/s1e/contact-sheet.png, storage/spikes/s1e/report.json, storage/spikes/s1e/frames/t*.png
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts" / "spikes" / "s1d"))
from compose import checker, font  # noqa: E402  (S1d helpers)

OUT = ROOT / "storage" / "spikes" / "s1e"
TIMES = [0.5, 2.0, 4.5, 6.5, 8.5, 9.8]
BG, INK, ACC = (250, 245, 234), (40, 30, 20), (150, 60, 30)
SW, PAD = 1800, 12


def fit(img: Image.Image, w: int, h: int, cut: bool = False) -> Image.Image:
    img = img.copy()
    img.thumbnail((w, h))
    tile = checker((w, h)) if cut else Image.new("RGB", (w, h), (236, 228, 210))
    pos = ((w - img.width) // 2, (h - img.height) // 2)
    tile.paste(img, pos, img if img.mode == "RGBA" else None)
    return tile


def main() -> None:
    man = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    comp = json.loads((OUT / "compose.json").read_text(encoding="utf-8"))
    mot = json.loads((OUT / "motion.json").read_text(encoding="utf-8"))
    (OUT / "frames").mkdir(exist_ok=True)
    for t in TIMES:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", "motion-test.mp4", "-frames:v", "1", f"frames/t{t}.png"], cwd=OUT, check=True)

    chosen_src = set(comp["chosen"].values())
    role_of = {v: k for k, v in comp["chosen"].items()}
    chars = [i for i in man["items"] if not i.get("error") and i["group"] != "plate"]
    plates = [i for i in man["items"] if not i.get("error") and i["group"] == "plate"]

    cell = 200
    tile_w = 2 * cell + PAD
    cols = (SW - PAD) // (tile_w + PAD)
    rows = -(-len(chars) // cols)
    plate_h = int((SW - 2 * PAD) / 2 * 768 / 2048)
    frame_h = int(((SW - 4 * PAD) / 3) * 9 / 16)
    total_h = 90 + rows * (cell + 46 + PAD) + 40 + plate_h + 40 + plate_h + 40 + 140 + 40 + 2 * (frame_h + PAD) + 20
    sheet = Image.new("RGB", (SW, total_h), BG)
    d = ImageDraw.Draw(sheet)
    tot = man["totals"]
    d.text((PAD, 12), f"S1e · Warli refinement + motion test · {tot['images']} images · {tot['neurons']:.2f} neurons (cap {tot['budget']}) · "
           f"{tot['ms'] / 1000:.1f} s generation · render {mot['renderSeconds']} s · Klein 4B only", fill=INK, font=font(22, True))
    d.text((PAD, 46), "left: generated (wall #8B4A2B) · right: final cut-out (brightness alpha + 3 px dark-wall outline + soft shadow) · "
           "[used] = picked for the motion test; unmarked = superseded by a re-roll", fill=(110, 80, 50), font=font(15))
    y = 90
    for n, it in enumerate(chars):
        x = PAD + (n % cols) * (tile_w + PAD)
        yy = y + (n // cols) * (cell + 46 + PAD)
        sheet.paste(fit(Image.open(OUT / it["file"]).convert("RGB"), cell, cell), (x, yy))
        role = role_of.get(it["id"])
        if role and (OUT / "cutouts" / f"{role}.png").exists():
            sheet.paste(fit(Image.open(OUT / "cutouts" / f"{role}.png"), cell, cell, cut=True), (x + cell + PAD, yy))
        tag = " [used]" if it["id"] in chosen_src else ""
        d.text((x, yy + cell + 3), f"{it['id']}{tag}", fill=INK, font=font(15, True))
        refs = ", ".join(Path(r).stem for r in it["refs"]) or "no ref"
        d.text((x, yy + cell + 23), f"seed {it['seed']} · {it['width']}×{it['height']} · {it['neurons']:.1f} n · {it['ms'] / 1000:.1f} s · ref: {refs}", fill=(70, 55, 40), font=font(13))
    y += rows * (cell + 46 + PAD)

    # plates
    pw = (SW - 3 * PAD) // 2
    d.text((PAD, y + 8), "Plates 2048×768 (left: plate-pano, rejected: stick figures + creature; right: plate-pano-b [used])", fill=ACC, font=font(17, True))
    y += 40
    for i, p in enumerate(plates):
        sheet.paste(Image.open(OUT / p["file"]).convert("RGB").resize((pw, plate_h)), (PAD + i * (pw + PAD), y))
    y += plate_h
    gl = comp["plate"]["groundLine"]
    fr = comp["frame"]
    d.text((PAD, y + 8), f"plate-pano-b decomposed: paint alpha (red = detected ground line y={gl['y']} / {gl['frac']:.0%}) · flat #8B4A2B recolour · "
           f"frame detector: {fr['reason']} → ignored as wall ({', '.join(fr['wallMarginsIgnored'])})", fill=ACC, font=font(17, True))
    y += 40
    alpha = Image.open(OUT / "plate-paint.png").getchannel("A").convert("RGB")
    ad = ImageDraw.Draw(alpha)
    ad.line([(0, gl["y"]), (alpha.width, gl["y"])], fill=(220, 30, 30), width=5)
    sheet.paste(alpha.resize((pw, plate_h)), (PAD, y))
    sheet.paste(Image.open(OUT / "plate-flat.png").convert("RGB").resize((pw, plate_h)), (2 * PAD + pw, y))
    y += plate_h

    # border
    d.text((PAD, y + 8), "Procedural border assets/style/warli-border.png (1920×1080 RGBA, transparent centre), top band at 1:1 over the wall", fill=ACC, font=font(17, True))
    y += 40
    b = Image.open(ROOT / "assets" / "style" / "warli-border.png")
    wall = Image.new("RGBA", b.size, (139, 74, 43, 255))
    wall.alpha_composite(b)
    sheet.paste(wall.crop((0, 0, SW - 2 * PAD, 140)).convert("RGB"), (PAD, y))
    y += 140

    d.text((PAD, y + 8), f"motion-test.mp4 frames (1280×720, 24 fps, 10 s) at t = {', '.join(str(t) for t in TIMES)} s", fill=ACC, font=font(17, True))
    y += 40
    fw = (SW - 4 * PAD) // 3
    for i, t in enumerate(TIMES):
        f = Image.open(OUT / "frames" / f"t{t}.png").convert("RGB").resize((fw, frame_h))
        sheet.paste(f, (PAD + (i % 3) * (fw + PAD), y + (i // 3) * (frame_h + PAD)))
    sheet.save(OUT / "contact-sheet.png")

    report = {
        "generation": {"items": [{k: i.get(k) for k in ("id", "group", "seed", "width", "height", "neurons", "ms", "refs", "error")} for i in man["items"]], "totals": tot},
        "compose": comp, "motion": mot,
        "outputs": ["contact-sheet.png", "cutout-compare.png", "motion-test.mp4", "plate-paint.png", "plate-flat.png", "cutouts/", "../../../assets/style/warli-border.png", "../../../assets/style/warli-heights.json"],
    }
    (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"contact sheet {sheet.size}; neurons {tot['neurons']}; render {mot['renderSeconds']} s")


if __name__ == "__main__":
    main()
