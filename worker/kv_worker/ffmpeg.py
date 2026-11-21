"""FFmpeg discovery: version and the libass/harfbuzz flags needed for Gujarati subtitles."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path


def probe(ffmpeg: str = "ffmpeg") -> dict:
    exe = shutil.which(ffmpeg) or (ffmpeg if Path(ffmpeg).is_file() else None)
    if not exe:
        return {"found": False, "path": None}
    try:
        out = subprocess.run([exe, "-hide_banner", "-version"], capture_output=True, text=True, timeout=15, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        return {"found": False, "path": exe, "error": str(exc)}
    text = out.stdout or ""
    first = text.splitlines()[0] if text else ""
    version = first.split(" ")[2] if first.startswith("ffmpeg version") else first
    return {
        "found": out.returncode == 0,
        "path": exe,
        "version": version,
        "libass": "--enable-libass" in text,
        "harfbuzz": "--enable-libharfbuzz" in text,
        "nvenc": "--enable-nvenc" in text,
    }
