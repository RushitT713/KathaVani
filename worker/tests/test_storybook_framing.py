"""The Bhasmasura fixture frames every character fully (or not at all) during every camera hold, and the camera is
still during every pop-up. Needs the Bhasmasura images and voices (BHASMASUR_DIR, default D:\\bhasmasur)."""

import os
import sys
from pathlib import Path

import pytest

from kv_worker.config import ROOT_DIR

DATA = Path(os.environ.get("BHASMASUR_DIR", r"D:\bhasmasur"))
WORKER = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(not (DATA / "bg" / "s3_full.png").is_file() or not (DATA / "audio_v3").is_dir(),
                    reason="Bhasmasura images/voices not on this machine (set BHASMASUR_DIR)")
def test_bhasmasura_fixture_has_no_clipped_characters(tmp_path):
    sys.path.insert(0, str(WORKER / "scripts"))
    from render_bhasmasur import PLAN, load_plan
    from kv_worker.render.storybook.render import framing_report, prepare
    from kv_worker.render.storybook.scene import SceneRenderer

    plan = load_plan(DATA / "audio" / "lines.json", DATA / "audio_v3")
    roots = {"images": DATA / "bg", "voices": DATA / "audio_v3", "": PLAN.parent}
    prep = prepare(plan, roots, ffmpeg="ffmpeg", assets_dir=ROOT_DIR / "assets", work=tmp_path, out_size=(1920, 1080), log=lambda m: None)
    rep = framing_report(prep)
    assert rep["clips"] == [], rep["clips"]
    assert rep["titles"] == [], rep["titles"]  # no title over a character
    assert not [w for w in rep["warnings"] if "did not settle" in w or "cannot frame" in w]
    for spec in prep["specs"]:
        r = SceneRenderer(spec)
        for f in r.figures.values():
            if f.pop:
                still = r.cam.at(f.pop[0])
                for i in range(1, 9):
                    assert r.cam.at(f.pop[0] + (f.pop[1] - f.pop[0]) * i / 8) == pytest.approx(still), (spec.index, f.name)
