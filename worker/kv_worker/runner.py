"""Poll loop for runner="py" jobs, with job + runner heartbeats and cancellation checks."""

from __future__ import annotations

import os
import signal
import socket
import threading
import time
import traceback

from pymongo import MongoClient

from . import queue
from .config import load_config
from .ffmpeg import probe
from .tasks import TASKS

POLL_S = 1.0
HEARTBEAT_S = 15.0
STALE_SWEEP_S = 60.0


class JobCancelled(Exception):
    pass


class TaskError(Exception):
    """Raise from a task for a typed, optionally non-retryable failure."""

    def __init__(self, code: str, message: str, hint: str | None = None, retryable: bool = True):
        super().__init__(message)
        self.code, self.hint, self.retryable = code, hint, retryable


class JobContext:
    def __init__(self, jobs, job, cfg):
        self.jobs, self.job, self.config = jobs, job, cfg
        self.cancelled = threading.Event()

    def progress(self, pct: float, msg: str | None = None) -> None:
        queue.set_progress(self.jobs, self.job["_id"], pct, msg)

    def log(self, msg: str, level: str = "info") -> None:
        queue.append_log(self.jobs, self.job["_id"], msg, level)

    def check_cancelled(self) -> None:
        if self.cancelled.is_set():
            raise JobCancelled()
        doc = queue.heartbeat(self.jobs, self.job["_id"])
        if doc and doc.get("cancelRequested"):
            raise JobCancelled()


class Worker:
    def __init__(self):
        self.cfg = load_config()
        self.client = MongoClient(self.cfg.mongo_uri, tz_aware=True, serverSelectionTimeoutMS=5000)
        self.db = self.client.get_default_database()
        self.jobs = self.db["jobs"]
        self.runners = self.db["runners"]
        self.id = f"py-{socket.gethostname()}-{os.getpid()}"
        self.stop = threading.Event()
        self.ffmpeg = probe(self.cfg.ffmpeg)

    def beat(self) -> None:
        t = queue.now()
        self.runners.update_one(
            {"_id": "py"},
            {"$set": {"pid": os.getpid(), "host": socket.gethostname(), "lastSeen": t, "info": {"ffmpeg": self.ffmpeg}}, "$setOnInsert": {"startedAt": t}},
            upsert=True,
        )

    def _background(self) -> None:
        last_sweep = 0.0
        while not self.stop.wait(HEARTBEAT_S):
            try:
                self.beat()
                if time.monotonic() - last_sweep > STALE_SWEEP_S:
                    queue.requeue_stale(self.jobs, "py")
                    last_sweep = time.monotonic()
            except Exception as exc:  # keep heartbeating through transient Mongo errors
                print(f"[worker] heartbeat failed: {exc}", flush=True)

    def run_job(self, job: dict) -> None:
        task = TASKS.get(job["type"])
        if task is None:
            queue.fail(self.jobs, job["_id"], {"code": "unknown_job_type", "message": f"No py task for {job['type']}"}, retryable=False)
            return
        ctx = JobContext(self.jobs, job, self.cfg)
        done = threading.Event()

        def job_heartbeat():
            while not done.wait(HEARTBEAT_S):
                doc = queue.heartbeat(self.jobs, job["_id"])
                if doc and doc.get("cancelRequested"):
                    ctx.cancelled.set()

        hb = threading.Thread(target=job_heartbeat, daemon=True)
        hb.start()
        try:
            result = task(job.get("payload") or {}, ctx)
            queue.complete(self.jobs, job["_id"], result)
        except JobCancelled:
            queue.mark_cancelled(self.jobs, job["_id"])
        except TaskError as exc:
            queue.fail(self.jobs, job["_id"], {"code": exc.code, "message": str(exc), "hint": exc.hint}, retryable=exc.retryable)
        except Exception as exc:
            traceback.print_exc()
            queue.fail(self.jobs, job["_id"], {"code": "task_error", "message": f"{type(exc).__name__}: {exc}"})
        finally:
            done.set()

    def run(self) -> None:
        self.client.admin.command("ping")
        n = queue.requeue_stale(self.jobs, "py")
        if n:
            print(f"[worker] re-queued {n} stale py job(s)", flush=True)
        self.beat()
        ff = self.ffmpeg
        print(f"[worker] {self.id} started · ffmpeg {ff.get('version', 'NOT FOUND')} libass={ff.get('libass')} harfbuzz={ff.get('harfbuzz')}", flush=True)
        threading.Thread(target=self._background, daemon=True).start()
        while not self.stop.is_set():
            try:
                job = queue.claim_next(self.jobs, "py", self.id)
            except Exception as exc:
                print(f"[worker] claim failed: {exc}", flush=True)
                job = None
            if job:
                self.run_job(job)
            else:
                self.stop.wait(POLL_S)
        print("[worker] stopped", flush=True)


def main() -> None:
    worker = Worker()
    signal.signal(signal.SIGINT, lambda *_: worker.stop.set())
    signal.signal(signal.SIGTERM, lambda *_: worker.stop.set())
    worker.run()
