import math
from types import SimpleNamespace

import numpy as np
from bson import ObjectId

from kv_worker.media.audio import FPS, SR, decode, process_line, rms_envelope, trim_silence, wav_bytes
from kv_worker.tasks.audio import audio_post


def tone(sec: float, amp: float = 0.5, f: float = 220.0) -> np.ndarray:
    t = np.arange(int(sec * SR)) / SR
    return (amp * np.sin(2 * np.pi * f * t)).astype(np.float32)


def speechy(lead=0.6, body=1.5, tail=0.9, amp=0.2):
    return np.concatenate([np.zeros(int(lead * SR), np.float32), tone(body, amp), np.zeros(int(tail * SR), np.float32)])


def test_trim_keeps_80ms_pad():
    x = speechy()
    y, cut0, cut1 = trim_silence(x)
    assert abs(cut0 / SR - (0.6 - 0.08)) < 0.02
    assert abs(cut1 / SR - (0.9 - 0.08)) < 0.02
    assert abs(len(y) / SR - (1.5 + 0.16)) < 0.03


def test_trim_all_silent_unchanged():
    x = np.zeros(SR, np.float32)
    y, a, b = trim_silence(x)
    assert len(y) == SR and a == 0 and b == 0


def test_rms_envelope_length_and_scale():
    x = tone(1.3)
    env = rms_envelope(x)
    assert len(env) == math.ceil(1.3 * FPS)
    assert max(env) == 1.0 and min(env) > 0.5


def test_process_line_normalises_loudness(tmp_path):
    src = tmp_path / "raw.wav"
    src.write_bytes(wav_bytes(speechy(amp=0.05)))  # quiet take
    wav, info = process_line("ffmpeg", src, tmp_path / "tmp")
    out = tmp_path / "out.wav"
    out.write_bytes(wav)
    y = decode("ffmpeg", out)
    assert info["mode"] == "loudnorm"
    assert abs(info["durationSec"] - len(y) / SR) < 0.01
    assert abs(info["durationSec"] - 1.66) < 0.05  # trimmed to the tone + pads
    assert info["peakOutDb"] > info["peakInDb"] + 6  # louder than the quiet input
    assert info["peakOutDb"] <= -1.0
    assert len(info["rms"]) == math.ceil(info["durationSec"] * FPS)


def test_short_take_falls_back_to_peak(tmp_path):
    src = tmp_path / "raw.wav"
    src.write_bytes(wav_bytes(tone(0.3, 0.1)))
    _, info = process_line("ffmpeg", src, tmp_path / "tmp")
    assert info["mode"] == "peak"
    assert abs(info["peakOutDb"] + 3) < 0.2


class Ctx:
    def __init__(self, jobs, storage):
        self.jobs = jobs
        self.config = SimpleNamespace(storage_dir=storage, assets_dir=storage, ffmpeg="ffmpeg")
        self.logs = []

    def progress(self, *_):
        pass

    def log(self, msg, level="info"):
        self.logs.append(msg)

    def check_cancelled(self):
        pass


def test_audio_post_task_guards_newer_take(jobs, tmp_path):
    db = jobs.database
    pid = ObjectId()
    raw_dir = tmp_path / "projects" / str(pid) / "audio" / "lines" / "raw"
    raw_dir.mkdir(parents=True)
    (raw_dir / "l1.wav").write_bytes(wav_bytes(speechy()))
    raw_id = db["assets"].insert_one({"projectId": pid, "kind": "audio", "role": "line-raw", "path": f"projects/{pid}/audio/lines/raw/l1.wav", "origin": "generated"}).inserted_id
    db["lineaudios"].insert_one({"projectId": pid, "lineId": "l1", "speakerId": "narrator", "hash": "h1", "rawAssetId": raw_id, "assetId": None})
    ctx = Ctx(jobs, tmp_path)

    # a payload for an older take is skipped
    assert "skipped" in audio_post({"projectId": str(pid), "lineId": "l1", "rawAssetId": str(raw_id), "hash": "old"}, ctx)

    out = audio_post({"projectId": str(pid), "lineId": "l1", "rawAssetId": str(raw_id), "hash": "h1"}, ctx)
    assert out["updated"] is True
    la = db["lineaudios"].find_one({"lineId": "l1"})
    asset = db["assets"].find_one({"_id": la["assetId"]})
    assert asset["role"] == "line-audio" and asset["sourceAssetId"] == raw_id
    assert abs(la["durationSec"] - asset["durationSec"]) < 1e-6
    assert len(la["rms"]) == math.ceil(la["durationSec"] * FPS)
    assert (tmp_path / asset["path"]).is_file()
