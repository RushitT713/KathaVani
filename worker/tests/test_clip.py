"""Motion-clip layer: fit plan, FFmpeg decode to 16:9, last-frame hold, Frames.clip_for fallbacks."""
import shutil
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from kv_worker.ffmpeg import run
from kv_worker.render.clip import ClipShot, fit_plan, probe_duration

FFMPEG = shutil.which("ffmpeg")
pytestmark = pytest.mark.skipif(not FFMPEG, reason="ffmpeg not on PATH")


def test_fit_plan_trim_exact_slow_hold():
    assert fit_plan(6.0, 4.0)["mode"] == "trim" and fit_plan(6.0, 4.0)["speed"] == 1.0
    assert fit_plan(4.0, 4.0)["mode"] == "exact"
    p = fit_plan(4.0, 5.0)  # 1.25x stretch: slows to fit, no hold
    assert p["mode"] == "slow" and abs(p["speed"] - 0.8) < 1e-3 and not p["hold"]
    p = fit_plan(2.0, 8.0)  # 4x: slowest 1/1.5, then hold the last frame
    assert p["mode"] == "slow+hold" and p["hold"] and abs(p["speed"] - 1 / 1.5) < 1e-3


@pytest.fixture()
def clip(tmp_path):
    """1 s dummy clip, 4:3 (so the 16:9 crop is exercised): the red channel counts frames up (≈ the frame index)."""
    out = tmp_path / "dummy.mp4"
    run(FFMPEG, ["-f", "lavfi", "-i", "color=c=red:s=320x240:r=24:d=1", "-vf", "geq=r='min(255,N*10)':g=0:b=0", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "5", str(out)])
    return out


def test_probe_and_cover_crop_to_16_9(clip):
    assert abs(probe_duration(FFMPEG, clip) - 1.0) < 0.1
    cs = ClipShot(FFMPEG, clip, (640, 360), 1.0)
    img = cs.frame(0.0)
    assert img.size == (640, 360) and img.mode == "RGB"
    cs.close()


def test_native_speed_trim_slow_and_hold(clip):
    r = lambda cs, t: int(np.asarray(cs.frame(t))[..., 0].mean())
    cs = ClipShot(FFMPEG, clip, (320, 180), 0.5)  # trim: plays at native speed
    a, b = r(cs, 0.0), r(cs, 0.25)
    assert b > a + 30
    assert r(cs, 0.0) < b  # a backward request reopens the pipe, still correct
    cs.close()
    cs = ClipShot(FFMPEG, clip, (320, 180), 4.0)  # 4x stretch → slowest speed then hold
    assert cs.plan["hold"] and any("slow+hold" in w for w in cs.warnings)
    last = r(cs, 3.9)
    assert last == r(cs, 4.5) == r(cs, 100.0)  # held on the final frame
    # slowed: at t=0.6 s the source index is 0.6*24*0.667 = 9 → well below the held (last) frame
    assert r(cs, 0.6) < last
    cs.close()


def test_frames_clip_for_falls_back_when_file_missing(tmp_path):
    from kv_worker.render.render import Frames

    asset_id = object()
    db = {"assets": SimpleNamespace(find_one=lambda q: {"path": "projects/x/motion/missing.mp4"})}
    span = SimpleNamespace(shot={"shotId": "s16", "motionClip": {"assetId": asset_id}}, dur=4.0)
    f = Frames.__new__(Frames)
    f.db, f.cfg, f.spans, f.size, f.warnings = db, SimpleNamespace(storage_dir=tmp_path, ffmpeg=FFMPEG), [span], (320, 180), []
    assert f.clip_for(0) is None
    assert "motion clip file is missing" in f.warnings[0]
    span.shot["motionClip"] = {"assetId": None}
    assert f.clip_for(0) is None and len(f.warnings) == 1  # no clip set → procedural, no warning
