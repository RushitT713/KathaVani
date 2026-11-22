"""Typed task failure (kept outside runner.py so tasks can import it without a circular import)."""

from __future__ import annotations


class TaskError(Exception):
    """Raise from a task for a typed, optionally non-retryable failure."""

    def __init__(self, code: str, message: str, hint: str | None = None, retryable: bool = True):
        super().__init__(message)
        self.code, self.hint, self.retryable = code, hint, retryable
