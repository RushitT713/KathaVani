"""audio.post {projectId, lineId, rawAssetId, hash}: trim + loudness-normalise one line take, store the WAV as an
Asset (role line-audio, durationSec) and fill LineAudio — guarded by (hash, rawAssetId) so a newer take that arrived
meanwhile is never overwritten. Shot durations are derived from LineAudio by the server (FR-23)."""

from __future__ import annotations

import hashlib
import re
import time
from datetime import datetime, timezone

from bson import ObjectId

from ..media.audio import process_line
from ..errors import TaskError
from ..store import abs_path, project_dir, rel_path


def audio_post(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    pid, line_id, raw_id, take_hash = ObjectId(payload["projectId"]), payload["lineId"], ObjectId(payload["rawAssetId"]), payload["hash"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", line_id):
        raise TaskError("bad_payload", f"Invalid line id {line_id!r}", retryable=False)
    la = db["lineaudios"].find_one({"projectId": pid, "lineId": line_id})
    if not la or la.get("hash") != take_hash or la.get("rawAssetId") != raw_id:
        return {"lineId": line_id, "skipped": "a newer take replaced this one"}
    raw = db["assets"].find_one({"_id": raw_id})
    if not raw:
        raise TaskError("missing_asset", f"Raw take {raw_id} not found", retryable=False)

    t0 = time.perf_counter()
    ctx.progress(20, f"{line_id}: trim + loudness")
    out_dir = project_dir(cfg.storage_dir, pid, "audio", "lines")
    wav, info = process_line(cfg.ffmpeg, abs_path(cfg.storage_dir, raw["path"]), out_dir / ".tmp")
    path = out_dir / f"{line_id}-{take_hash.replace(':', '')[:8]}-{int(time.time() * 1000)}.wav"
    path.write_bytes(wav)
    rms = info.pop("rms")
    post = {**info, "ms": int((time.perf_counter() - t0) * 1000)}
    asset_id = db["assets"].insert_one({
        "projectId": pid, "kind": "audio", "role": "line-audio", "path": rel_path(cfg.storage_dir, path), "mime": "audio/wav",
        "durationSec": info["durationSec"], "provider": "worker", "model": "kv_worker.audio.post", "prompt": None, "refs": [],
        "seed": None, "origin": raw.get("origin", "generated"), "hash": hashlib.sha1(wav).hexdigest(), "slot": f"line:{line_id}",
        "sourceAssetId": raw_id, "meta": {**post, "takeHash": take_hash}, "createdAt": datetime.now(timezone.utc),
    }).inserted_id
    r = db["lineaudios"].update_one(
        {"_id": la["_id"], "hash": take_hash, "rawAssetId": raw_id},
        {"$set": {"assetId": asset_id, "durationSec": info["durationSec"], "rms": rms, "post": post, "updatedAt": datetime.now(timezone.utc)}},
    )
    ctx.log(f"{line_id}: {info['rawSec']} s → {info['durationSec']} s ({post.get('mode')}, in {post.get('lufsIn', '?')} LUFS)")
    return {"lineId": line_id, "durationSec": info["durationSec"], "updated": r.modified_count == 1, "post": post}
