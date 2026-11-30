"""Storybook tasks (runner "py", ROADMAP-v2 phase 2):

cutout.diff      {projectId, fullAssetId, emptyAssetId}  → one RGBA layer Asset per figure (role "storybook-layer")
storybook.import {projectId, zip}                        → unzip the plan bundle, validate plan.json, store images/voices
                                                             as Assets, cut out every {cut} figure, store the plan Asset
                                                             (role "storybook-plan") and set project.storybook
Bundle: plan.json + images/ + voices/ (optional: a line without audio uses the project's voiced line of that id,
a line without text uses the screenplay's text).
"""

from __future__ import annotations

import json
import shutil
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

from bson import ObjectId

from ..errors import TaskError
from ..render.storybook.layers import cut_cached
from ..render.storybook.plan import PlanError, image_refs, locate, parse_plan
from ..store import abs_path, project_dir, rel_path, save_file_asset

IMAGE_EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
AUDIO_EXT = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".flac": "audio/flac"}
MAX_FILES, MAX_BYTES = 400, 600 * 1024 * 1024


def work_dir(storage: Path, project_id) -> Path:
    return project_dir(storage, project_id, "storybook", "work")


def layer_assets(db, storage: Path, project_id, full: Path, empty: Path, *, full_asset_id=None, empty_asset_id=None) -> list[dict]:
    """cutout.diff into the project's storybook cache; one Asset per figure (reused if this exact file has one)."""
    rows = cut_cached(full, empty, work_dir(storage, project_id) / "cuts")
    out = []
    for i, r in enumerate(rows):
        p = Path(r["file"])
        rel = rel_path(storage, p)
        a = db["assets"].find_one({"projectId": ObjectId(str(project_id)), "role": "storybook-layer", "path": rel}, {"_id": 1})
        aid = a["_id"] if a else save_file_asset(
            db, storage, project_id, p, kind="image", role="storybook-layer", mime="image/png", slot=f"storybook:layer:{p.parent.name}:{i}",
            meta={"x": r["x"], "y": r["y"], "w": r["w"], "h": r["h"], "area": r["area"], "index": i, "method": "cutout.diff",
                  "fullAssetId": str(full_asset_id) if full_asset_id else None, "emptyAssetId": str(empty_asset_id) if empty_asset_id else None})
        if full_asset_id and not a:
            db["assets"].update_one({"_id": aid}, {"$set": {"sourceAssetId": ObjectId(str(full_asset_id))}})
        out.append({"assetId": str(aid), "path": rel, **{k: r[k] for k in ("x", "y", "w", "h", "area")}})
    return out


def cutout_diff(payload: dict, ctx) -> dict:
    db, storage = ctx.jobs.database, ctx.config.storage_dir
    pid = payload["projectId"]
    paths = {}
    for k in ("fullAssetId", "emptyAssetId"):
        a = db["assets"].find_one({"_id": ObjectId(str(payload[k]))}, {"path": 1})
        if not a:
            raise TaskError("no_asset", f"{k} {payload[k]} was not found.", retryable=False)
        paths[k] = abs_path(storage, a["path"])
    ctx.progress(20, "Finding the figures (full vs empty set)")
    layers = layer_assets(db, storage, pid, paths["fullAssetId"], paths["emptyAssetId"],
                          full_asset_id=payload["fullAssetId"], empty_asset_id=payload["emptyAssetId"])
    ctx.progress(100, f"{len(layers)} figure(s) cut out")
    return {"layers": layers}


def _safe_extract(zf: zipfile.ZipFile, dest: Path) -> None:
    infos = [i for i in zf.infolist() if not i.is_dir()]
    if len(infos) > MAX_FILES or sum(i.file_size for i in infos) > MAX_BYTES:
        raise TaskError("bundle_too_big", f"The bundle has {len(infos)} files / {sum(i.file_size for i in infos) >> 20} MB.",
                        hint=f"Keep it under {MAX_FILES} files and {MAX_BYTES >> 20} MB.", retryable=False)
    for i in infos:
        rel = PurePosixPath(i.filename.replace("\\", "/"))
        if rel.is_absolute() or ".." in rel.parts or (rel.parts and ":" in rel.parts[0]):
            raise TaskError("bad_bundle", f"Unsafe path in the zip: {i.filename}", retryable=False)
        if rel.parts and (rel.parts[0] == "__MACOSX" or rel.name.startswith(".")):
            continue
        target = dest.joinpath(*rel.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        with zf.open(i) as src, open(target, "wb") as dst:
            shutil.copyfileobj(src, dst)


def _bundle_root(d: Path) -> Path:
    if (d / "plan.json").is_file():
        return d
    found = [p.parent for p in d.rglob("plan.json")]
    if len(found) != 1:
        raise TaskError("no_plan", "The bundle needs exactly one plan.json." if found else "There is no plan.json in the bundle.",
                        hint="Zip plan.json with its images/ (and voices/) folders.", retryable=False)
    return found[0]


def _project_lines(db, pid: ObjectId, storage: Path) -> tuple[dict, dict]:
    project = db["projects"].find_one({"_id": pid}, {"screenplay": 1}) or {}
    texts = {ln["id"]: ln.get("text") or "" for b in (project.get("screenplay") or {}).get("beats", []) for ln in b.get("lines", [])}
    audio = {}
    for la in db["lineaudios"].find({"projectId": pid, "assetId": {"$ne": None}}):
        a = db["assets"].find_one({"_id": la["assetId"]}, {"path": 1})
        if a:
            audio[la["lineId"]] = str(abs_path(storage, a["path"]))
    return texts, audio


def storybook_import(payload: dict, ctx) -> dict:
    db, storage = ctx.jobs.database, ctx.config.storage_dir
    pid = ObjectId(str(payload["projectId"]))
    zpath = abs_path(storage, payload["zip"])
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = project_dir(storage, pid, "storybook", f"bundle-{stamp}")
    ctx.progress(5, "Unpacking the bundle")
    try:
        with zipfile.ZipFile(zpath) as zf:
            _safe_extract(zf, dest)
    except zipfile.BadZipFile as exc:
        raise TaskError("bad_zip", "That file is not a readable zip.", retryable=False) from exc
    root = _bundle_root(dest)
    try:
        raw = json.loads((root / "plan.json").read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise TaskError("bad_plan", f"plan.json is not valid JSON: {exc}", retryable=False) from exc
    texts, audio = _project_lines(db, pid, storage)
    for lid, ln in (raw.get("lines") or {}).items():
        if isinstance(ln, dict):
            if not ln.get("text") and texts.get(lid):
                ln["text"] = texts[lid]
            if not ln.get("audio") and audio.get(lid):
                ln["audio"] = audio[lid]
    try:
        plan = parse_plan(raw)
    except PlanError as exc:
        raise TaskError("bad_plan", str(exc), hint="Fix plan.json (docs/STORYBOOK.md) and import again.", retryable=False) from exc
    roots = {"images": str(root / "images"), "voices": str(root / "voices"), "": str(root), "assets": str(ctx.config.assets_dir)}
    # every referenced file must exist
    missing = []
    refs = {s["location"] for s in plan["scenes"]} | {f for pair in image_refs(plan) for f in pair}
    for s in plan["scenes"]:
        refs |= {c["image"] for c in list(s["cast"].values()) + s["swaps"] if isinstance(c["image"], str)}
    used_lines = {lid for s in plan["scenes"] for lid in s["lines"]}
    for r in sorted(refs):
        if not locate(r, roots).is_file():
            missing.append(r)
    for lid in sorted(used_lines):
        a = plan["lines"][lid].get("audio")
        if not a or not locate(a, roots).is_file():
            missing.append(f"{lid} audio ({a or 'none, and the project has no voiced line ' + lid})")
    if missing:
        raise TaskError("missing_files", "Missing in the bundle: " + "; ".join(missing[:20]), hint="Add them to the zip and import again.", retryable=False)
    # provenance: one Asset per bundle file
    ctx.progress(20, "Storing the images and voices")
    assets: dict[str, str] = {}
    for f in sorted(p for p in root.rglob("*") if p.is_file()):
        mime = IMAGE_EXT.get(f.suffix.lower()) or AUDIO_EXT.get(f.suffix.lower())
        if not mime:
            continue
        key = f.relative_to(root).as_posix()
        aid = save_file_asset(db, storage, pid, f, kind="image" if mime.startswith("image") else "audio",
                              role="storybook-image" if mime.startswith("image") else "storybook-voice", mime=mime, slot=f"storybook:{key}",
                              meta={"bundle": rel_path(storage, root), "file": key, "origin": "upload"})
        assets[key] = str(aid)
    # cut-outs
    pairs = sorted(image_refs(plan))
    cuts = {}
    for i, (full, empty) in enumerate(pairs):
        ctx.check_cancelled()
        ctx.progress(30 + 60 * i / max(1, len(pairs)), f"Cutting out the figures of {full}")
        layers = layer_assets(db, storage, pid, locate(full, roots), locate(empty, roots),
                              full_asset_id=assets.get(full), empty_asset_id=assets.get(empty))
        cuts[f"{full}|{empty}"] = layers
        for s in plan["scenes"]:
            for c in list(s["cast"].values()) + s["swaps"]:
                im = c["image"]
                if isinstance(im, dict) and im["cut"] == full and (im.get("empty") or s["location"]) == empty and im["index"] >= len(layers):
                    raise TaskError("bad_cut", f"{s['id']}: {full} has {len(layers)} figure(s); index {im['index']} was asked.",
                                    hint="Check the full/empty pair or the index (figures are numbered left to right from 0).", retryable=False)
    # the plan itself
    resolved = root / "plan.resolved.json"
    resolved.write_text(json.dumps({"plan": plan, "roots": {k: v for k, v in roots.items() if k != "assets"}}, ensure_ascii=False, indent=1), encoding="utf-8")
    summary = {"title": plan["title"], "scenes": len(plan["scenes"]), "lines": len(used_lines),
               "figures": sum(len(v) for v in cuts.values()), "bundle": rel_path(storage, root)}
    plan_id = save_file_asset(db, storage, pid, resolved, kind="text", role="storybook-plan", mime="application/json", slot="storybook:plan",
                              meta={**summary, "cuts": cuts, "files": assets, "zip": payload["zip"]})
    now = datetime.now(timezone.utc)
    db["projects"].update_one({"_id": pid}, {"$set": {"storybook": {"planAssetId": plan_id, "importedAt": now, **summary}}})
    ctx.progress(100, f"Plan imported: {summary['scenes']} scenes, {summary['lines']} lines, {summary['figures']} figures")
    return {"planAssetId": str(plan_id), **summary}


def load_project_plan(db, storage: Path, project_id) -> tuple[dict, dict]:
    """The project's current storybook plan and roots (for media.render)."""
    project = db["projects"].find_one({"_id": ObjectId(str(project_id))}, {"storybook": 1}) or {}
    sb = project.get("storybook") or {}
    a = db["assets"].find_one({"_id": sb.get("planAssetId")}, {"path": 1}) if sb.get("planAssetId") else None
    if not a:
        raise ValueError("No storybook plan is imported for this project.")
    data = json.loads(abs_path(storage, a["path"]).read_text(encoding="utf-8"))
    return data["plan"], data["roots"]
