from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from kv_worker import queue


def make_job(jobs, runner="py", priority=0, max_attempts=3, **extra):
    t = queue.now()
    doc = {
        "type": "dev.echo", "runner": runner, "status": "queued", "priority": priority, "payload": {}, "result": None,
        "progress": 0, "log": [], "attempts": 0, "maxAttempts": max_attempts, "error": None, "runAfter": t,
        "cancelRequested": False, "claimedBy": None, "heartbeatAt": None, "createdAt": t, "updatedAt": t, **extra,
    }
    return jobs.insert_one(doc).inserted_id


def test_claim_respects_runner_and_priority(jobs):
    make_job(jobs, runner="node")
    low = make_job(jobs, priority=0)
    high = make_job(jobs, priority=9)
    first = queue.claim_next(jobs, "py", "w")
    assert first["_id"] == high and first["status"] == "running" and first["attempts"] == 1
    assert queue.claim_next(jobs, "py", "w")["_id"] == low
    assert queue.claim_next(jobs, "py", "w") is None


def test_concurrent_claims_are_exclusive(jobs):
    for _ in range(5):
        make_job(jobs)
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda i: queue.claim_next(jobs, "py", f"w{i}"), range(12)))
    ids = [r["_id"] for r in results if r]
    assert len(ids) == 5 and len(set(ids)) == 5


def test_fail_retries_then_fails(jobs):
    jid = make_job(jobs, max_attempts=2)
    queue.claim_next(jobs, "py", "w")
    retried = queue.fail(jobs, jid, {"code": "x", "message": "boom"})
    assert retried["status"] == "queued" and retried["runAfter"] > queue.now()
    assert queue.claim_next(jobs, "py", "w") is None
    jobs.update_one({"_id": jid}, {"$set": {"runAfter": queue.now() - timedelta(seconds=1)}})
    queue.claim_next(jobs, "py", "w")
    failed = queue.fail(jobs, jid, {"code": "x", "message": "boom again"})
    assert failed["status"] == "failed" and failed["error"]["message"] == "boom again"


def test_non_retryable_fails_immediately(jobs):
    jid = make_job(jobs, max_attempts=5)
    queue.claim_next(jobs, "py", "w")
    assert queue.fail(jobs, jid, {"code": "bad", "message": "no"}, retryable=False)["status"] == "failed"


def test_complete_and_cancel(jobs):
    jid = make_job(jobs)
    queue.claim_next(jobs, "py", "w")
    done = queue.complete(jobs, jid, {"ok": 1})
    assert done["status"] == "done" and done["result"] == {"ok": 1} and done["progress"] == 100

    jid2 = make_job(jobs)
    queue.claim_next(jobs, "py", "w")
    assert queue.mark_cancelled(jobs, jid2)["status"] == "cancelled"


def test_requeue_stale_only_old_heartbeats_for_runner(jobs):
    old = queue.now() - timedelta(minutes=10)
    stale = make_job(jobs, status="running", heartbeatAt=old)
    fresh = make_job(jobs, status="running", heartbeatAt=queue.now())
    other = make_job(jobs, runner="node", status="running", heartbeatAt=old)
    assert queue.requeue_stale(jobs, "py") == 1
    assert jobs.find_one({"_id": stale})["status"] == "queued"
    assert jobs.find_one({"_id": fresh})["status"] == "running"
    assert jobs.find_one({"_id": other})["status"] == "running"


def test_requeue_stale_cancels_cancel_requested_jobs(jobs):
    old = queue.now() - timedelta(minutes=10)
    make_job(jobs, status="running", heartbeatAt=old, cancelRequested=True)
    assert queue.requeue_stale(jobs, "py") == 0
    assert jobs.find_one({})["status"] == "cancelled"
