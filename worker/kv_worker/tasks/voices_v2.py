"""Voices v2 (Phase 3) worker task:

audio.align {projectId, rawAssetId, speakerId, lines:[{lineId, hash, words, start, end, repeated, missing}], model}
    One speaker's take (all its lines, one TTS request) + the aligner's times (Gemini text model) → each boundary snapped
    to a real pause → checks (short / long / repeated / missing, against the speaker's own pace) → one raw segment +
    LineAudio per line (hash = the line's take hash, so the per-line cache keeps working) → audio.post per line.
    Every flagged line gets ONE node voice.retry job (single-line TTS, only if the daily budget allows).
"""

from __future__ import annotations

import time
from datetime import datetime, timezone

from bson import ObjectId

from .. import queue
from ..errors import TaskError
from ..media.align import RETRY_FLAGS, align
from ..media.audio import SR, decode, wav_bytes
from ..store import abs_path, project_dir, rel_path
from .audio import LINE_ID, post_take


def _utc():
    return datetime.now(timezone.utc)


def audio_align(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    pid, raw_id = ObjectId(payload["projectId"]), ObjectId(payload["rawAssetId"])
    lines = payload.get("lines") or []
    if not lines or not all(LINE_ID.fullmatch(str(ln.get("lineId", ""))) for ln in lines):
        raise TaskError("bad_payload", "Invalid lines", retryable=False)
    raw = db["assets"].find_one({"_id": raw_id})
    if not raw:
        raise TaskError("missing_asset", f"Speaker take {raw_id} not found", retryable=False)
    ctx.progress(10, f"{payload.get('speakerId')}: snapping {len(lines)} line(s) to pauses")
    x = decode(cfg.ffmpeg, abs_path(cfg.storage_dir, raw["path"]))
    checked, info = align(x, lines)
    db["assets"].update_one({"_id": raw_id}, {"$set": {"meta.align": {**info, "model": payload.get("model"),
                                                                       "lines": [{k: c.get(k) for k in ("lineId", "start", "end", "flags", "ratio")} for c in checked]}}})
    out_dir = project_dir(cfg.storage_dir, pid, "audio", "lines", "raw")
    results, flagged = [], []
    speaker = payload.get("speakerId")
    for i, c in enumerate(checked):
        ctx.check_cancelled()
        checks = {"flags": c["flags"], "ratio": c["ratio"], "expectSec": c["expectSec"], "durationSec": c["durationSec"],
                  "cut": None if c["start"] is None else {"start": round(c["start"], 3), "end": round(c["end"], 3)},
                  "snapped": c.get("snapped") or [], "boundaryShift": c.get("boundaryShift", 0.0), "method": info["method"], "aligner": payload.get("model"), "recheck": False}
        if c["start"] is None:
            # nothing to cut: keep the line without a take, flagged missing
            db["lineaudios"].update_one({"projectId": pid, "lineId": c["lineId"]},
                                        {"$set": {"speakerId": speaker, "checks": checks, "retried": False, "updatedAt": _utc()},
                                         "$setOnInsert": {"note": None, "createdAt": _utc(), "approved": False}}, upsert=True)
            flagged.append(c["lineId"])
            results.append({"lineId": c["lineId"], "flags": c["flags"]})
            continue
        seg = wav_bytes(x[int(c["start"] * SR):int(c["end"] * SR)])
        path = out_dir / f"{c['lineId']}-{c['hash'][:8]}-a{int(time.time() * 1000)}.wav"
        out_dir.mkdir(parents=True, exist_ok=True)
        path.write_bytes(seg)
        seg_id = db["assets"].insert_one({
            "projectId": pid, "kind": "audio", "role": "line-raw", "path": rel_path(cfg.storage_dir, path), "mime": "audio/wav",
            "provider": "worker", "model": raw.get("model"), "prompt": None, "refs": [], "seed": None, "origin": "generated",
            "hash": c["hash"], "slot": f"line:{c['lineId']}", "sourceAssetId": raw_id,
            "meta": {"speakerAssetId": raw_id, "startSec": checks["cut"]["start"], "endSec": checks["cut"]["end"], "checks": checks}, "createdAt": _utc(),
        }).inserted_id
        db["lineaudios"].update_one(
            {"projectId": pid, "lineId": c["lineId"]},
            {"$set": {"speakerId": speaker, "hash": c["hash"], "rawAssetId": seg_id, "assetId": None, "durationSec": None, "rms": [], "post": None,
                      "origin": "generated", "approved": False, "checks": checks, "retried": False, "updatedAt": _utc()},
             "$setOnInsert": {"note": None, "createdAt": _utc()}},
            upsert=True,
        )
        db["projects"].update_one({"_id": pid}, {"$pull": {"stale.lines": c["lineId"]}})
        post = post_take(db, cfg, ctx, pid, c["lineId"], seg_id, c["hash"])
        results.append({"lineId": c["lineId"], "flags": c["flags"], "durationSec": post.get("durationSec")})
        if any(f in RETRY_FLAGS for f in c["flags"]):
            flagged.append(c["lineId"])
        ctx.progress(15 + 80 * (i + 1) / len(checked), f"{c['lineId']}: {c['durationSec']} s{' · ' + ', '.join(c['flags']) if c['flags'] else ''}")
    retries = [str(queue.enqueue(ctx.jobs, type="voice.retry", runner="node", project_id=pid, max_attempts=1,
                                 payload={"projectId": str(pid), "lineId": lid})) for lid in flagged]
    ctx.log(f"{speaker}: {len(checked)} line(s) aligned ({info['method']}, {info['snapped']} boundaries snapped); "
            f"flagged {', '.join(flagged) or 'none'}{'; retry queued' if flagged else ''}")
    return {"speakerId": speaker, "lines": results, "flagged": flagged, "retryJobs": retries, "info": info}
