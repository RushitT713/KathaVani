"""Mongo job queue — same semantics as server/src/jobs/queue.js (keep them in sync)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from pymongo import ReturnDocument
from pymongo.collection import Collection

STALE_AFTER = timedelta(minutes=2)


def now() -> datetime:
    return datetime.now(timezone.utc)


def _log(level: str, msg: str) -> dict:
    return {"at": now(), "level": level, "msg": msg}


def backoff_seconds(attempts: int) -> float:
    return min(300.0, 5.0 * 2 ** max(0, attempts - 1))


def claim_next(jobs: Collection, runner: str, worker_id: str) -> dict | None:
    t = now()
    return jobs.find_one_and_update(
        {"runner": runner, "status": "queued", "runAfter": {"$lte": t}},
        {
            "$set": {"status": "running", "startedAt": t, "heartbeatAt": t, "claimedBy": worker_id, "error": None, "updatedAt": t},
            "$inc": {"attempts": 1},
            "$push": {"log": _log("info", f"claimed by {worker_id}")},
        },
        sort=[("priority", -1), ("createdAt", 1)],
        return_document=ReturnDocument.AFTER,
    )


def heartbeat(jobs: Collection, job_id) -> dict | None:
    t = now()
    return jobs.find_one_and_update(
        {"_id": job_id, "status": "running"},
        {"$set": {"heartbeatAt": t, "updatedAt": t}},
        projection={"cancelRequested": 1, "status": 1},
        return_document=ReturnDocument.AFTER,
    )


def set_progress(jobs: Collection, job_id, progress: float, msg: str | None = None) -> None:
    t = now()
    update: dict[str, Any] = {"$set": {"progress": max(0, min(100, progress)), "heartbeatAt": t, "updatedAt": t}}
    if msg:
        update["$push"] = {"log": _log("info", msg)}
    jobs.update_one({"_id": job_id}, update)


def append_log(jobs: Collection, job_id, msg: str, level: str = "info") -> None:
    jobs.update_one({"_id": job_id}, {"$push": {"log": _log(level, msg)}})


def complete(jobs: Collection, job_id, result: Any = None) -> dict | None:
    t = now()
    return jobs.find_one_and_update(
        {"_id": job_id, "status": "running"},
        {
            "$set": {"status": "done", "result": result, "progress": 100, "finishedAt": t, "heartbeatAt": t, "updatedAt": t},
            "$push": {"log": _log("info", "done")},
        },
        return_document=ReturnDocument.AFTER,
    )


def fail(jobs: Collection, job_id, error: dict, retryable: bool = True, retry_after_s: float | None = None) -> dict | None:
    job = jobs.find_one({"_id": job_id})
    if not job:
        return None
    t = now()
    can_retry = retryable and not job.get("cancelRequested") and job.get("attempts", 0) < job.get("maxAttempts", 3)
    if can_retry:
        delay = retry_after_s if retry_after_s is not None else backoff_seconds(job.get("attempts", 0))
        update = {"status": "queued", "error": error, "runAfter": t + timedelta(seconds=delay), "claimedBy": None, "updatedAt": t}
    else:
        update = {"status": "cancelled" if job.get("cancelRequested") else "failed", "error": error, "finishedAt": t, "updatedAt": t}
    return jobs.find_one_and_update(
        {"_id": job_id, "status": "running"},
        {"$set": update, "$push": {"log": _log("error", f"{'retrying' if can_retry else 'failed'}: {error.get('message')}")}},
        return_document=ReturnDocument.AFTER,
    )


def mark_cancelled(jobs: Collection, job_id) -> dict | None:
    t = now()
    return jobs.find_one_and_update(
        {"_id": job_id, "status": "running"},
        {"$set": {"status": "cancelled", "finishedAt": t, "updatedAt": t}, "$push": {"log": _log("warn", "cancelled")}},
        return_document=ReturnDocument.AFTER,
    )


def requeue_stale(jobs: Collection, runner: str, stale_after: timedelta = STALE_AFTER) -> int:
    t = now()
    cutoff = t - stale_after
    stale = {"runner": runner, "status": "running", "$or": [{"heartbeatAt": {"$lt": cutoff}}, {"heartbeatAt": None}]}
    # A stale job whose cancel was requested is cancelled, not re-queued (mirrors server/src/jobs/queue.js).
    jobs.update_many(
        {**stale, "cancelRequested": True},
        {"$set": {"status": "cancelled", "finishedAt": t, "claimedBy": None, "updatedAt": t},
         "$push": {"log": _log("warn", "cancelled (runner stopped before it could stop the job)")}},
    )
    res = jobs.update_many(
        stale,
        {"$set": {"status": "queued", "runAfter": t, "claimedBy": None, "updatedAt": t}, "$push": {"log": _log("warn", "re-queued after stale heartbeat")}},
    )
    return res.modified_count


def enqueue(jobs: Collection, *, type: str, runner: str, payload: dict, project_id=None, priority: int = 0, max_attempts: int = 3) -> Any:
    """Insert a job (same fields and defaults as server/src/models/Job.js + jobs/queue.js enqueue)."""
    t = now()
    doc = {
        "projectId": project_id, "type": type, "runner": runner, "status": "queued", "priority": priority, "payload": payload,
        "result": None, "progress": 0, "log": [], "attempts": 0, "maxAttempts": max_attempts, "error": None, "runAfter": t,
        "cancelRequested": False, "claimedBy": None, "pausedUntil": None, "heartbeatAt": None, "startedAt": None, "finishedAt": None,
        "createdAt": t, "updatedAt": t,
    }
    return jobs.insert_one(doc).inserted_id
