"""Dummy job used by the smoke test: proves the py worker claims, reports progress and completes."""

import time


def dev_echo(payload: dict, ctx) -> dict:
    ctx.progress(50, "echoing")
    time.sleep(0.2)
    ctx.check_cancelled()
    return {"echo": payload, "handledBy": "py"}
