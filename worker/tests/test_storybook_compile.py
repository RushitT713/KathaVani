"""Director plan → storybook plan compiler (compile.py): figure matching, pop-ups, swaps, exits, camera intents,
effects, titles; and the Bhasmasura director fixture compiled with the real images and voices (skipped without them)."""

import json
import os
import sys
from pathlib import Path

import pytest

from kv_worker.render.storybook.compile import CompileError, compile_plan, match_figures

W = 1536
BOX = lambda x, w=200: {"x": x, "y": 300, "w": w, "h": 500}  # noqa: E731


def test_match_by_order_when_counts_match():
    chars = [{"id": "b", "position": "right"}, {"id": "a", "position": "left"}]
    assert match_figures(chars, [BOX(100), BOX(900)], W) == {"a": 0, "b": 1}


def test_match_nearest_when_the_image_has_more_figures():
    # the chase image holds both runners, but the beat only shows Shiva on the right
    assert match_figures([{"id": "shiva", "position": "right"}], [BOX(86, 445), BOX(942, 449)], W) == {"shiva": 1}
    with pytest.raises(CompileError):
        match_figures([{"id": "a", "position": "left"}, {"id": "b", "position": "right"}], [BOX(100)], W)


def _director():
    def beat(bid, lines, chars, cam="wide", fx=()):
        return {"id": bid, "lines": lines, "characters": chars, "image_prompt": "x", "effects": list(fx), "camera": cam}

    def ch(cid, pos):
        return {"id": cid, "pose": "p", "position": pos, "facing": "right"}
    return {
        "title_gu": "કથા", "opening_title_gu": "કથા", "moral_gu": "સાર.",
        "characters": [{"id": i, "name_gu": i, "name_en": i, "gender": "male", "kind": "human", "design_prompt": "d", "voice": "Puck"} for i in ("hero", "foe")],
        "locations": [{"id": "field", "name_en": "f", "set_prompt": "s"}, {"id": "hill", "name_en": "h", "set_prompt": "s"}],
        "scenes": [
            {"id": "one", "location": "field", "title_en": "", "beats": [
                beat("b1", ["L1"], [ch("hero", "left")], "wide", [{"type": "birds", "target": ""}]),
                beat("b2", ["L2", "L3"], [ch("hero", "left"), ch("foe", "right")], "push:foe", [{"type": "glow", "target": "foe"}]),
                beat("b3", ["L4"], [ch("hero", "left")], "two-shot", [{"type": "ash", "target": "hero"}])]},
            {"id": "two", "location": "hill", "title_en": "", "beats": [beat("b4", ["L5"], [ch("hero", "centre")], "push:hero")]},
        ],
    }


def _compile(director, images=None):
    images = images or {"set:field": "images/field.png", "set:hill": "images/hill.png", "beat:b1": "images/b1.png",
                        "beat:b2": "images/b2.png", "beat:b3": "images/b2.png", "beat:b4": "images/b4.png"}
    figs = {"images/b1.png": [BOX(300)], "images/b2.png": [BOX(320), BOX(1000)], "images/b4.png": [BOX(700)]}
    lines = [{"id": f"L{i}", "speaker": "narrator" if i % 2 else "hero", "text": f"લાઇન {i}", "audio": f"voices/L{i}.wav"} for i in range(1, 6)]
    return compile_plan(director, lines, images, lambda full, empty: figs[full], lambda ref: (1536, 1024))


def test_compile_builds_a_valid_plan_with_pops_swaps_exits_and_camera():
    plan = _compile(_director())
    one, two = plan["scenes"]
    assert one["location"] == "images/field.png" and one["lines"] == ["L1", "L2", "L3", "L4"]
    # hero pops up in b1; foe pops up in b2 (0.3 s into L2); hero's image changes in b2 → swap at L2
    assert one["cast"]["hero"]["enter"] == "popup" and one["cast"]["hero"]["image"] == {"cut": "images/b1.png", "index": 0}
    assert one["cast"]["foe"]["at"] == "L2+0.30" and one["cast"]["foe"]["image"]["index"] == 1
    assert [(w["character"], w["at"]) for w in one["swaps"]] == [("hero", "L2")]
    # foe is not in b3 nor later: exits when b3 starts
    assert one["cast"]["foe"]["exit"]["at"] == "L4"
    kinds = [e["type"] for e in one["effects"]]
    assert kinds == ["birds", "glow", "ash"]
    glow = one["effects"][1]
    assert glow["target"] == "foe" and glow["at"] == "L2+0.70"  # just after its pop-up
    cams = [(c["target"] if isinstance(c["target"], str) else "point", c.get("zoom")) for c in one["camera"]]
    assert cams[0] == ("point", 1.0)  # the opening sky for the title
    assert cams == [("point", 1.0), ("wide", 1.0), ("foe", 1.3), ("wide", 1.0)]  # b3: a two-shot of one → wide
    assert [t["text"] for t in one["titles"]] == ["કથા", "કથાવાણી"]
    assert [t["text"] for t in two["titles"]] == ["સાર.", "— કથાવાણી —"]
    assert two["camera"][-1]["travel"] == 2.5  # the final pull-out before the moral
    assert plan["voice"]["tempo"] == {"*": 1.06, "narrator": 1.12}


def test_two_shot_frames_the_middle_of_both_figures():
    d = _director()
    d["scenes"][0]["beats"][1]["camera"] = "two-shot"
    key = [c for c in _compile(d)["scenes"][0]["camera"] if c.get("zoom") == 1.15][0]
    assert key["target"] == {"x": 760.0, "y": 550.0}  # between x 320 and 1200, y 300–800


def test_compile_reports_missing_images_and_lines():
    d = _director()
    with pytest.raises(CompileError, match="set image"):
        _compile(d, images={"beat:b1": "images/b1.png"})
    d["scenes"][0]["beats"][0]["lines"] = ["L9"]
    with pytest.raises(CompileError, match="L9"):
        _compile(d)


DATA = Path(os.environ.get("BHASMASUR_DIR", r"D:\bhasmasur"))


@pytest.mark.skipif(not (DATA / "bg" / "s3_full.png").is_file() or not (DATA / "audio_v3").is_dir(),
                    reason="Bhasmasura images/voices not on this machine (set BHASMASUR_DIR)")
def test_bhasmasura_director_plan_compiles_close_to_the_hand_plan(tmp_path):
    worker = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(worker / "scripts"))
    from compile_bhasmasur import build
    from render_bhasmasur import load_plan
    from kv_worker.config import ROOT_DIR
    from kv_worker.render.storybook.render import framing_report, prepare

    plan, roots = build(DATA / "bg", DATA / "audio_v3", tmp_path)
    hand = load_plan(DATA / "audio" / "lines.json", DATA / "audio_v3")
    assert [s["id"] for s in plan["scenes"]] == [s["id"] for s in hand["scenes"]]
    for a, b in zip(plan["scenes"], hand["scenes"]):
        assert a["lines"] == b["lines"] and a["location"] == b["location"]
        assert set(b["cast"]) <= set(a["cast"])  # the compiled forest scene also brings Vishnu in by name
    prep = prepare(plan, roots, ffmpeg="ffmpeg", assets_dir=ROOT_DIR / "assets", work=tmp_path, out_size=(1280, 720), log=lambda m: None)
    rep = framing_report(prep)
    assert rep["clips"] == [] and rep["titles"] == []
    assert abs(prep["total"] - 177.8) < 10  # close to v3's length
    json.dumps(plan)  # serialisable
