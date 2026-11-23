"""S2i spike — clean key frames for image-to-video: the approved compositor layout of a shot (same plate crop,
placements, staging) with NO border and NO subtitles, at 1920x1080, plus the deAPI input (fitted to the LTX canvas).

Run from the repo root:  worker\\.venv\\Scripts\\python scripts/spikes/s2i/keyframes.py s16 s27
Writes storage/spikes/s2i/<shot>-key.png (1920x1080) and <shot>-in.png (the generation canvas, 16:9 centre crop).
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
from kv_worker.config import load_config  # noqa: E402
from kv_worker.media.composite import compose_frame  # noqa: E402
from kv_worker.media.plate import MOODS  # noqa: E402
from kv_worker.tasks.storyboard import build_scene  # noqa: E402

PROJECT = ObjectId("6b02c9a9dc69f902481a73b7")  # The Jackal and the Crocodile (Video #1)
CANVAS = (1344, 768)  # LTX-2.5 accepts 512-1344 px per side; 1344x768 is the widest 16:9-ish canvas (multiples of 64)


def fit(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    """Cover-resize + centre crop (no letterbox: the model must not see bars)."""
    w, h = size
    s = max(w / img.width, h / img.height)
    r = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    x, y = (r.width - w) // 2, (r.height - h) // 2
    return r.crop((x, y, x + w, y + h))


def main(shot_ids: list[str]) -> None:
    cfg = load_config()
    db = MongoClient(cfg.mongo_uri).get_default_database()
    out = Path(cfg.storage_dir) / "spikes" / "s2i"
    out.mkdir(parents=True, exist_ok=True)
    for sid in shot_ids:
        shot = db["shots"].find_one({"projectId": PROJECT, "shotId": sid, "archived": False})
        if not shot:
            raise SystemExit(f"shot {sid} not found")
        _project, items, plate, table, _sources, warnings, ref = build_scene(db, cfg.storage_dir, cfg, shot)
        frame, info = compose_frame(items=items, table=table, shot_size=shot.get("shotSize") or "wide", mood_rgb=MOODS.get(shot.get("mood") or "day"),
                                    camera=shot.get("camera"), plate=plate, border=None, purpose=shot.get("purpose"), ref_tallest=ref)
        key = frame.convert("RGB")
        key.save(out / f"{sid}-key.png")
        fit(key, CANVAS).save(out / f"{sid}-in.png")
        (out / f"{sid}-key.json").write_text(json.dumps({"shotId": sid, "warnings": warnings, "staging": info.get("staging"), "canvas": CANVAS},
                                                        ensure_ascii=False, indent=1, default=str), encoding="utf-8")
        print(f"{sid}: {out / f'{sid}-key.png'}  (+ {sid}-in.png {CANVAS[0]}x{CANVAS[1]})  warnings={warnings}")


if __name__ == "__main__":
    main(sys.argv[1:] or ["s16", "s27"])
