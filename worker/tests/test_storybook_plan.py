import copy
import json
from pathlib import Path

import pytest

from kv_worker.render.storybook.plan import PlanError, image_refs, locate, parse_plan

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "bhasmasur" / "plan.json"


def fixture() -> dict:
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for ln in raw["lines"].values():
        ln["text"] = "ટેસ્ટ"
    return raw


def errors_of(raw) -> list[str]:
    with pytest.raises(PlanError) as e:
        parse_plan(raw)
    return e.value.errors


def test_bhasmasur_fixture_parses_with_defaults():
    p = parse_plan(fixture())
    assert [s["id"] for s in p["scenes"]] == ["kailash_open", "tapovan", "chase", "vaikuntha", "forest", "kailash_end"]
    tap = p["scenes"][1]
    assert tap["gap"] == 0.45 and tap["tail"] == 1.2
    assert tap["cast"]["asura"]["xfade"] == 0.3
    assert p["lines"]["L22"]["subtitle"] is False and p["lines"]["L01"]["subtitle"] is True
    rain = next(e for e in tap["effects"] if e["type"] == "rain")
    assert rain["over"] is True and rain["seed"] == 3
    assert ("images/s4_threat.png", "images/s3_empty.png") in image_refs(p)
    assert len(image_refs(p)) == 11


def test_unknown_line_in_scene():
    raw = fixture()
    raw["scenes"][1]["lines"].append("L99")
    assert any(e.startswith("scenes[1].lines[9]") and "unknown line L99" in e for e in errors_of(raw))


def test_unknown_camera_character():
    raw = fixture()
    raw["scenes"][1]["camera"][3]["target"] = "sva"
    assert 'scenes[1].camera[3].target: unknown character "sva" (or "wide")' in errors_of(raw)


def test_bad_time_ref_and_line_of_another_scene():
    raw = fixture()
    raw["scenes"][2]["cast"]["asura"]["at"] = "L11@@1"
    raw["scenes"][2]["sfx"][0]["at"] = "L05+1"
    errs = errors_of(raw)
    assert any(e.startswith("scenes[2].cast.asura.at: bad time ref") for e in errs)
    assert "scenes[2].sfx[0].at: line L05 is not in this scene's lines" in errs


def test_bad_effect_type_and_params():
    raw = fixture()
    raw["scenes"][0]["effects"].append({"type": "fireworks"})
    raw["scenes"][0]["effects"].append({"type": "glow", "r": 100})
    raw["scenes"][0]["effects"].append({"type": "rain", "colour": [1, 2, 3]})
    errs = errors_of(raw)
    assert any(e.startswith("scenes[0].effects[3].type: must be one of") for e in errs)
    assert "scenes[0].effects[4]: glow needs at or from" in errs
    assert "scenes[0].effects[5]: unknown rain params: colour" in errs


def test_layer_file_needs_xy_and_line_used_twice():
    raw = fixture()
    raw["scenes"][0]["cast"]["shiva"]["image"] = "images/shiva.png"
    raw["scenes"][5]["lines"] = ["L01"]
    errs = errors_of(raw)
    assert any(e.startswith("scenes[0].cast.shiva: x and y are required") for e in errs)
    assert "scenes[5].lines: line L01 is already used in scene kailash_open" in errs


def test_missing_top_level():
    errs = errors_of({"version": "kathavani-storybook/1"})
    assert "lines: required: {lineId: {speaker, text, audio}}" in errs
    assert "scenes: required: a non-empty list" in errs


def test_parse_does_not_modify_input():
    raw = fixture()
    before = copy.deepcopy(raw)
    parse_plan(raw)
    assert raw == before


def test_locate_roots(tmp_path):
    roots = {"images": tmp_path / "bg", "": tmp_path}
    assert locate("images/a.png", roots) == tmp_path / "bg" / "a.png"
    assert locate("other/b.png", roots) == tmp_path / "other" / "b.png"
