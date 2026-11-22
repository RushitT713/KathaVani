"""Line audio post (PROMPTS §4, PRD FR-22): decode → trim leading/trailing silence (-48 dBFS) → per-line loudness
normalise (FFmpeg loudnorm, two passes) → duration + RMS envelope per 24 fps frame (talk swaps, bob, sound arc).

Every take is mono 24 kHz s16 WAV after this step, whatever came in (Gemini WAV, or an uploaded MP3/M4A).
"""

from __future__ import annotations

import io
import json
import math
import re
import wave
from pathlib import Path

import numpy as np

from ..ffmpeg import run

SR = 24_000
FPS = 24
SILENCE_DB = -48.0
WIN_MS, PAD_MS = 10, 80
TARGET_LUFS, TARGET_TP, TARGET_LRA = -16.0, -1.5, 11.0  # per line; M4 masters the mix to -14 LUFS / -1 dBTP
MIN_LOUDNORM_SEC = 0.6  # loudnorm's integrated measure needs > 400 ms of gated audio


def decode(ffmpeg: str, path: Path) -> np.ndarray:
    """Any audio file → float32 mono 24 kHz in [-1, 1]."""
    out = run(ffmpeg, ["-i", str(path), "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "pipe:1"])
    return np.frombuffer(out.stdout, np.float32).copy()


def wav_bytes(x: np.ndarray, sr: int = SR) -> bytes:
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
    return buf.getvalue()


def dbfs(v: float) -> float:
    return 20 * math.log10(max(v, 1e-9))


def trim_silence(x: np.ndarray, sr: int = SR, thresh_db: float = SILENCE_DB, pad_ms: int = PAD_MS) -> tuple[np.ndarray, int, int]:
    """Cut leading/trailing windows whose RMS is below `thresh_db` (dBFS), keeping `pad_ms` around the speech.
    Returns (trimmed, samples cut at the start, samples cut at the end). All-silent input is returned unchanged."""
    win = max(1, sr * WIN_MS // 1000)
    n = len(x) // win
    if n == 0:
        return x, 0, 0
    frames = x[: n * win].reshape(n, win)
    loud = np.nonzero(np.sqrt((frames ** 2).mean(axis=1)) >= 10 ** (thresh_db / 20))[0]
    if not loud.size:
        return x, 0, 0
    pad = sr * pad_ms // 1000
    start = max(0, loud[0] * win - pad)
    end = min(len(x), (loud[-1] + 1) * win + pad)
    return x[start:end], int(start), int(len(x) - end)


def _loudnorm_measure(ffmpeg: str, src: Path) -> dict:
    out = run(ffmpeg, ["-i", str(src), "-af", f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA={TARGET_LRA}:print_format=json", "-f", "null", "-"])
    err = (out.stderr or b"").decode("utf-8", "replace")
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", err, re.S)
    if not m:
        raise RuntimeError("loudnorm printed no measurement")
    return json.loads(m.group(0))


def loudness_normalise(ffmpeg: str, x: np.ndarray, tmp_dir: Path) -> tuple[np.ndarray, dict]:
    """Two-pass loudnorm (linear) to TARGET_LUFS; very short or silent takes get a peak normalise to -3 dBFS."""
    tmp_dir.mkdir(parents=True, exist_ok=True)
    src, dst = tmp_dir / "post-in.wav", tmp_dir / "post-out.wav"
    src.write_bytes(wav_bytes(x))
    info: dict = {"peakInDb": round(dbfs(float(np.abs(x).max(initial=0))), 2)}
    try:
        if len(x) / SR < MIN_LOUDNORM_SEC:
            raise ValueError("too short for an integrated loudness measure")
        m = _loudnorm_measure(ffmpeg, src)
        if not np.isfinite(float(m["input_i"])):
            raise ValueError("silent take")
        af = (
            f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA={TARGET_LRA}:linear=true:"
            f"measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:"
            f"measured_thresh={m['input_thresh']}:offset={m['target_offset']}"
        )
        run(ffmpeg, ["-i", str(src), "-af", af, "-ar", str(SR), "-ac", "1", "-c:a", "pcm_s16le", str(dst)])
        y = decode(ffmpeg, dst)
        info.update({"mode": "loudnorm", "lufsIn": float(m["input_i"]), "tpIn": float(m["input_tp"]), "lufsTarget": TARGET_LUFS})
    except (ValueError, RuntimeError) as exc:
        peak = float(np.abs(x).max(initial=0))
        y = x * (10 ** (-3 / 20) / peak) if peak > 0 else x
        info.update({"mode": "peak", "reason": str(exc)[:200]})
    finally:
        for p in (src, dst):
            p.unlink(missing_ok=True)
    info["peakOutDb"] = round(dbfs(float(np.abs(y).max(initial=0))), 2)
    return y.astype(np.float32), info


def rms_envelope(x: np.ndarray, sr: int = SR, fps: int = FPS) -> list[float]:
    """RMS per video frame (ceil(duration x fps) values), scaled so the loudest frame is 1.0."""
    hop = sr / fps
    n = max(1, math.ceil(len(x) / hop))
    vals = []
    for i in range(n):
        seg = x[int(round(i * hop)): int(round((i + 1) * hop))]
        vals.append(float(np.sqrt((seg ** 2).mean())) if seg.size else 0.0)
    top = max(vals) or 1.0
    return [round(v / top, 3) for v in vals]


def process_line(ffmpeg: str, src: Path, tmp_dir: Path) -> tuple[bytes, dict]:
    """Raw take file → (normalised WAV bytes, info {durationSec, rms, trimStartMs, trimEndMs, ...})."""
    x = decode(ffmpeg, src)
    raw_sec = len(x) / SR
    trimmed, cut0, cut1 = trim_silence(x)
    y, loud = loudness_normalise(ffmpeg, trimmed, tmp_dir)
    info = {
        "rawSec": round(raw_sec, 3), "durationSec": round(len(y) / SR, 3),
        "trimStartMs": round(cut0 * 1000 / SR), "trimEndMs": round(cut1 * 1000 / SR), **loud,
        "rms": rms_envelope(y),
    }
    return wav_bytes(y), info
