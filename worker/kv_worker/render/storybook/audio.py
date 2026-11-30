"""Storybook audio (reference prep_audio.py + assemble.py).

prep_voice: long pauses squeezed to `maxGap` (20 ms frames quieter than −42 dBFS), atempo per speaker, loudnorm
−16 LUFS, 48 kHz mono; cached by the source hash + params.
mix: one FFmpeg graph: voices at 0 dB, ambience looped with fades (−17 dB), sfx (−8 dB), music bed looped over the whole
video with 2.5 s fades (−21 dB) → amix (no normalisation) → limiter 0.9 → loudnorm −14 LUFS / −1.5 dBTP → 48 kHz stereo.
"""

from __future__ import annotations

import hashlib
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np

from .layers import file_hash

QUIET_DB, FRAME = -42.0, 0.02
SR = 48000
TARGET_I, TARGET_TP = -14.0, -1.5


def _exe(ffmpeg: str) -> str:
    return shutil.which(ffmpeg) or ffmpeg


def _read_s16_mono(ffmpeg: str, src: Path) -> tuple[np.ndarray, int]:
    try:
        with wave.open(str(src)) as w:
            if w.getsampwidth() == 2 and w.getnchannels() == 1:
                return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32), w.getframerate()
    except (wave.Error, EOFError):
        pass
    out = subprocess.run([_exe(ffmpeg), "-v", "error", "-i", str(src), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True)
    return np.frombuffer(out.stdout, np.int16).astype(np.float32), SR


def squeeze(x: np.ndarray, sr: int, max_gap: float = 0.45) -> np.ndarray:
    """Shorten every pause longer than max_gap to max_gap (keeps half of it at each end)."""
    f = int(FRAME * sr)
    n = len(x) // f
    if n == 0:
        return x
    rms = np.sqrt((x[:n * f].reshape(n, f) ** 2).mean(1) + 1e-9)
    q = 20 * np.log10(rms / 32768) < QUIET_DB
    keep = np.ones(n, bool)
    mx = int(max_gap / FRAME)
    i = 0
    while i < n:
        if q[i]:
            j = i
            while j < n and q[j]:
                j += 1
            if j - i > mx:
                keep[i + mx // 2:j - mx // 2] = False
            i = j
        else:
            i += 1
    idx = np.repeat(keep, f)
    return np.concatenate([x[:n * f][idx], x[n * f:]])


def wav_seconds(path: Path) -> float:
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def prep_voice(ffmpeg: str, src: Path, cache: Path, *, tempo: float = 1.0, max_gap: float = 0.45, lufs: float = -16.0) -> Path:
    key = hashlib.sha1(f"{file_hash(src)}:{tempo}:{max_gap}:{lufs}:v1".encode()).hexdigest()[:16]
    cache.mkdir(parents=True, exist_ok=True)
    out = cache / f"{src.stem}-{key}.wav"
    if out.is_file():
        return out
    x, sr = _read_s16_mono(ffmpeg, src)
    x = squeeze(x, sr, max_gap)
    tmp = cache / f"{src.stem}-{key}.sq.wav"
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(np.clip(x, -32768, 32767).astype(np.int16).tobytes())
    af = (f"atempo={tempo:.4f}," if abs(tempo - 1) > 1e-4 else "") + f"loudnorm=I={lufs}:TP=-1.5:LRA=7"
    subprocess.run([_exe(ffmpeg), "-v", "error", "-y", "-i", str(tmp), "-af", af, "-ar", str(SR), "-ac", "1", str(out)], check=True)
    tmp.unlink(missing_ok=True)
    return out


def mix(ffmpeg: str, out: Path, total: float, *, voices: list[tuple[Path, float]], loops: list[tuple[Path, float, float, float, float]],
        sfx: list[tuple[Path, float, float]], music: tuple[Path, float, float] | None) -> None:
    """voices [(wav, start)], loops [(file, start, dur, gainDb, fade)], sfx [(file, start, gainDb)], music (file, gainDb, fade)."""
    inputs, chains = [], []

    def add(path: Path, start: float, gain: float, loop_dur: float | None = None, fade: float = 0.6):
        k = len(inputs)
        inputs.append(path)
        f = f"[{k}:a]aresample={SR},aformat=channel_layouts=stereo"
        if loop_dur is not None:
            f += (f",aloop=loop=-1:size=2e9,atrim=0:{loop_dur:.3f},afade=t=in:d={fade},"
                  f"afade=t=out:st={max(0.0, loop_dur - fade):.3f}:d={fade}")
        ms = int(round(max(0.0, start) * 1000))
        chains.append(f"{f},volume={gain}dB,adelay={ms}|{ms}[a{k}]")

    for p, st in voices:
        add(p, st, 0.0)
    for p, st, dur, gain, fade in loops:
        if dur > 0.05:
            add(p, st, gain, loop_dur=dur, fade=fade)
    for p, st, gain in sfx:
        add(p, st, gain)
    if music:
        add(music[0], 0.0, music[1], loop_dur=total, fade=music[2])
    labels = "".join(f"[a{k}]" for k in range(len(inputs)))
    graph = ";\n".join(chains + [f"{labels}amix=inputs={len(inputs)}:normalize=0:duration=longest,alimiter=limit=0.9,"
                                 f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA=11,aresample={SR}[aout]"])
    out.parent.mkdir(parents=True, exist_ok=True)
    script = out.with_suffix(".filter.txt")
    script.write_text(graph, encoding="utf-8")
    cmd = [_exe(ffmpeg), "-v", "error", "-y"]
    for p in inputs:
        cmd += ["-i", str(p)]
    cmd += ["-/filter_complex", str(script), "-map", "[aout]", "-t", f"{total:.3f}", "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le", str(out)]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"audio mix failed: {r.stderr.decode('utf-8', 'replace')[-800:]}")
