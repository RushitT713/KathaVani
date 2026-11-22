"""S1f step 3: cut the S1f frames (M2 pipeline) and compare them with the M2-approved poses.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1f/sheet.py   (after generate.mjs)
Outputs: storage/spikes/s1f/cutouts/*.png, storage/spikes/s1f/flips/*.gif, storage/spikes/s1f/contact-sheet.png,
         storage/spikes/s1f/report.json
The approved M2 project is only READ (Mongo find + its existing files); nothing there is written.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from bson import ObjectId
from PIL import Image
from pymongo import MongoClient

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
from kv_worker.media.contact_sheet import build_sheet, fit, flip_gif, TILE  # noqa: E402
from kv_worker.media.cutout import DAY_WALL, bbox, cut_any, outline_shadow, union  # noqa: E402
from kv_worker.store import load_asset_image  # noqa: E402
from kv_worker.tasks.cast import pair_metrics  # noqa: E402

OUT = ROOT / "storage" / "spikes" / "s1f"
STORAGE = ROOT / "storage"
M2_PROJECT = ObjectId("6b02c9a9dc69f902481a73b7")
ROWS = [("jackal", "talk"), ("jackal", "walk"), ("jackal", "sit"), ("crocodile", "talk"), ("crocodile", "bite_a")]


def frames_of(pose: str) -> list[str]:
    return [f"{pose}_a", f"{pose}_b"] if "_" not in pose and pose != "sit" else [pose]


def s1f_side(manifest: dict) -> dict:
    """{(char, frame): {raw, cut, preview, info}} with pairs cropped by one shared box (as cut_character does)."""
    (OUT / "cutouts").mkdir(parents=True, exist_ok=True)
    items = {(i["character"], i["frame"]): i for i in manifest["items"] if not i.get("error")}
    res = {}
    for (ch, frame), it in items.items():
        raw = Image.open(OUT / it["file"]).convert("RGB")
        cut, info = cut_any(raw)
        res[(ch, frame)] = {"raw": raw, "full": cut, "info": info, "seed": it["seed"], "neurons": it["neurons"]}
    boxes = {k: bbox(v["full"]) for k, v in res.items()}
    for (ch, frame) in list(boxes):
        if frame.endswith("_a") and (ch, frame[:-2] + "_b") in boxes:
            u = union(boxes[(ch, frame)], boxes[(ch, frame[:-2] + "_b")])
            boxes[(ch, frame)] = boxes[(ch, frame[:-2] + "_b")] = u
    for k, v in res.items():
        v["cut"] = v["full"].crop(boxes[k])
        v["preview"] = outline_shadow(v["cut"], DAY_WALL)
        v["info"]["box"] = list(boxes[k])
        v["cut"].save(OUT / "cutouts" / f"{k[0]}-{k[1]}-cutout.png")
        v["preview"].save(OUT / "cutouts" / f"{k[0]}-{k[1]}-preview.png")
    return res


def m2_side(db) -> dict:
    res = {}
    for ch in db["characters"].find({"projectId": M2_PROJECT}):
        for p in ch.get("poses", []):
            if not p.get("approved"):
                continue
            a_raw, raw = load_asset_image(db, STORAGE, p["assetId"])
            _, cut = load_asset_image(db, STORAGE, p["cutoutAssetId"])
            _, prev = load_asset_image(db, STORAGE, p["previewAssetId"])
            res[(ch["key"], p["name"])] = {
                "raw": raw, "cut": cut.convert("RGBA"), "preview": prev, "seed": a_raw.get("seed"), "neurons": a_raw.get("neurons"),
                "storedPair": (p.get("processing") or {}).get("pair"),
            }
    return res


def fmt(m: dict | None) -> str:
    return f"IoU {m['iou']} · shift {m['centroidShiftPx']} px" if m else "-"


def main():
    manifest = json.loads((OUT / "manifest.json").read_text(encoding="utf8"))
    s1f = s1f_side(manifest)
    db = MongoClient("mongodb://127.0.0.1:27017", serverSelectionTimeoutMS=3000)["kathavani"]
    m2 = m2_side(db)
    (OUT / "flips").mkdir(exist_ok=True)

    report = {"neurons": manifest.get("totals"), "pairs": {}, "frames": {}}
    rows = []
    for ch, pose in ROWS:
        names = frames_of(pose)
        tiles, label = [], f"{ch} {pose}"
        sides = {"M2": m2, "S1f": s1f}
        metrics = {}
        for side, data in sides.items():
            have = [data.get((ch, n)) for n in names]
            for n, d in zip(names, have):
                tiles.append((fit(d["raw"], TILE, TILE), f"{side} {n} · seed {d['seed']}") if d else (fit(Image.new("RGB", (8, 8), DAY_WALL), TILE, TILE), f"{side} {n} missing"))
            for n, d in zip(names, have):
                if d:
                    tiles.append((fit(d["preview"], TILE, TILE), f"{side} {n} cut-out"))
            if len(names) == 2 and all(have):
                m = pair_metrics(have[0]["cut"], have[1]["cut"])
                metrics[side] = m
                if side == "M2":
                    m["stored"] = have[1].get("storedPair")
                flip_gif(have[0]["preview"], have[1]["preview"], OUT / "flips" / f"{side.lower()}-{ch}-{pose}.gif", fps=6 if pose == "walk" else 8)
        if metrics:
            label += "   |   M2: " + fmt(metrics.get("M2")) + "   |   S1f: " + fmt(metrics.get("S1f"))
            report["pairs"][f"{ch}-{pose}"] = metrics
        rows.append({"label": label, "tiles": tiles})

    for (ch, frame), d in s1f.items():
        report["frames"][f"{ch}-{frame}"] = {"seed": d["seed"], "neurons": d["neurons"], "cut": d["info"]}

    ref_tiles = [(fit(Image.open(ROOT / "assets" / "bestiary" / f"{s}.png"), TILE, TILE), f"bestiary/{s}.png") for s in ("jackal", "crocodile")]
    sections = [
        {"heading": "Identity references (S1f)", "rows": [{"label": "bestiary refs (own grid crops, repainted on the day wall)", "tiles": ref_tiles}]},
        {"heading": "M2 approved (raw a, b, cut-outs)   vs   S1f bestiary (raw a, b, cut-outs)", "rows": rows},
    ]
    t = manifest.get("totals") or {}
    sheet = build_sheet(sections, "Kathavani S1f - M2 approved poses vs Bestiary-referenced poses", f"Klein 4B · {t.get('images')} images · {t.get('neurons')} / {t.get('budget')} neurons · one attempt each, no judge · pair jitter = alpha IoU / centroid shift of a shared-box crop")
    sheet.save(OUT / "contact-sheet.png")
    (OUT / "report.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps(report["pairs"], indent=2))
    print(f"sheet -> {OUT / 'contact-sheet.png'} {sheet.size}")


if __name__ == "__main__":
    main()
