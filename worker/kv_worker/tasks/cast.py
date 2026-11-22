"""Cast & World media tasks (runner "py"):

media.cutout  {projectId, characterId}  re-cut every frame of a character; both frames of a pair share one crop box
              {projectId, propId}       cut a prop and drop its own ground stroke
media.plate   {projectId, locationId}   frame trim (wall-margin rule) → paint/texture split → ground line → mood previews

Results are written as Asset docs and onto the owner doc, guarded by the source asset id so a newer image that
arrived meanwhile is never overwritten.
"""

from __future__ import annotations

import time

import numpy as np
from bson import ObjectId

from ..media.cutout import DAY_WALL, bbox, colour_cut, crop_ground_stroke, cut_any, is_wall_image, outline_shadow, union
from ..media.plate import MOODS, detect_plate_frame, mood_preview, split_plate, trim_frame
from ..store import load_asset_image, save_image_asset


def _db(ctx):
    return ctx.jobs.database


def _ms(t0: float) -> int:
    return int((time.perf_counter() - t0) * 1000)


def pair_metrics(a_cut, b_cut) -> dict:
    """Jitter check for a pair cropped with one box: alpha IoU and centroid shift (px). Only the named part should move."""
    a = np.asarray(a_cut.getchannel("A"), np.float32) / 255 > 0.5
    b = np.asarray(b_cut.getchannel("A"), np.float32) / 255 > 0.5
    inter, uni = np.logical_and(a, b).sum(), np.logical_or(a, b).sum()

    def centroid(m):
        ys, xs = np.nonzero(m)
        return (float(xs.mean()), float(ys.mean())) if xs.size else (0.0, 0.0)

    (ax, ay), (bx, by) = centroid(a), centroid(b)
    return {"sameSize": a_cut.size == b_cut.size, "iou": round(float(inter / uni), 3) if uni else 0.0, "centroidShiftPx": round(((ax - bx) ** 2 + (ay - by) ** 2) ** 0.5, 1)}


def cut_character(payload: dict, ctx) -> dict:
    db, storage = _db(ctx), ctx.config.storage_dir
    ch = db["characters"].find_one({"_id": ObjectId(payload["characterId"])})
    if not ch:
        return {"skipped": "character not found"}
    pid = ch["projectId"]
    poses = [p for p in ch.get("poses", []) if p.get("assetId")]
    cuts, infos = {}, {}
    for i, p in enumerate(poses):
        ctx.check_cancelled()
        t0 = time.perf_counter()
        asset, img = load_asset_image(db, storage, p["assetId"])
        cut, info = cut_any(img)
        info.update({"ms": _ms(t0), "origin": asset.get("origin")})
        cuts[p["name"]], infos[p["name"]] = cut, info
        ctx.progress(10 + 40 * (i + 1) / max(1, len(poses)), f"cut {p['name']} ({info['mode']})")

    boxes = {n: bbox(c) for n, c in cuts.items()}
    for n in list(boxes):
        if n.endswith("_a") and f"{n[:-2]}_b" in boxes:
            u = union(boxes[n], boxes[f"{n[:-2]}_b"])
            boxes[n] = boxes[f"{n[:-2]}_b"] = u

    done, skipped = [], []
    cropped = {}
    for p in poses:
        name, box = p["name"], boxes.get(p["name"])
        if box is None:
            infos[name]["error"] = "empty cut-out (no paint found)"
            db["characters"].update_one({"_id": ch["_id"], "poses": {"$elemMatch": {"name": name, "assetId": p["assetId"]}}}, {"$set": {"poses.$.processing": infos[name]}})
            continue
        cropped[name] = cuts[name].crop(box)
        proc = p.get("processing") or {}
        if p.get("cutoutAssetId") and list(p.get("cropBox") or []) == list(box) and str(proc.get("sourceAssetId")) == str(p["assetId"]):
            skipped.append(name)
            continue
        stamp = int(time.time() * 1000)
        meta = {**infos[name], "box": list(box)}
        slot = f"char:{ch['key']}:pose:{name}"
        cut_id = save_image_asset(db, storage, pid, ["cast", ch["key"], "cutouts"], f"{name}-cutout-{stamp}.png", cropped[name], role="cutout", source_asset_id=p["assetId"], slot=slot, meta=meta)
        prev_id = save_image_asset(db, storage, pid, ["cast", ch["key"], "cutouts"], f"{name}-preview-{stamp}.png", outline_shadow(cropped[name], DAY_WALL), role="cutout-preview", source_asset_id=p["assetId"], slot=slot, meta=meta)
        db["characters"].update_one(
            {"_id": ch["_id"], "poses": {"$elemMatch": {"name": name, "assetId": p["assetId"]}}},
            {"$set": {"poses.$.cutoutAssetId": cut_id, "poses.$.previewAssetId": prev_id, "poses.$.cropBox": list(box), "poses.$.processing": {**meta, "sourceAssetId": p["assetId"]}}},
        )
        done.append(name)

    pairs = {}
    for name in cropped:
        if name.endswith("_a") and f"{name[:-2]}_b" in cropped:
            m = pair_metrics(cropped[name], cropped[f"{name[:-2]}_b"])
            pairs[name[:-2]] = m
            db["characters"].update_one({"_id": ch["_id"], "poses.name": f"{name[:-2]}_b"}, {"$set": {"poses.$.processing.pair": m}})
    return {"character": ch["key"], "cut": done, "unchanged": skipped, "pairs": pairs}


def cut_prop(payload: dict, ctx) -> dict:
    db, storage = _db(ctx), ctx.config.storage_dir
    prop = db["props"].find_one({"_id": ObjectId(payload["propId"])})
    src_id = (prop or {}).get("image", {}).get("assetId")
    if not src_id:
        return {"skipped": "no image"}
    t0 = time.perf_counter()
    asset, img = load_asset_image(db, storage, src_id)
    # The accent prop keeps its painted colours (the one coloured object, M2 review exception).
    cut, info = colour_cut(img) if prop.get("palette") == "accent" and is_wall_image(img) else cut_any(img)
    cut, ground_row = crop_ground_stroke(cut)
    box = bbox(cut)
    if box is None:
        db["props"].update_one({"_id": prop["_id"], "image.assetId": src_id}, {"$set": {"image.processing": {**info, "error": "empty cut-out (no paint found)"}}})
        return {"prop": prop["key"], "error": "empty cut-out"}
    cropped = cut.crop(box)
    meta = {**info, "box": list(box), "groundStrokeRemovedFrom": ground_row, "ms": _ms(t0), "origin": asset.get("origin")}
    stamp = int(time.time() * 1000)
    slot = f"prop:{prop['key']}"
    cut_id = save_image_asset(db, storage, prop["projectId"], ["cast", "props", "cutouts"], f"{prop['key']}-cutout-{stamp}.png", cropped, role="cutout", source_asset_id=src_id, slot=slot, meta=meta)
    prev_id = save_image_asset(db, storage, prop["projectId"], ["cast", "props", "cutouts"], f"{prop['key']}-preview-{stamp}.png", outline_shadow(cropped, DAY_WALL), role="cutout-preview", source_asset_id=src_id, slot=slot, meta=meta)
    db["props"].update_one(
        {"_id": prop["_id"], "image.assetId": src_id},
        {"$set": {"image.cutoutAssetId": cut_id, "image.previewAssetId": prev_id, "image.cropBox": list(box), "image.processing": {**meta, "sourceAssetId": src_id}}},
    )
    return {"prop": prop["key"], "mode": info["mode"], "groundStrokeRemovedFrom": ground_row}


def media_cutout(payload: dict, ctx) -> dict:
    if payload.get("characterId"):
        return cut_character(payload, ctx)
    if payload.get("propId"):
        return cut_prop(payload, ctx)
    raise ValueError("media.cutout needs characterId or propId")


def media_plate(payload: dict, ctx) -> dict:
    db, storage = _db(ctx), ctx.config.storage_dir
    loc = db["locations"].find_one({"_id": ObjectId(payload["locationId"])})
    src_id = (loc or {}).get("plate", {}).get("assetId")
    if not src_id:
        return {"skipped": "no plate"}
    t0 = time.perf_counter()
    asset, img = load_asset_image(db, storage, src_id)
    img = img.convert("RGB")
    frame = detect_plate_frame(img)
    trimmed = trim_frame(img, frame)
    ctx.progress(30, f"frame: {frame['reason']}")
    paint, texture, info = split_plate(trimmed)
    ctx.progress(60, f"ground line: {info['groundLine']}")
    stamp = int(time.time() * 1000)
    pid, key, slot = loc["projectId"], loc["key"], f"loc:{loc['key']}:plate"
    folder = ["plates", key]
    meta = {"key": info["key"], "keyLum": info["keyLum"], "groundLine": info["groundLine"], "frame": frame, "size": list(trimmed.size)}
    paint_id = save_image_asset(db, storage, pid, folder, f"paint-{stamp}.png", paint, role="plate-paint", source_asset_id=src_id, slot=slot, meta=meta)
    tex_id = save_image_asset(db, storage, pid, folder, f"texture-{stamp}.png", texture, role="plate-texture", source_asset_id=src_id, slot=slot, meta=meta)
    previews = {}
    for mood, colour in MOODS.items():
        previews[mood] = save_image_asset(db, storage, pid, folder, f"mood-{mood}-{stamp}.png", mood_preview(paint, texture, colour), role=f"plate-{mood}", source_asset_id=src_id, slot=slot, meta={"mood": mood})
    db["locations"].update_one(
        {"_id": loc["_id"], "plate.assetId": src_id},
        {"$set": {
            "plate.paintAssetId": paint_id, "plate.textureAssetId": tex_id, "plate.moodPreviews": previews,
            "plate.groundLine": info["groundLine"], "plate.frame": frame,
            "plate.processing": {**meta, "ms": _ms(t0), "sourceAssetId": src_id, "origin": asset.get("origin")},
        }},
    )
    return {"location": key, "groundLine": info["groundLine"], "frame": frame["reason"], "ms": _ms(t0)}


# ── Review contact sheet ────────────────────────────────────────────────────────────────────────────────────────────
def _caption(asset: dict | None) -> str:
    if not asset:
        return "-"
    if asset.get("origin") == "uploaded":
        return "uploaded"
    j = asset.get("judge") or {}
    parts = [f"seed {asset.get('seed')}", f"{asset.get('neurons') or 0:g} n"]
    if j.get("verdict"):
        parts.append(f"judge {j['verdict']}")
    return " · ".join(parts)


def media_contact_sheet(payload: dict, ctx) -> dict:
    """Every APPROVED Cast & World asset of a project → review/<name>.png + review/flips/<char>-<pose>.gif.
    Optional payload: slots [slot ids] to show only those; includePending: also show generated, unapproved ones
    (captioned NOT APPROVED); name: output file stem (default m2-contact-sheet)."""
    from ..media.contact_sheet import build_sheet, fit, flip_gif, TILE, PLATE_W
    from ..store import abs_path, project_dir

    db, storage = _db(ctx), ctx.config.storage_dir
    pid = ObjectId(payload["projectId"])
    project = db["projects"].find_one({"_id": pid}) or {}
    review = project_dir(storage, pid, "review")
    flips_dir = project_dir(storage, pid, "review", "flips")

    def load(aid):
        if not aid:
            return None, None
        a, img = load_asset_image(db, storage, aid)
        return a, img

    only = set(payload.get("slots") or [])
    pending_ok = bool(payload.get("includePending"))

    def wanted(slot: str, v: dict) -> bool:
        if only and slot not in only:
            return False
        return bool(v.get("assetId")) and (bool(v.get("approved")) or pending_ok)

    def mark(v: dict) -> str:
        return "" if v.get("approved") else "NOT APPROVED · "

    sections, gifs, count = [], [], 0
    char_rows = []
    for ch in db["characters"].find({"projectId": pid}).sort("createdAt", 1):
        tiles = []
        sheet = ch.get("sheet") or {}
        if wanted(f"char:{ch['key']}:sheet", sheet):
            a, img = load(sheet["assetId"])
            tiles.append((fit(img, TILE, TILE), f"{mark(sheet)}sheet · {_caption(a)}"))
            count += 1
        poses = {p["name"]: p for p in ch.get("poses", []) if wanted(f"char:{ch['key']}:pose:{p['name']}", p)}
        for name, p in poses.items():
            a, img = load(p["assetId"])
            tiles.append((fit(img, TILE, TILE), f"{mark(p)}{name} · {_caption(a)}"))
            if p.get("previewAssetId"):
                _, prev = load(p["previewAssetId"])
                tiles.append((fit(prev, TILE, TILE), f"{name} cut-out"))
            count += 1
            if name.endswith("_a") and f"{name[:-2]}_b" in poses and p.get("previewAssetId") and poses[f"{name[:-2]}_b"].get("previewAssetId"):
                _, pa = load(p["previewAssetId"])
                _, pb = load(poses[f"{name[:-2]}_b"]["previewAssetId"])
                out = flip_gif(pa, pb, flips_dir / f"{ch['key']}-{name[:-2]}.gif", fps=6 if name.startswith("walk") else 8)
                gifs.append(rel_storage(storage, out))
        voice = ch.get("voice") or {}
        if not tiles:
            continue
        char_rows.append({"label": f"{ch['key']}  ·  voice {voice.get('voiceName')} ({'approved' if voice.get('approved') else 'not approved'})  ·  {ch.get('heightKey')} = {ch.get('relHeight')}", "tiles": tiles})
    sections.append({"heading": "Characters (approved sheet, frames and cut-outs)", "rows": char_rows})

    prop_tiles = []
    for pr in db["props"].find({"projectId": pid}).sort("createdAt", 1):
        im = pr.get("image") or {}
        if wanted(f"prop:{pr['key']}", im):
            a, img = load(im["assetId"])
            prop_tiles.append((fit(img, TILE, TILE), f"{mark(im)}{pr['key']} · {_caption(a)}"))
            if im.get("previewAssetId"):
                _, prev = load(im["previewAssetId"])
                prop_tiles.append((fit(prev, TILE, TILE), f"{pr['key']} cut-out"))
            count += 1
    if prop_tiles:
        sections.append({"heading": "Props", "rows": [{"label": "image + cut-out", "tiles": prop_tiles}]})

    plate_rows = []
    for loc in db["locations"].find({"projectId": pid}).sort("createdAt", 1):
        pl = loc.get("plate") or {}
        if not wanted(f"loc:{loc['key']}:plate", pl):
            continue
        a, img = load(pl["assetId"])
        h = int(PLATE_W * 3 / 8)
        tiles = [(fit(img, PLATE_W, h), f"plate · {_caption(a)}")]
        for mood in ("day", "drama", "night"):
            mid = (pl.get("moodPreviews") or {}).get(mood)
            if mid:
                _, m = load(mid)
                tiles.append((fit(m, PLATE_W, h), f"{mood} wall"))
        gl = pl.get("groundLine") or {}
        plate_rows.append({"label": f"{loc['key']}  ·  band {loc.get('band')}  ·  ground line {gl.get('frac')}", "tiles": tiles, "wide": True})
        count += 1
    if plate_rows:
        sections.append({"heading": "Location plates (+ render-time mood walls)", "rows": plate_rows})

    title = payload.get("title") or f"Kathavani M2 - approved Cast & World - {project.get('title', {}).get('en') or pid}"
    sheet = build_sheet(sections, title, f"{count} slots · project {pid}")
    stem = "".join(ch for ch in (payload.get("name") or "m2-contact-sheet") if ch.isalnum() or ch in "-_")
    out = review / f"{stem}.png"
    sheet.save(out)
    return {"sheet": rel_storage(storage, out), "approvedSlots": count, "flips": gifs, "size": list(sheet.size)}


def rel_storage(storage, p) -> str:
    from ..store import rel_path

    return rel_path(storage, p)
