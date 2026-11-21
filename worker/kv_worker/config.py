"""Worker config from worker/.env; relative paths resolve against worker/ (not the cwd)."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

WORKER_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = WORKER_DIR.parent

load_dotenv(WORKER_DIR / ".env")


def _env(name: str, default: str) -> str:
    value = os.environ.get(name, default)
    # Strip inline "# comments" (the .env.example style).
    return re.sub(r"\s+#.*$", "", value).strip() or default


def _path(name: str, default: str) -> Path:
    p = Path(_env(name, default))
    return p if p.is_absolute() else (WORKER_DIR / p).resolve()


@dataclass(frozen=True)
class Config:
    mongo_uri: str
    storage_dir: Path
    assets_dir: Path
    ffmpeg: str


def load_config() -> Config:
    return Config(
        mongo_uri=_env("MONGO_URI", "mongodb://127.0.0.1:27017/kathavani"),
        storage_dir=_path("STORAGE_DIR", "../storage"),
        assets_dir=_path("ASSETS_DIR", "../assets"),
        ffmpeg=_env("FFMPEG_PATH", "ffmpeg"),
    )
