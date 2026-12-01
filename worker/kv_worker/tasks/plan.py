"""Storybook-flow tasks (Phase 3, runner "py"):

plan.cutout       {projectId, slot: "beat:<id>"}  the beat image against its location's set image → layer Assets on the
                                                    PlanImage (cutout.diff); a set without an image yet = nothing to do;
                                                    needsPose = the beat's characters whose figure is shorter than
                                                    POSE_MIN × the target figure height (the server adds pose slots)
storybook.compile {projectId}                     approved director plan + approved set/beat images + current line takes
                                                    → kathavani-storybook/1 plan (compile.py) → plan Asset (role
                                                    "storybook-plan", meta.compiled) + project.storybook (same shape as the
                                                    bundle import, so media.render's storybook path renders it) + framing check
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from bson import ObjectId
from PIL import Image

from ..errors import TaskError
from ..render.storybook.compile import CompileError, compile_plan, match_figures, needs_pose, target_px
from ..render.storybook.layers import cut_cached
from ..render.storybook.plan import PlanError
from ..store import abs_path, project_dir, rel_path, save_file_asset
from .storybook import layer_assets, work_dir


def _utc():
    return datetime.now(timezone.utc)


def _image_path(db, storage: Path, slot_doc: dict | None) -> Path | None:
    aid = ((slot_doc or {}).get("image") or {}).get("assetId")
    a = db["assets"].find_one({"_id": aid}, {"path": 1}) if aid else None
    return abs_path(storage, a["path"]) if a else None


def _beat_characters(director: dict, ref: str) -> list[dict] | None:
    """The characters painted in beat slot `ref` ("s2b3", or "s2b3_to" = the transform image: from → to)."""
    to = ref.endswith("_to")
    bid = ref[:-3] if to else ref
    for s in director.get("scenes", []):
        for b in s.get("beats", []):
            if b.get("id") == bid:
                t = b.get("transform") if to else None
                return [dict(c, id=t["to"]) if t and c["id"] == t["from"] else c for c in b.get("characters", [])]
    return None


def pose_needs(director: dict, ref: str, layers: list[dict], width: int) -> list[str]:
    """Characters of beat `ref` whose cut-out is too small to scale cleanly to the target figure height."""
    chars = _beat_characters(director, ref) or []
    if not chars or len(layers) < len(chars):
        return []
    idx = match_figures(chars, layers, width)
    target = target_px(director, width)
    return [c["id"] for c in chars if needs_pose(layers[idx[c["id"]]]["h"], target)]


def plan_cutout(payload: dict, ctx) -> dict:
    db, storage = ctx.jobs.database, ctx.config.storage_dir
    pid = ObjectId(str(payload["projectId"]))
    beat = db["planimages"].find_one({"projectId": pid, "key": payload["slot"]})
    if not beat or beat.get("kind") != "beat":
        raise TaskError("bad_slot", f"{payload['slot']} is not a beat slot.", retryable=False)
    st = db["planimages"].find_one({"projectId": pid, "key": f"set:{beat.get('location')}"})
    full, empty = _image_path(db, storage, beat), _image_path(db, storage, st)
    if not full:
        return {"skipped": "the beat has no image"}
    if not empty:
        db["planimages"].update_one({"_id": beat["_id"]}, {"$set": {"layers": None, "image.processing": {"waiting": f"set:{beat.get('location')} has no image yet"}}})
        return {"skipped": f"set:{beat.get('location')} has no image yet (the cut-out runs when it gets one)"}
    ctx.progress(20, f"{payload['slot']}: cutting the figures out against {st['key']}")
    layers = layer_assets(db, storage, pid, full, empty, full_asset_id=beat["image"]["assetId"], empty_asset_id=st["image"]["assetId"])
    layers = [{**l, "index": i} for i, l in enumerate(layers)]
    want = beat.get("figures") or len((beat.get("refs") or [])) - 1  # characters in the beat (old slots: set + one design each)
    proc = {"method": "cutout.diff", "setAssetId": str(st["image"]["assetId"]), "figures": len(layers), "characters": want, "at": _utc()}
    if len(layers) < want:
        proc["warning"] = f"{len(layers)} figure(s) found for {want} character(s): check the beat image (figures touching each other?)"
    director = ((db["projects"].find_one({"_id": pid}, {"director.plan": 1}) or {}).get("director") or {}).get("plan") or {}
    with Image.open(full) as im:
        width = im.size[0]
    poses = pose_needs(director, beat.get("ref") or payload["slot"].split(":", 1)[1], layers, width)
    if poses:
        proc["needsPose"] = poses
    db["planimages"].update_one({"_id": beat["_id"], "image.assetId": beat["image"]["assetId"]}, {"$set": {"layers": layers, "needsPose": poses, "image.processing": proc}})
    ctx.progress(100, f"{len(layers)} figure(s)" + (f"; needs pose image(s): {', '.join(poses)}" if poses else ""))
    return {"slot": payload["slot"], "figures": len(layers), "characters": want, "needsPose": poses}


def _speaker_targets(screenplay: dict) -> dict[str, str]:
    return {s["id"]: ("narrator" if s.get("characterKey") == "narrator" or s["id"] == "narrator" else s["characterKey"]) for s in screenplay.get("speakers", [])}


def storybook_compile(payload: dict, ctx) -> dict:
    db, storage, cfg = ctx.jobs.database, ctx.config.storage_dir, ctx.config
    pid = ObjectId(str(payload["projectId"]))
    project = db["projects"].find_one({"_id": pid})
    d = (project or {}).get("director") or {}
    if not d.get("plan") or not d.get("approved"):
        raise TaskError("no_director", "The director plan is not approved.", hint="Approve the director plan first.", retryable=False)
    director, screenplay = d["plan"], project.get("screenplay") or {}
    slots = {s["key"]: s for s in db["planimages"].find({"projectId": pid, "orphan": False})}
    images, problems = {}, []
    for key, s in slots.items():
        if s["kind"] not in ("set", "beat", "pose"):
            continue
        p = _image_path(db, storage, s)
        if not p or not (s.get("image") or {}).get("approved"):
            problems.append(f"{key} is not approved")
            continue
        images[key] = str(p)
    # lines: the current take (post-processed if done)
    targets = _speaker_targets(screenplay)
    lines = []
    for b in screenplay.get("beats", []):
        for ln in b.get("lines", []):
            la = db["lineaudios"].find_one({"projectId": pid, "lineId": ln["id"]}) or {}
            aid = la.get("assetId") or la.get("rawAssetId")
            a = db["assets"].find_one({"_id": aid}, {"path": 1}) if aid else None
            if not a:
                problems.append(f"line {ln['id']} has no voice take")
                continue
            lines.append({"id": ln["id"], "speaker": targets.get(ln["speakerId"], ln["speakerId"]), "text": ln["text"], "audio": str(abs_path(storage, a["path"]))})
    if problems:
        raise TaskError("not_ready", f"{len(problems)} item(s) are not ready: " + "; ".join(problems[:12]), hint="Approve every image and voice every line, then compile again.", retryable=False)
    cuts_dir = work_dir(storage, pid) / "cuts"
    # pose images (one figure on plain red) are cut against a plain wall of the day red
    wall = work_dir(storage, pid) / "wall-9D1100.png"
    if not wall.is_file():
        wall.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (768, 1024), (0x9D, 0x11, 0x00)).save(wall)

    def size(ref: str) -> tuple[int, int]:
        with Image.open(ref) as im:
            return im.size

    ctx.progress(20, "Compiling the storybook plan")
    try:
        plan = compile_plan(director, lines, images, lambda full, empty: cut_cached(Path(full), Path(empty), cuts_dir), size,
                            title=(project.get("title") or {}).get("gu"), wall=str(wall))
    except (CompileError, PlanError) as exc:
        raise TaskError("compile_failed", str(exc), hint="Check the director plan and the beat images (figure counts).", retryable=False) from exc
    stamp = _utc().strftime("%Y%m%d-%H%M%S")
    out_dir = project_dir(storage, pid, "storybook", f"compiled-{stamp}")
    roots = {"": str(out_dir)}
    # framing check (render report rules): clipped characters and titles over characters
    ctx.progress(50, "Checking the framing")
    from ..render.storybook.render import framing_report, prepare
    prep = prepare(plan, roots, ffmpeg=cfg.ffmpeg, assets_dir=cfg.assets_dir, work=out_dir / "check", out_size=(1280, 720), log=lambda m: None)
    rep = framing_report(prep)
    resolved = out_dir / "plan.resolved.json"
    resolved.write_text(json.dumps({"plan": plan, "roots": roots}, ensure_ascii=False, indent=1), encoding="utf-8")
    summary = {"title": plan["title"], "scenes": len(plan["scenes"]), "lines": len(lines), "figures": sum(len(s["cast"]) for s in plan["scenes"]),
               "seconds": round(prep["total"], 2), "compiled": True}
    plan_id = save_file_asset(db, storage, pid, resolved, kind="text", role="storybook-plan", mime="application/json", slot="storybook:plan",
                              meta={**summary, "directorVersion": d.get("version"), "framing": rep["clips"], "titleOverlaps": rep["titles"],
                                    "warnings": rep["warnings"][:60], "bundle": rel_path(storage, out_dir)})
    db["projects"].update_one({"_id": pid}, {"$set": {"storybook": {"planAssetId": plan_id, "importedAt": _utc(), **summary,
                                                                     "clips": len(rep["clips"]), "titleOverlaps": len(rep["titles"])}}})
    ctx.progress(100, f"Compiled: {summary['scenes']} scenes, {summary['lines']} lines, {summary['seconds']} s; "
                      f"{len(rep['clips'])} clip(s), {len(rep['titles'])} title overlap(s)")
    return {"planAssetId": str(plan_id), **summary, "clips": rep["clips"], "titleOverlaps": rep["titles"]}
