"""Replace a project's cast, props and plates with Rushit's ChatGPT images (assets/chatgpt/), 2026-11-23.

    set PYTHONPATH=worker
    worker\\.venv\\Scripts\\python scripts\\ingest_chatgpt.py [--id <projectId>] [--dry-run]

What it does (the same state changes as an upload in Cast & World, done in-process so it does not depend on which
worker code the running `npm run dev` loaded):
  - characters: jackal-*.png / crocodile-*.png become the sheet (talk_a) and every pose; nothing of the old Klein
    frames stays in use (the old assets stay in each slot's candidates as history; nothing is deleted)
  - props:  prop-banyan -> banyan_tree, prop-bride -> bride_dummy, prop-bride-fallen -> bride_fallen,
            prop-watermelons -> watermelon_patch (white-only now: the accent-colour exception is dropped)
  - plates: plate-river -> river_bank, plate-field -> melon_field, plate-path -> banyan_spot
  - runs the worker steps (cut-out keyed on the red wall, plate split + ground line + band)
  - sky sprites (prop-sun, prop-bird_a/_b) -> assets/sky/, hero-*.png -> assets/hero/
  - updates the Warli StylePreset palette + character frame to the red wall
Every uploaded slot is left UNAPPROVED and G3 is revoked: approve in the UI.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

from bson import ObjectId
from pymongo import MongoClient

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "worker"))

from kv_worker.config import load_config  # noqa: E402
from kv_worker.media.cutout import DAY_WALL, bbox, brightness_cut, union  # noqa: E402
from kv_worker.store import project_dir, rel_path  # noqa: E402
from kv_worker.tasks.cast import cut_character, cut_prop, media_plate  # noqa: E402

SRC = ROOT / "assets" / "chatgpt"
DEFAULT_ID = "6b02c9a9dc69f902481a73b7"
PAIRS = {"talk", "walk", "swim", "run", "laugh", "bite"}
SINGLES = {"scared", "happy", "sad", "angry", "sit", "caught", "eat"}
PROPS = {"prop-banyan": "banyan_tree", "prop-bride": "bride_dummy", "prop-bride-fallen": "bride_fallen", "prop-watermelons": "watermelon_patch"}
PLATES = {"plate-river": "river_bank", "plate-field": "melon_field", "plate-path": "banyan_spot"}
CHARACTERS = ("jackal", "crocodile")
SKY = {"prop-sun": "sun", "prop-bird_a": "bird_a", "prop-bird_b": "bird_b"}
HERO = {"hero-thumbnail": "thumbnail", "hero-title-bg": "title-bg", "hero-bride": "bride"}
NEW_PALETTE = {"day": "#9D1100", "drama": "#56150D", "night": "#1F3557"}


def pose_kind(name: str) -> tuple[str, str | None]:
    m = re.fullmatch(r"([a-z]+)_(a|b)", name)
    if m and m.group(1) in PAIRS:
        return "pair", m.group(2)
    if name in SINGLES:
        return "single", None
    raise SystemExit(f"unknown pose name {name!r}: not in the PROMPTS §2.3 vocabulary")


def pose_order(name: str) -> tuple[int, str]:
    return (1 if name.endswith("_b") else 0, name)  # _a and singles first, then _b (a changed _a marks its _b stale)


class Ingest:
    def __init__(self, db, cfg, pid: ObjectId, dry: bool):
        self.db, self.cfg, self.pid, self.dry = db, cfg, pid, dry
        self.ctx = SimpleNamespace(jobs=SimpleNamespace(database=db), config=cfg, progress=lambda *a, **k: None, check_cancelled=lambda: None,
                                   log=lambda m, level="info": print(f"    [{level}] {m}"))

    # -- an upload: file copy + Asset doc (provider manual, origin uploaded), like routes/cast.js
    def upload(self, src: Path, folder: list[str], stem: str, role: str, slot: str) -> ObjectId:
        data = src.read_bytes()
        from PIL import Image

        with Image.open(src) as im:
            w, h = im.size
        dest = project_dir(self.cfg.storage_dir, self.pid, *folder) / f"{stem}-upload-{int(time.time() * 1000)}.png"
        shutil.copyfile(src, dest)
        doc = {
            "projectId": self.pid, "kind": "image", "role": role, "path": rel_path(self.cfg.storage_dir, dest), "mime": "image/png", "width": w, "height": h,
            "provider": "manual", "model": None, "prompt": None, "refs": [], "seed": None, "origin": "uploaded", "originalName": src.name,
            "hash": hashlib.sha1(data).hexdigest(), "slot": slot, "sourceAssetId": None,
            "meta": {"source": "chatgpt", "file": f"assets/chatgpt/{src.name}", "note": "Rushit's ChatGPT image, ingested 2026-11-23"},
            "createdAt": datetime.now(timezone.utc),
        }
        return self.db["assets"].insert_one(doc).inserted_id

    @staticmethod
    def reset(prefix: str, asset_id: ObjectId, extra: dict | None = None) -> dict:
        base = {"assetId": asset_id, "seed": None, "judge": None, "approved": False, "approvedAt": None, "stale": False, "cutoutAssetId": None,
                "previewAssetId": None, "cropBox": None, "processing": None, **(extra or {})}
        return {f"{prefix}.{k}": v for k, v in base.items()}

    def characters(self) -> list[ObjectId]:
        ids = []
        for key in CHARACTERS:
            ch = self.db["characters"].find_one({"projectId": self.pid, "key": key})
            if not ch:
                raise SystemExit(f"character {key!r} not in the project")
            files = {p.stem[len(key) + 1:]: p for p in sorted(SRC.glob(f"{key}-*.png"))}
            for name in files:
                pose_kind(name)
            for need in ("talk_a", "talk_b"):
                if need not in files:
                    raise SystemExit(f"{key}: {need} missing")
            old = {p["name"] for p in ch.get("poses", []) if p.get("assetId")}
            print(f"  {key}: {len(files)} frames {sorted(files, key=pose_order)}; old frames covered: {sorted(old & set(files))}; NOT replaced: {sorted(old - set(files)) or 'none'}")
            if self.dry:
                continue
            # sheet first: it is the identity reference; a changed sheet marks the poses stale, the pose uploads clear that
            sid = self.upload(files["talk_a"], ["cast", key], "sheet", "sheet", f"char:{key}:sheet")
            self.db["characters"].update_one({"_id": ch["_id"]}, {"$set": self.reset("sheet", sid), }, )
            self.db["characters"].update_one({"_id": ch["_id"]}, {"$push": {"sheet.candidates": sid}})
            for name in sorted(files, key=pose_order):
                kind, frame = pose_kind(name)
                self.db["characters"].update_one({"_id": ch["_id"], "poses.name": {"$ne": name}}, {"$push": {"poses": {"name": name, "kind": kind, "frame": frame}}})
                aid = self.upload(files[name], ["cast", key], name, name, f"char:{key}:pose:{name}")
                self.db["characters"].update_one({"_id": ch["_id"], "poses.name": name}, {"$set": self.reset("poses.$", aid), "$push": {"poses.$.candidates": aid}})
            ids.append(ch["_id"])
        return ids

    def props(self) -> list[ObjectId]:
        ids = []
        for stem, key in PROPS.items():
            pr = self.db["props"].find_one({"projectId": self.pid, "key": key})
            if not pr:
                raise SystemExit(f"prop {key!r} not in the project")
            print(f"  {stem} -> {key}")
            if self.dry:
                continue
            aid = self.upload(SRC / f"{stem}.png", ["cast", "props"], key, "image", f"prop:{key}")
            # white-only now: the accent-colour exception is gone (palette/colours fields removed)
            self.db["props"].update_one({"_id": pr["_id"]}, {"$set": self.reset("image", aid), "$push": {"image.candidates": aid}, "$unset": {"palette": "", "colours": ""}})
            ids.append(pr["_id"])
        return ids

    def plates(self) -> list[ObjectId]:
        ids = []
        outputs = {"paintAssetId": None, "textureAssetId": None, "moodPreviews": {"day": None, "drama": None, "night": None}, "groundLine": None, "band": None, "frame": None}
        for stem, key in PLATES.items():
            loc = self.db["locations"].find_one({"projectId": self.pid, "key": key})
            if not loc:
                raise SystemExit(f"location {key!r} not in the project")
            print(f"  {stem} -> {key} (band {loc.get('band')})")
            if self.dry:
                continue
            aid = self.upload(SRC / f"{stem}.png", ["plates"], key, "plate", f"loc:{key}:plate")
            self.db["locations"].update_one({"_id": loc["_id"]}, {"$set": self.reset("plate", aid, outputs), "$push": {"plate.candidates": aid}})
            ids.append(loc["_id"])
        return ids

    def run_worker_steps(self, chars, props, locs) -> None:
        print("worker steps (in-process):")
        for cid in chars:
            r = cut_character({"characterId": str(cid)}, self.ctx)
            print(f"  cut {r['character']}: {r['cut']}")
            for pair, m in r["pairs"].items():
                print(f"    pair {pair}: same size {m['sameSize']}, alpha IoU {m['iou']}, centroid shift {m['centroidShiftPx']} px")
        for pid_ in props:
            r = cut_prop({"propId": str(pid_)}, self.ctx)
            print(f"  cut prop {r['prop']}: {r.get('mode')} ground stroke removed from row {r.get('groundStrokeRemovedFrom')}{' ERROR ' + r['error'] if r.get('error') else ''}")
        for lid in locs:
            r = media_plate({"locationId": str(lid)}, self.ctx)
            print(f"  plate {r['location']}: ground {r['groundLine']} band {r['band']} ({r['frame']})")

    def revoke_g3(self) -> None:
        self.db["projects"].update_one({"_id": self.pid, "gates.g3.approved": True}, {"$set": {"gates.g3.approved": False, "gates.g3.at": None}})

    def style_preset(self) -> None:
        """The seeded preset is never overwritten by the server (the user may have edited it): update only the wall."""
        proj = self.db["projects"].find_one({"_id": self.pid}) or {}
        preset = self.db["stylepresets"].find_one({"_id": ObjectId(str((proj.get("style") or {}).get("presetId")))})
        if not preset:
            print("  (no style preset found)")
            return
        frame = (ROOT / "server" / "src" / "prompts" / "character-frame.md").read_text(encoding="utf-8").strip()
        old = preset.get("characterFrame", "")
        sets = {"palette.day": NEW_PALETTE["day"], "palette.drama": NEW_PALETTE["drama"], "palette.night": NEW_PALETTE["night"]}
        if "#8B4A2B" in old:  # only an unedited frame text is replaced
            sets["characterFrame"] = frame
        if not self.dry:
            self.db["stylepresets"].update_one({"_id": preset["_id"]}, {"$set": sets})
        print(f"  preset {preset['name']}: palette -> {NEW_PALETTE}; characterFrame {'updated' if 'characterFrame' in sets else 'kept (edited by hand)'}")


def sky_and_hero(dry: bool) -> None:
    from PIL import Image

    sky_dir, hero_dir = ROOT / "assets" / "sky", ROOT / "assets" / "hero"
    print("sky sprites (white-only RGBA, wall keyed):")
    cuts = {out: brightness_cut(Image.open(SRC / f"{stem}.png").convert("RGB")) for stem, out in SKY.items()}
    boxes = {out: bbox(c) for out, (c, _) in cuts.items()}
    boxes["bird_a"] = boxes["bird_b"] = union(boxes["bird_a"], boxes["bird_b"])  # the flap swaps a/b: one shared crop, no jitter
    manifest = {"note": "Sprites for the procedural sky (M4). White paint, transparent background; birds flap by swapping bird_a/bird_b (same size). Source: assets/chatgpt/prop-*.png.", "sprites": {}}
    for out, (cut, info) in cuts.items():
        crop = cut.crop(boxes[out])
        print(f"  {out}: {crop.size} key {info['key']}")
        manifest["sprites"][out] = {"file": f"{out}.png", "size": list(crop.size), "source": f"assets/chatgpt/{next(k for k, v in SKY.items() if v == out)}.png", "wallKey": info["key"]}
        if not dry:
            sky_dir.mkdir(parents=True, exist_ok=True)
            crop.save(sky_dir / f"{out}.png")
    print("hero images:")
    for stem, out in HERO.items():
        print(f"  {stem}.png -> assets/hero/{out}.png")
        if not dry:
            hero_dir.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SRC / f"{stem}.png", hero_dir / f"{out}.png")
    if not dry:
        (sky_dir / "sky.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", default=DEFAULT_ID)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    cfg = load_config()
    db = MongoClient(cfg.mongo_uri).get_default_database()
    pid = ObjectId(args.id)
    if not db["projects"].find_one({"_id": pid}):
        raise SystemExit(f"project {args.id} not found")
    ing = Ingest(db, cfg, pid, args.dry_run)
    print(f"wall: day {NEW_PALETTE['day']} (DAY_WALL {DAY_WALL}), drama {NEW_PALETTE['drama']}, night {NEW_PALETTE['night']}")
    print("characters:")
    chars = ing.characters()
    print("props:")
    props = ing.props()
    print("plates:")
    locs = ing.plates()
    if not args.dry_run:
        ing.revoke_g3()
        ing.run_worker_steps(chars, props, locs)
    print("style preset:")
    ing.style_preset()
    sky_and_hero(args.dry_run)
    print("done" + (" (dry run: nothing written)" if args.dry_run else ": everything is UNAPPROVED, G3 revoked. Approve in Cast & World."))


if __name__ == "__main__":
    main()
