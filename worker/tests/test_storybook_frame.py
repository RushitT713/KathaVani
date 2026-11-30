"""Smoke test: a tiny plan (synthetic set + one figure) renders frames with a pop-up, glow, rain and the band."""

import numpy as np
from PIL import Image, ImageDraw

from kv_worker.config import ROOT_DIR
from kv_worker.render.storybook.plan import parse_plan
from kv_worker.render.storybook.scene import SceneRenderer, SceneSpec, cut_key
from kv_worker.render.storybook.layers import cut_cached
from kv_worker.render.storybook.timeline import scene_times


def _images(tmp_path):
    empty = Image.new("RGB", (768, 512), (157, 17, 0))
    ImageDraw.Draw(empty).line([(0, 470), (768, 470)], fill=(243, 237, 226), width=4)
    full = empty.copy()
    d = ImageDraw.Draw(full)
    d.ellipse([360, 250, 400, 290], fill=(243, 237, 226))
    d.polygon([(345, 295), (415, 295), (380, 380)], fill=(243, 237, 226))
    d.line([(380, 380), (360, 465)], fill=(243, 237, 226), width=10)
    d.line([(380, 380), (400, 465)], fill=(243, 237, 226), width=10)
    empty.save(tmp_path / "empty.png")
    full.save(tmp_path / "full.png")


def test_tiny_scene_frames(tmp_path):
    _images(tmp_path)
    plan = parse_plan({
        "lines": {"L1": {"speaker": "narrator", "text": "કથા", "audio": "x.wav"}},
        "scenes": [{"id": "s", "location": "empty.png", "lead": 1.0, "lines": ["L1"],
                    "cast": {"hero": {"image": {"cut": "full.png", "index": 0}, "enter": "popup", "at": 0.5}},
                    "effects": [{"type": "rain", "to": "L1"}, {"type": "glow", "target": "hero", "at": "L1", "width": 1.0}],
                    "camera": [{"at": 0, "target": "wide"}, {"at": "L1", "target": "hero", "zoom": 1.4}]}]})
    times = scene_times(["L1"], {"L1": 2.0}, lead=1.0, gap=0.45, tail=1.2)
    cuts = {cut_key("full.png", "empty.png"): cut_cached(tmp_path / "full.png", tmp_path / "empty.png", tmp_path / "cuts")}
    spec = SceneSpec(plan=plan, index=0, times=times, roots={"": str(tmp_path)}, cuts=cuts, out=(640, 360),
                     sky_dir=str(ROOT_DIR / "assets" / "sky"), subs=[(0.85, 3.35, 1)])
    r = SceneRenderer(spec)
    before = r.frame(0.2)   # figure not popped yet
    after = r.frame(2.0)    # popped, glowing, camera pushed in, subtitle band on
    for f in (before, after):
        assert f.shape == (360, 640, 3) and f.dtype == np.uint8
    hero = r.actors["hero"]
    assert not hero.visible(0.2) and hero.visible(2.0)
    # the push waits for the pop-up (0.5–1.25 s) to finish, then frames the whole figure (no clips)
    assert r.cam.at(1.0)[2] == 1.0 and r.cam.at(1.3)[2] == 1.0
    assert 1.0 < r.cam.at(r.D)[2] <= 1.4
    assert r.clips == []
    # the band darkens the bottom rows while a subtitle shows
    assert after[-10:].mean() < before[-10:].mean()
    # same t → same frame (pure function of t, so chunks can render in any process)
    assert np.array_equal(r.frame(1.7), SceneRenderer(spec).frame(1.7))
