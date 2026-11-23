"""Uploaded AI motion clip as a shot's picture layer (replaces the procedural ShotRenderer for that shot).

The clip is decoded by FFmpeg to rawvideo rgb24 at the output size: fps → 24, scaled to cover 16:9 and centre-cropped.
Fit to the shot duration D (clip length C, both seconds):
  C >= D  play at native speed, cut at D;
  C <  D  slow down to fit when the stretch is <= MAX_SLOW (speed >= 1/MAX_SLOW), else play at that slowest speed and
          hold the last frame for the rest.
Frames are read forward only (a new pipe is opened for a backward jump, e.g. a dissolve reading a neighbour).
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from .motion import FPS

MAX_SLOW = 1.5  # at most 1.5x slower (speed 0.667) before the last frame is held


def probe_duration(ffmpeg: str, path: Path) -> float:
    """Clip length in seconds from `ffmpeg -i` (no ffprobe needed)."""
    exe = shutil.which(ffmpeg) or ffmpeg
    out = subprocess.run([exe, "-hide_banner", "-nostdin", "-i", str(path)], capture_output=True, check=False, timeout=60)
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", (out.stderr or b"").decode("utf-8", "replace"))
    if not m:
        raise ValueError(f"{path.name}: not a readable video")
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def fit_plan(clip_sec: float, shot_sec: float) -> dict:
    """{speed, frames (source frames used), hold (bool), mode}: how the clip is stretched over the shot."""
    n = max(1, int(round(clip_sec * FPS)))
    if clip_sec >= shot_sec:
        return {"speed": 1.0, "frames": n, "hold": False, "mode": "trim" if clip_sec > shot_sec + 0.05 else "exact"}
    speed = max(clip_sec / shot_sec, 1 / MAX_SLOW)
    covered = n / speed / FPS
    return {"speed": round(speed, 4), "frames": n, "hold": covered < shot_sec - 0.05, "mode": "slow+hold" if covered < shot_sec - 0.05 else "slow"}


class ClipShot:
    """Same interface as ShotRenderer for Frames: .frame(t, gt, wall_rgb) -> PIL RGB image, .warnings, .close()."""

    def __init__(self, ffmpeg: str, path: Path, size: tuple[int, int], shot_sec: float, *, shot_id: str = ""):
        self.ffmpeg, self.path, self.size = ffmpeg, path, size
        self.W, self.H = size
        self.clip_sec = probe_duration(ffmpeg, path)
        self.plan = fit_plan(self.clip_sec, shot_sec)
        self.warnings: list[str] = []
        if self.clip_sec < shot_sec - 0.05:
            self.warnings.append(f"motion clip {self.clip_sec:.1f} s for a {shot_sec:.1f} s shot: {self.plan['mode']} (speed {self.plan['speed']:.2f})")
        self.proc: subprocess.Popen | None = None
        self.pos = -1  # index of the last frame read from the pipe
        self.last: np.ndarray | None = None
        self.eof = False

    def _open(self) -> None:
        self.close()
        exe = shutil.which(self.ffmpeg) or self.ffmpeg
        vf = f"fps={FPS},scale={self.W}:{self.H}:force_original_aspect_ratio=increase:flags=lanczos,crop={self.W}:{self.H}"
        self.proc = subprocess.Popen([exe, "-hide_banner", "-loglevel", "error", "-nostdin", "-i", str(self.path), "-an", "-vf", vf,
                                      "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=self.W * self.H * 3 * 2)
        self.pos, self.eof = -1, False

    def _read(self) -> np.ndarray | None:
        buf = self.proc.stdout.read(self.W * self.H * 3)
        if len(buf) < self.W * self.H * 3:
            return None
        return np.frombuffer(buf, np.uint8).reshape(self.H, self.W, 3)

    def source_frame(self, idx: int) -> np.ndarray:
        """Source frame `idx` (0-based, clamped to the last decoded frame)."""
        if self.proc is None or idx < self.pos:
            self._open()
        while self.pos < idx and not self.eof:
            arr = self._read()
            if arr is None:
                self.eof = True
                break
            self.pos += 1
            self.last = arr
        if self.last is None:
            raise RuntimeError(f"{self.path.name}: no video frames decoded")
        return self.last

    def frame(self, t: float, gt: float = 0.0, wall_rgb=None) -> Image.Image:
        idx = max(0, int(t * FPS * self.plan["speed"]))
        idx = min(idx, self.plan["frames"] - 1)
        return Image.fromarray(np.array(self.source_frame(idx)), "RGB")

    def close(self) -> None:
        if self.proc is not None:
            try:
                self.proc.stdout.close()
                self.proc.kill()
                self.proc.wait(timeout=5)
            except Exception:
                pass
            self.proc = None
