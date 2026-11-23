"""Storyboard tasks (runner "py", M3):

media.keyframe         {projectId, shotId}  composite the shot's first frame (FR-24) → Asset role keyframe → shot.frameAssetId
media.clean_frame      {projectId, shotId}  the key frame WITHOUT border/subtitles (input for an external image-to-video tool) → Asset role keyframe-clean → shot.cleanFrameAssetId
media.storyboard_sheet {projectId, name?}   every shot's key frame + its subtitle line → review/<name>.png

Gujarati is never drawn with Pillow (no RAQM): the sheet's subtitles are burned in by one FFmpeg ASS pass.
"""

from __future__ import annotations

import os
import re
import time
from pathlib import Path

from bson import ObjectId
from PIL import Image, ImageDraw

from ..errors import TaskError
from ..ffmpeg import run
from ..media.composite import Item, compose_frame, inputs_hash
from ..media.contact_sheet import font
from ..media.heights import LENGTH_DIV, is_length, load_heights
from ..media.plate import MOODS, plate_colours, trim_frame
from ..store import load_asset_image, project_dir, rel_path, save_image_asset

# Behaviour → the frame shown on the key frame (the first frame of its motion; PROMPTS §3.8 / server poses.js).
FIRST_FRAME = {"talk": "talk_a", "laugh": "laugh_a", "bite": "bite_a", "walk_in": "walk_a", "walk_out": "walk_a", "swim": "swim_a", "sink": "swim_a", "tremble": "scared"}


# Same rule as server lib/shotplanChecks.js isAquatic.
AQUATIC = re.compile(r"crocodile|fish|turtle|frog|water|river|swim", re.I)
ON_LAND = {"walk_in", "walk_out", "hop"}  # an aquatic character doing these is on the bank, not in the water


def is_aquatic(ch: dict) -> bool:
    return (ch.get("heightKey") or "").endswith("Length") or bool(AQUATIC.search(f"{ch.get('key', '')} {ch.get('visualDescription') or ''}"))


def in_river(loc: dict, ch: dict, entry: dict) -> bool:
    """M3 review: an aquatic character in a river location sits IN the river band (swim, talk, bite, idle...)."""
    return loc.get("band") == "river" and is_aquatic(ch) and (entry.get("behavior") or "idle") not in ON_LAND


def key_pose(entry: dict) -> str:
    b = entry.get("behavior") or "idle"
    return FIRST_FRAME.get(b) or entry.get("pose") or "talk_a"


def project_heights(cfg, project: dict, characters: list[dict], props: list[dict]) -> dict:
    """Same merge as server lib/heights.js effectiveHeights: table → cast relHeight for new keys → project overrides."""
    table = load_heights(cfg.assets_dir / "style" / "warli-heights.json")
    for d in [*characters, *props]:
        k, v = d.get("heightKey"), d.get("relHeight")
        if k and isinstance(v, (int, float)) and k not in table["values"]:
            table["values"][k] = float(v)
    over = project.get("heights") or {}
    for k, v in over.items():
        if k != "groundLine" and isinstance(v, (int, float)) and v > 0:
            table["values"][k] = float(v)
    if isinstance(over.get("groundLine"), (int, float)):
        table["groundLine"] = float(over["groundLine"])
    return table


def location_tallest(db, shot: dict, characters: dict, table: dict) -> str | None:
    """The one character scale per location: height key of the tallest cast member over ALL the shots at the location
    (standing height; a *Length key counts length / LENGTH_DIV, like tallest_key)."""
    keys = {c.get("characterKey") for s in db["shots"].find({"projectId": shot["projectId"], "archived": False, "locationKey": shot["locationKey"]}) for c in s.get("cast") or []}
    hk = {(characters[k].get("heightKey") or k) for k in keys if k in characters}
    hk = {k for k in hk if k in table["values"]}
    return max(hk, key=lambda k: table["values"][k] / LENGTH_DIV if is_length(k) else table["values"][k]) if hk else None


def build_scene(db, storage, cfg, shot: dict):
    """Load everything one shot needs → (items, plate, table, sources, warnings, ref_tallest)."""
    pid = shot["projectId"]
    project = db["projects"].find_one({"_id": pid}) or {}
    characters = {c["key"]: c for c in db["characters"].find({"projectId": pid})}
    props = {p["key"]: p for p in db["props"].find({"projectId": pid})}
    table = project_heights(cfg, project, list(characters.values()), list(props.values()))
    loc = db["locations"].find_one({"projectId": pid, "key": shot["locationKey"]}) or {}
    pl = loc.get("plate") or {}
    sources, warnings, items = {}, [], []

    plate = None
    if pl.get("paintAssetId") and pl.get("textureAssetId") and (pl.get("groundLine") or {}).get("y"):
        _, paint = load_asset_image(db, storage, pl["paintAssetId"])
        _, tex = load_asset_image(db, storage, pl["textureAssetId"])
        plate = {"paint": paint.convert("RGBA"), "texture": tex.convert("L"), "groundY": float(pl["groundLine"]["y"]), "band": pl.get("band")}
        sources["plate"] = [str(pl["paintAssetId"]), str(pl["textureAssetId"])]
        src_id = (pl.get("processing") or {}).get("sourceAssetId") or pl.get("assetId")
        if src_id:  # the original set image: rendered as is (day) or recoloured whole (drama/night), never re-assembled
            _, src = load_asset_image(db, storage, src_id)
            src = trim_frame(src.convert("RGB"), pl.get("frame") or {})
            if src.size != plate["paint"].size:
                src = src.resize(plate["paint"].size, Image.LANCZOS)
            plate["source"] = src
            plate["colours"] = plate_colours(src, plate["paint"])  # (paint/texture derive from it: same inputs hash)
    else:
        warnings.append(f"location {shot['locationKey']}: no plate split; plain mood wall used")

    painted = set(loc.get("painted") or [])  # landmarks already painted into the location's set: never placed on top
    for p in shot.get("props") or []:
        if p.get("propKey") in painted:
            continue
        prop = props.get(p.get("propKey"))
        cid = ((prop or {}).get("image") or {}).get("cutoutAssetId")
        if not cid:
            warnings.append(f"prop {p.get('propKey')}: no cut-out")
            continue
        _, cut = load_asset_image(db, storage, cid)
        cut = cut.convert("RGBA")
        sources[f"prop:{prop['key']}"] = str(cid)
        off = p.get("offset") or {}
        items.append(Item(kind="prop", key=prop["key"], height_key=prop.get("heightKey") or "human", cut=cut, ref_size=cut.size,
                          anchor=p.get("anchor") or "center", z=float(p.get("z") or 0), offset=(float(off.get("x") or 0), float(off.get("y") or 0))))

    for c in shot.get("cast") or []:
        ch = characters.get(c.get("characterKey"))
        if not ch:
            warnings.append(f"cast {c.get('characterKey')}: unknown character")
            continue
        poses = {p["name"]: p for p in ch.get("poses", []) if p.get("cutoutAssetId")}
        name = key_pose(c)
        if name not in poses:
            warnings.append(f"{ch['key']}: no cut-out for {name}; using talk_a")
            name = "talk_a" if "talk_a" in poses else next(iter(poses), None)
        if not name:
            warnings.append(f"{ch['key']}: no cut-outs at all")
            continue
        _, cut = load_asset_image(db, storage, poses[name]["cutoutAssetId"])
        cut = cut.convert("RGBA")
        ref = cut.size
        if "talk_a" in poses and name != "talk_a":
            _, ref_img = load_asset_image(db, storage, poses["talk_a"]["cutoutAssetId"])
            ref = ref_img.size
        sources[f"char:{ch['key']}:{name}"] = str(poses[name]["cutoutAssetId"])
        off = c.get("offset") or {}
        items.append(Item(kind="cast", key=ch["key"], height_key=ch.get("heightKey") or ch["key"], cut=cut, ref_size=ref, frame=name,
                          anchor=c.get("anchor") or "center", facing=c.get("facing") or "right", z=float(c.get("z") or 0),
                          offset=(float(off.get("x") or 0), float(off.get("y") or 0)), behavior=c.get("behavior"), on=c.get("on"),
                          river=in_river(loc, ch, c)))
    return project, items, plate, table, sources, warnings, location_tallest(db, shot, characters, table)


def media_keyframe(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    storage = cfg.storage_dir
    pid = ObjectId(payload["projectId"])
    shot = db["shots"].find_one({"projectId": pid, "archived": False, "shotId": payload["shotId"]})
    if not shot:
        return {"skipped": "shot not found (re-planned?)"}
    t0 = time.perf_counter()
    project, items, plate, table, sources, warnings, ref = build_scene(db, storage, cfg, shot)
    accent = (project.get("style") or {}).get("accent")
    h = inputs_hash(shot, sources, table, accent, ref)
    border_path = cfg.assets_dir / "style" / "warli-border.png"
    border = Image.open(border_path).convert("RGBA") if border_path.is_file() else None
    if border is None:
        warnings.append("border asset missing")
    mood = MOODS.get(shot.get("mood") or "day", MOODS["day"])
    frame, info = compose_frame(items=items, table=table, shot_size=shot.get("shotSize") or "wide", mood_rgb=mood,
                                camera=shot.get("camera"), plate=plate, border=border, purpose=shot.get("purpose"), ref_tallest=ref)
    meta = {"inputsHash": h, "mood": shot.get("mood"), "staging": info["staging"], "placements": info["placements"], "plate": info["plate"],
            "tallest": info["tallest"], "camera": info["camera"], "warnings": warnings, "ms": int((time.perf_counter() - t0) * 1000)}
    aid = save_image_asset(db, storage, pid, ["frames"], f"{shot['shotId']}-key-{int(time.time() * 1000)}.png", frame,
                           role="keyframe", slot=f"shot:{shot['shotId']}", meta=meta)
    # Only attach the frame if the shot was not edited while composing (a queued job will redo it otherwise).
    now = db["shots"].find_one({"_id": shot["_id"]}) or {}
    _, _, _, table2, sources2, _, ref2 = build_scene(db, storage, cfg, now) if now else (None,) * 7
    current = bool(now) and inputs_hash(now, sources2, table2, accent, ref2) == h
    if current:
        db["shots"].update_one({"_id": shot["_id"]}, {"$set": {"frameAssetId": aid, "stale": False}})
    for w in warnings:
        ctx.log(w, "warn")
    return {"shotId": shot["shotId"], "assetId": str(aid), "attached": current, "staging": info["staging"], "warnings": warnings, "ms": meta["ms"]}


def media_clean_frame(payload: dict, ctx) -> dict:
    """Same composition as the key frame (same placements, camera start, mood) with no border: the picture a motion
    clip is generated from. Subtitles are never part of a key frame."""
    db, cfg = ctx.jobs.database, ctx.config
    pid = ObjectId(payload["projectId"])
    shot = db["shots"].find_one({"projectId": pid, "archived": False, "shotId": payload["shotId"]})
    if not shot:
        return {"skipped": "shot not found (re-planned?)"}
    _project, items, plate, table, _sources, warnings, ref = build_scene(db, cfg.storage_dir, cfg, shot)
    mood = MOODS.get(shot.get("mood") or "day", MOODS["day"])
    frame, info = compose_frame(items=items, table=table, shot_size=shot.get("shotSize") or "wide", mood_rgb=mood,
                                camera=shot.get("camera"), plate=plate, border=None, purpose=shot.get("purpose"), ref_tallest=ref)
    for_frame = shot.get("frameAssetId")
    aid = save_image_asset(db, cfg.storage_dir, pid, ["frames"], f"{shot['shotId']}-clean-{int(time.time() * 1000)}.png", frame.convert("RGB"),
                           role="keyframe-clean", slot=f"shot:{shot['shotId']}:clean", meta={"forFrameAssetId": str(for_frame) if for_frame else None, "staging": info["staging"], "warnings": warnings})
    db["shots"].update_one({"_id": shot["_id"]}, {"$set": {"cleanFrameAssetId": aid}})
    return {"shotId": shot["shotId"], "assetId": str(aid)}


# ── Storyboard review sheet ─────────────────────────────────────────────────────────────────────────────────────────
COLS, TW, TH, CAP, SUB, GAP = 4, 440, 248, 24, 74, 16
BG, INK, MUTED, ACCENT = (250, 245, 234), (40, 30, 20), (110, 90, 70), (169, 52, 43)


def _wrap(text: str, width: int = 30) -> list[str]:
    lines, cur = [], ""
    for w in text.split():
        if cur and len(cur) + 1 + len(w) > width:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    return lines + ([cur] if cur else [])


def _ass_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("{", "(").replace("}", ")")


def media_storyboard_sheet(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    storage = cfg.storage_dir
    pid = ObjectId(payload["projectId"])
    project = db["projects"].find_one({"_id": pid}) or {}
    lines = {l["id"]: l for b in (project.get("screenplay") or {}).get("beats", []) for l in b.get("lines", [])}
    shots = list(db["shots"].find({"projectId": pid, "archived": False}).sort("order", 1))
    if not shots:
        raise TaskError("no_shots", "The project has no shots.", retryable=False)
    rows = -(-len(shots) // COLS)
    head = 96
    cell_h = TH + CAP + SUB + GAP
    sheet = Image.new("RGB", (COLS * (TW + GAP) + GAP, head + rows * cell_h), BG)
    d = ImageDraw.Draw(sheet)
    total = sum((s.get("durationSec") or s.get("plannedSeconds") or 0) for s in shots)
    title = (project.get("title") or {}).get("en") or str(pid)
    d.text((GAP, 14), f"Kathavani M3 storyboard - {title}", fill=INK, font=font(30, True))
    est = any(s.get("durationSec") is None for s in shots)
    d.text((GAP, 56), f"{len(shots)} shots · {total:.1f} s{' (some estimated: not voiced yet)' if est else ''} · key frame = first frame, subtitle = the shot's lines", fill=MUTED, font=font(15))
    events, missing = [], 0
    for i, s in enumerate(shots):
        x, y = GAP + (i % COLS) * (TW + GAP), head + (i // COLS) * cell_h
        frame = None
        if s.get("frameAssetId"):
            _, frame = load_asset_image(db, storage, s["frameAssetId"])
        if frame is None:
            missing += 1
            d.rectangle([x, y, x + TW, y + TH], outline=ACCENT, width=2)
            d.text((x + 12, y + TH // 2 - 8), "no key frame yet", fill=ACCENT, font=font(16, True))
        else:
            sheet.paste(frame.convert("RGB").resize((TW, TH), Image.LANCZOS), (x, y))
        if s.get("stale"):
            d.text((x + 8, y + 6), "STALE", fill=ACCENT, font=font(14, True))
        speakers = sorted({lines[l]["speakerId"] for l in s.get("lineIds", []) if l in lines})
        dur = s.get("durationSec")
        push = f" · push→{s.get('shotSize')}" if s.get("shotSize") != "wide" and (s.get("camera") or {}).get("move") == "push-in" else ""
        cap = f"{s['shotId']} · {s.get('purpose')} · {s.get('mood')}{push} · {', '.join(speakers) or 'no line'} · {(dur if dur is not None else s.get('plannedSeconds') or 0):.1f} s{'' if dur is not None else ' est.'}"
        d.text((x, y + TH + 4), cap, fill=INK, font=font(14, True))
        text = " / ".join(lines[l]["text"] for l in s.get("lineIds", []) if l in lines)
        if text:
            wrapped = _wrap(text)[:3]
            body = "\\N".join(_ass_escape(w) for w in wrapped)
            events.append(f"Dialogue: 0,0:00:00.00,0:00:01.00,Sub,,0,0,0,,{{\\an8\\pos({x + TW // 2},{y + TH + CAP + 2})}}{body}")

    review = project_dir(storage, pid, "review")
    stem = "".join(ch for ch in (payload.get("name") or "m3-storyboard") if ch.isalnum() or ch in "-_")
    base_png, ass_path, out = review / f"{stem}-base.png", review / f"{stem}.ass", review / f"{stem}.png"
    sheet.save(base_png)
    ass = (
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 2\n"
        f"PlayResX: {sheet.width}\nPlayResY: {sheet.height}\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Sub,Noto Sans Gujarati,20,&H00142840,&H00142840,&H00EAF5FA,&H00EAF5FA,0,0,0,0,100,100,0,0,1,0,0,8,0,0,0,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + "\n".join(events) + "\n"
    )
    ass_path.write_text(ass, encoding="utf-8")
    fonts = os.path.relpath(cfg.assets_dir / "fonts", review).replace("\\", "/")
    run(cfg.ffmpeg, ["-i", base_png.name, "-vf", f"ass={ass_path.name}:fontsdir={fonts}", "-frames:v", "1", "-update", "1", out.name], cwd=review)
    base_png.unlink(missing_ok=True)
    return {"sheet": rel_path(storage, out), "shots": len(shots), "missingFrames": missing, "totalSec": round(total, 1), "estimated": est, "size": list(sheet.size)}
