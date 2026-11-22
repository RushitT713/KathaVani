"""S1f step 1: crop every animal of Rushit's own ChatGPT grids into the Kathavani Bestiary.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1f/bestiary.py
Inputs : assets/style/warli-refs-own/animal-grid-{1,2}.png (own images, OK as model references)
Outputs: assets/bestiary/<species>.png, assets/bestiary/bestiary.json, storage/spikes/s1f/bestiary-index.png

Each animal: brightness alpha (the M2 cut-out) -> strokes merged by dilation -> connected components -> grid order.
Inside its crop box only that animal's own component is kept (no neighbour parts), repainted as #F3EDE2 paint x brush
texture on a flat day wall #8B4A2B (what generation uses), mirrored to face right when it faces left.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
from kv_worker.media.contact_sheet import fit, font  # noqa: E402
from kv_worker.media.cutout import DAY_WALL, brightness_cut  # noqa: E402

SRC = ROOT / "assets" / "style" / "warli-refs-own"
OUT = ROOT / "assets" / "bestiary"
SPIKE = ROOT / "storage" / "spikes" / "s1f"
MERGE_PX, MIN_AREA, MARGIN = 14, 1500, 24

# Grid layout read by eye: rows top→bottom, species left→right, and whether the animal faces left (→ mirrored).
# "front" = drawn frontally (owl, bat, frog): never mirrored.
GRIDS = {
    "animal-grid-1.png": [
        [("cow", "L"), ("jackal", "R"), ("crocodile", "L"), ("lion", "L")],
        [("tiger", "L"), ("dog", "R"), ("jackal-sitting", "L"), ("deer", "L")],
        [("elephant", "L"), ("monkey", "R"), ("goat", "L"), ("horse", "L"), ("sparrow", "L")],
    ],
    "animal-grid-2.png": [
        [("peacock", "R"), ("owl", "front"), ("parrot", "R"), ("crane", "L"), ("duck", "L")],
        [("rooster", "R"), ("pigeon", "L"), ("sparrow-2", "L"), ("flamingo", "L"), ("bat", "front")],
        [("hare", "R"), ("squirrel", "R"), ("tortoise", "R"), ("snake", "L"), ("frog", "front"), ("camel", "L")],
        [("horse-2", "L"), ("donkey", "L"), ("sheep", "L"), ("goat-2", "L"), ("boar", "L"), ("fish", "L")],
    ],
}


def components(cut: Image.Image):
    alpha = np.asarray(cut.getchannel("A")) > 127
    merged = ndimage.binary_dilation(alpha, iterations=MERGE_PX)
    labels, n = ndimage.label(merged)
    areas = ndimage.sum(alpha, labels, range(1, n + 1))
    keep = [i + 1 for i, a in enumerate(areas) if a >= MIN_AREA]
    blobs = []
    for lab in keep:
        ys, xs = np.nonzero(labels == lab)
        blobs.append({"label": lab, "cx": float(xs.mean()), "cy": float(ys.mean()), "box": (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)})
    return labels, blobs


def grid_order(blobs, layout):
    """Rows by the largest vertical gaps between blob centres, then left→right."""
    want = [len(r) for r in layout]
    if len(blobs) != sum(want):
        raise SystemExit(f"expected {sum(want)} animals, found {len(blobs)}: {[(round(b['cx']), round(b['cy'])) for b in blobs]}")
    by_y = sorted(blobs, key=lambda b: b["cy"])
    rows, i = [], 0
    for n in want:
        rows.append(sorted(by_y[i:i + n], key=lambda b: b["cx"]))
        i += n
    # sanity: every row's centres must sit above the next row's (catches a mis-split)
    for a, b in zip(rows, rows[1:]):
        if max(x["cy"] for x in a) > min(x["cy"] for x in b):
            raise SystemExit(f"row split is ambiguous near y={max(x['cy'] for x in a):.0f}; check GRIDS")
    return rows


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    SPIKE.mkdir(parents=True, exist_ok=True)
    entries, tiles = [], []
    for fname, layout in GRIDS.items():
        img = Image.open(SRC / fname).convert("RGB")
        cut, info = brightness_cut(img, whole_key=True)
        labels, blobs = components(cut)
        rows = grid_order(blobs, layout)
        W, H = img.size
        for r, (row, names) in enumerate(zip(rows, layout)):
            for c, (blob, (species, facing)) in enumerate(zip(row, names)):
                x0, y0, x1, y1 = blob["box"]
                box = (max(0, x0 - MARGIN), max(0, y0 - MARGIN), min(W, x1 + MARGIN), min(H, y1 + MARGIN))
                own = (labels == blob["label"])[box[1]:box[3], box[0]:box[2]]
                others = ((labels > 0) & ~(labels == blob["label"]))[box[1]:box[3], box[0]:box[2]]
                piece = np.asarray(cut.crop(box)).copy()
                piece[..., 3] = np.where(own, piece[..., 3], 0)
                canvas = Image.new("RGBA", piece.shape[1::-1], DAY_WALL + (255,))
                canvas.alpha_composite(Image.fromarray(piece, "RGBA"))
                out = canvas.convert("RGB")
                flipped = facing == "L"
                if flipped:
                    out = out.transpose(Image.FLIP_LEFT_RIGHT)
                out.save(OUT / f"{species}.png")
                entries.append({
                    "species": species, "file": f"{species}.png", "source": f"assets/style/warli-refs-own/{fname}",
                    "grid": [r + 1, c + 1], "cropBox": list(box), "size": list(out.size), "flipped": flipped,
                    "facing": "front" if facing == "front" else "right", "wall": "#8B4A2B", "paint": "#F3EDE2",
                    "neighbourPixelsMasked": int(others.sum()),
                })
                tiles.append((fit(out, 200, 200), species))
                print(f"{species:15s} {fname} r{r + 1}c{c + 1} box {box} {'flipped' if flipped else ''}")

    meta = {
        "about": "Kathavani Bestiary seed (S1f): Rushit's own ChatGPT Warli grids, one animal per PNG, repainted on the day wall, facing right.",
        "method": {"cut": "brightness_cut(whole_key) from worker/kv_worker/media/cutout.py", "mergePx": MERGE_PX, "minArea": MIN_AREA, "marginPx": MARGIN},
        "species": entries,
    }
    (OUT / "bestiary.json").write_text(json.dumps(meta, indent=2), encoding="utf8")

    # index sheet for checking the margins by eye
    per, tw, th, pad = 8, 200, 200, 12
    nrows = -(-len(tiles) // per)
    sheet = Image.new("RGB", (per * (tw + pad) + pad, 60 + nrows * (th + 30)), (250, 245, 234))
    d = ImageDraw.Draw(sheet)
    d.text((pad, 14), f"Kathavani Bestiary seed - {len(tiles)} animals (repainted on day wall, facing right)", fill=(40, 30, 20), font=font(22, True))
    for i, (t, name) in enumerate(tiles):
        x, y = pad + (i % per) * (tw + pad), 60 + (i // per) * (th + 30)
        sheet.paste(t, (x, y))
        d.text((x, y + th + 4), name, fill=(110, 90, 70), font=font(14))
    sheet.save(SPIKE / "bestiary-index.png")
    print(f"\n{len(entries)} animals -> {OUT}; index -> {SPIKE / 'bestiary-index.png'}")


if __name__ == "__main__":
    main()
