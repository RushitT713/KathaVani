"""Line audio tasks (runner "py"):

audio.post  {projectId, lineId, rawAssetId, hash}            trim + loudness-normalise one line take
audio.split {projectId, groupAssetId, lines:[{lineId, speakerId, hash, expectSec}]}
            cut a grouped TTS take (several lines, one request) on silence into one raw segment per line, then post
            each; if the segment count or a segment's length doesn't fit the text, fall back to per-line voice.line
            jobs for this group only.

LineAudio updates are guarded by (hash, rawAssetId) so a newer take that arrived meanwhile is never overwritten.
Shot durations are derived from LineAudio by the server (FR-23).
"""

from __future__ import annotations

import hashlib
import re
import time
from datetime import datetime, timezone

from bson import ObjectId

from .. import queue
from ..errors import TaskError
from ..media.audio import decode, plan_cuts, process_line, wav_bytes
from ..store import abs_path, project_dir, rel_path

LINE_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")


def _utc():
    return datetime.now(timezone.utc)


def post_take(db, cfg, ctx, pid: ObjectId, line_id: str, raw_id: ObjectId, take_hash: str) -> dict:
    la = db["lineaudios"].find_one({"projectId": pid, "lineId": line_id})
    if not la or la.get("hash") != take_hash or la.get("rawAssetId") != raw_id:
        return {"lineId": line_id, "skipped": "a newer take replaced this one"}
    raw = db["assets"].find_one({"_id": raw_id})
    if not raw:
        raise TaskError("missing_asset", f"Raw take {raw_id} not found", retryable=False)
    t0 = time.perf_counter()
    out_dir = project_dir(cfg.storage_dir, pid, "audio", "lines")
    wav, info = process_line(cfg.ffmpeg, abs_path(cfg.storage_dir, raw["path"]), out_dir / ".tmp")
    path = out_dir / f"{line_id}-{take_hash.replace(':', '')[:8]}-{int(time.time() * 1000)}.wav"
    path.write_bytes(wav)
    rms = info.pop("rms")
    post = {**info, "ms": int((time.perf_counter() - t0) * 1000)}
    if (raw.get("meta") or {}).get("groupAssetId"):
        post["groupAssetId"] = str(raw["meta"]["groupAssetId"])
    asset_id = db["assets"].insert_one({
        "projectId": pid, "kind": "audio", "role": "line-audio", "path": rel_path(cfg.storage_dir, path), "mime": "audio/wav",
        "durationSec": info["durationSec"], "provider": "worker", "model": "kv_worker.audio.post", "prompt": None, "refs": [],
        "seed": None, "origin": raw.get("origin", "generated"), "hash": hashlib.sha1(wav).hexdigest(), "slot": f"line:{line_id}",
        "sourceAssetId": raw_id, "meta": {**post, "takeHash": take_hash}, "createdAt": _utc(),
    }).inserted_id
    r = db["lineaudios"].update_one(
        {"_id": la["_id"], "hash": take_hash, "rawAssetId": raw_id},
        {"$set": {"assetId": asset_id, "durationSec": info["durationSec"], "rms": rms, "post": post, "updatedAt": _utc()}},
    )
    checks = la.get("checks") or {}
    if r.modified_count == 1 and checks.get("recheck") and checks.get("expectSec"):
        # voices v2: a single-line retry is re-checked against the speaker's pace (the aligner's expected seconds)
        ratio = round(info["durationSec"] / float(checks["expectSec"]), 2)
        flags = ["short"] if ratio < 0.5 else ["long"] if ratio > 1.6 else []
        db["lineaudios"].update_one({"_id": la["_id"]}, {"$set": {"checks.flags": flags, "checks.ratio": ratio, "checks.recheck": False,
                                                                  "checks.flagsBefore": checks.get("flags", [])}})
    ctx.log(f"{line_id}: {info['rawSec']} s → {info['durationSec']} s ({post.get('mode')}, in {post.get('lufsIn', '?')} LUFS)")
    return {"lineId": line_id, "durationSec": info["durationSec"], "updated": r.modified_count == 1, "post": post}


def audio_post(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    line_id = payload["lineId"]
    if not LINE_ID.fullmatch(line_id):
        raise TaskError("bad_payload", f"Invalid line id {line_id!r}", retryable=False)
    ctx.progress(20, f"{line_id}: trim + loudness")
    return post_take(db, cfg, ctx, ObjectId(payload["projectId"]), line_id, ObjectId(payload["rawAssetId"]), payload["hash"])


def audio_split(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    pid, group_id, lines = ObjectId(payload["projectId"]), ObjectId(payload["groupAssetId"]), payload["lines"]
    if not lines or not all(LINE_ID.fullmatch(str(l.get("lineId", ""))) for l in lines):
        raise TaskError("bad_payload", "Invalid lines", retryable=False)
    group = db["assets"].find_one({"_id": group_id})
    if not group:
        raise TaskError("missing_asset", f"Group take {group_id} not found", retryable=False)
    x = decode(cfg.ffmpeg, abs_path(cfg.storage_dir, group["path"]))
    segments, info = plan_cuts(x, [float(l["expectSec"]) for l in lines])
    db["assets"].update_one({"_id": group_id}, {"$set": {"meta.split": {**info, "ok": segments is not None}}})

    if segments is None:
        # Fallback: per-line requests for this group only (each line keeps its own hash/cache).
        jobs = [queue.enqueue(ctx.jobs, type="voice.line", runner="node", project_id=pid, max_attempts=3,
                              payload={"projectId": str(pid), "lineId": l["lineId"], "batchId": payload.get("batchId"), "fallbackFrom": str(group_id)})
                for l in lines]
        ctx.log(f"split mismatch ({info.get('reason')}); queued {len(jobs)} per-line request(s)", "warn")
        return {"split": False, "reason": info.get("reason"), "fallbackJobs": [str(j) for j in jobs], "info": info}

    out_dir = project_dir(cfg.storage_dir, pid, "audio", "lines", "raw")
    done = []
    for i, (l, (a, b)) in enumerate(zip(lines, segments)):
        ctx.check_cancelled()
        seg = wav_bytes(x[a:b])
        path = out_dir / f"{l['lineId']}-{l['hash'][:8]}-g{int(time.time() * 1000)}.wav"
        path.write_bytes(seg)
        raw_id = db["assets"].insert_one({
            "projectId": pid, "kind": "audio", "role": "line-raw", "path": rel_path(cfg.storage_dir, path), "mime": "audio/wav",
            "provider": "worker", "model": group.get("model"), "prompt": None, "refs": [], "seed": None, "origin": "generated",
            "hash": l["hash"], "slot": f"line:{l['lineId']}", "sourceAssetId": group_id,
            "meta": {"groupAssetId": group_id, "segment": i, "of": len(lines), "startSec": round(a / 24000, 3), "endSec": round(b / 24000, 3)},
            "createdAt": _utc(),
        }).inserted_id
        db["lineaudios"].update_one(
            {"projectId": pid, "lineId": l["lineId"]},
            {"$set": {"speakerId": l["speakerId"], "hash": l["hash"], "rawAssetId": raw_id, "assetId": None, "durationSec": None, "rms": [], "post": None,
                      "origin": "generated", "approved": False, "updatedAt": _utc()},
             "$setOnInsert": {"note": None, "createdAt": _utc()}},
            upsert=True,
        )
        db["projects"].update_one({"_id": pid}, {"$pull": {"stale.lines": l["lineId"]}})
        ctx.progress(10 + 85 * (i + 1) / len(lines), f"{l['lineId']}: segment {i + 1}/{len(lines)}")
        done.append(post_take(db, cfg, ctx, pid, l["lineId"], raw_id, l["hash"]))
    ctx.log(f"split {len(lines)} lines from one request; ratios {info.get('ratios')}")
    return {"split": True, "lines": [d["lineId"] for d in done], "info": info}
