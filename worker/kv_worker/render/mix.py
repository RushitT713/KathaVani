"""Audio mix (PRD FR-30): voices at their offsets, an ambience bed per shot `ambienceTag` (looped, 0.5 s crossfades,
ducked under the voices), SFX at their cues, then FFmpeg loudnorm two-pass to -14 LUFS / -1 dBTP.

Levels before mastering: each ambience loop is set to an RMS of AMB_RMS_DB and ducked by DUCK_DB under speech
(≈ -24 dB under the voice, which sits near -16 LUFS from the line post); SFX peak at SFX_PEAK_DB.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np

from ..ffmpeg import run
from ..store import abs_path

SR = 48_000
AMB_RMS_DB, DUCK_DB, SFX_PEAK_DB = -34.0, -8.0, -9.0
XFADE_SEC = 0.5
TARGET_I, TARGET_TP, TARGET_LRA = -14.0, -1.0, 11.0


def decode(ffmpeg: str, path: Path, sr: int = SR) -> np.ndarray:
    out = run(ffmpeg, ["-i", str(path), "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "pipe:1"])
    return np.frombuffer(out.stdout, np.float32).copy()


def library(dir_: Path) -> dict[str, list[Path]]:
    """Same naming as server lib/audioLibrary.js: `river.mp3`, `river-2.mp3` → tag "river"."""
    tags: dict[str, list[Path]] = {}
    if dir_.is_dir():
        for p in sorted(dir_.iterdir()):
            if p.suffix.lower() in (".mp3", ".wav", ".ogg", ".m4a", ".flac"):
                tags.setdefault(re.sub(r"-\d+$", "", p.stem).lower(), []).append(p)
    return tags


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x.astype(np.float64) ** 2))) if x.size else 0.0


def _box(x: np.ndarray, n: int) -> np.ndarray:
    """Moving average of width n (same length)."""
    if n <= 1:
        return x
    c = np.cumsum(np.concatenate([np.zeros(n // 2 + 1), x, np.zeros(n)]))
    return ((c[n:n + len(x)] - c[:len(x)]) / n).astype(np.float32)


def envelope(voice: np.ndarray, sr: int = SR) -> np.ndarray:
    """0..1 speech presence: 50 ms RMS, attack 30 ms / release 350 ms smoothing."""
    hop = sr // 100
    n = len(voice) // hop + 1
    pad = np.zeros(n * hop, np.float32)
    pad[: len(voice)] = voice
    fr = np.sqrt((pad.reshape(n, hop) ** 2).mean(axis=1))
    on = np.clip(fr / 0.02, 0, 1)
    sm = np.zeros_like(on)
    v = 0.0
    for i, x in enumerate(on):
        v += (x - v) * (0.33 if x > v else 0.028)
        sm[i] = v
    return np.repeat(sm, hop)[: len(voice)]


def build_mix(ffmpeg: str, storage: Path, assets: Path, timeline, *, sr: int = SR) -> tuple[np.ndarray, dict]:
    """Mono mix (float32) of the whole timeline before mastering + a report."""
    total = int(round(timeline.total * sr)) + 1
    voice = np.zeros(total, np.float32)
    rep = {"lines": 0, "ambience": {}, "sfx": []}
    for ln in timeline.lines():
        if not ln.audio:
            continue
        x = decode(ffmpeg, abs_path(storage, ln.audio), sr)
        i = int(round(ln.start * sr))
        voice[i:i + len(x)] += x[: max(0, total - i)]
        rep["lines"] += 1

    # ambience: a weight track per tag (1 inside its shots), box-smoothed → 0.5 s crossfades; the first shot's bed
    # starts under the title card (fade-in) and the last one runs under the end card (fade-out)
    lib = library(assets / "audio" / "ambience")
    shots = timeline.shots
    weights: dict[str, np.ndarray] = {}
    for j, s in enumerate(shots):
        tag = (s.shot.get("ambienceTag") or "").lower()
        if tag not in lib:
            continue
        a = 0.0 if j == 0 else s.start
        b = timeline.total if j == len(shots) - 1 else s.end
        w = weights.setdefault(tag, np.zeros(total, np.float32))
        w[int(a * sr):int(b * sr)] = 1.0
    bed = np.zeros(total, np.float32)
    for tag, w in weights.items():
        w = _box(w, int(XFADE_SEC * sr))
        src = decode(ffmpeg, lib[tag][0], sr)
        if not src.size:
            continue
        src *= (10 ** (AMB_RMS_DB / 20)) / max(1e-6, _rms(src))
        loop = np.resize(src, total)  # repeats the file
        bed += loop * w
        rep["ambience"][tag] = lib[tag][0].name
    fade_in, fade_out = int(1.5 * sr), int(2.0 * sr)
    bed[:fade_in] *= np.linspace(0, 1, fade_in, dtype=np.float32)
    bed[-fade_out:] *= np.linspace(1, 0, fade_out, dtype=np.float32)
    duck = 10 ** (DUCK_DB * envelope(voice, sr) / 20)
    bed *= duck.astype(np.float32)

    # SFX at their cue: the start of `atLineId`'s line, else the start of the shot
    sfx_lib = library(assets / "audio" / "sfx")
    fx = np.zeros(total, np.float32)
    starts = {ln.id: ln.start for ln in timeline.lines()}
    for s in shots:
        for cue in s.shot.get("sfx") or []:
            tag = (cue.get("tag") or "").lower()
            if tag not in sfx_lib:
                continue
            t = starts.get(cue.get("atLineId"), s.start)
            x = decode(ffmpeg, sfx_lib[tag][0], sr)
            peak = float(np.abs(x).max(initial=0))
            if peak <= 0:
                continue
            x *= (10 ** (SFX_PEAK_DB / 20)) / peak
            i = int(round(t * sr))
            fx[i:i + len(x)] += x[: max(0, total - i)]
            rep["sfx"].append({"tag": tag, "at": round(t, 2), "file": sfx_lib[tag][0].name})
    return voice + bed + fx, rep


def _measure(ffmpeg: str, src: Path) -> dict:
    out = run(ffmpeg, ["-i", str(src), "-af", f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA={TARGET_LRA}:print_format=json", "-f", "null", "-"], timeout=900)
    err = (out.stderr or b"").decode("utf-8", "replace")
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", err, re.S)
    if not m:
        raise RuntimeError("loudnorm printed no measurement")
    return json.loads(m.group(0))


def master(ffmpeg: str, x: np.ndarray, work: Path, out: Path, sr: int = SR) -> dict:
    """Two-pass loudnorm to -14 LUFS / -1 dBTP → stereo 48 kHz WAV at `out`; returns the measured loudness."""
    raw = work / "mix-raw.wav"
    peak = float(np.abs(x).max(initial=0))
    if peak > 0.98:  # no clipping in the 16-bit intermediate; loudnorm sets the final level anyway
        x = x * (0.98 / peak)
    _write_wav(raw, x, sr)
    m = _measure(ffmpeg, raw)
    af = (f"loudnorm=I={TARGET_I}:TP={TARGET_TP}:LRA={TARGET_LRA}:linear=true:measured_I={m['input_i']}:"
          f"measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}")
    run(ffmpeg, ["-i", str(raw), "-af", af, "-ar", str(sr), "-ac", "2", "-c:a", "pcm_s16le", str(out)], timeout=900)
    after = _measure(ffmpeg, out)
    raw.unlink(missing_ok=True)
    return {"before": {"I": float(m["input_i"]), "TP": float(m["input_tp"])},
            "after": {"I": float(after["input_i"]), "TP": float(after["input_tp"]), "LRA": float(after["input_lra"])},
            "normalizationType": after.get("normalization_type")}


def _write_wav(path: Path, x: np.ndarray, sr: int) -> None:
    import wave

    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
