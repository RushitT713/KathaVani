"""Living tableau: deterministic camera/scene plan, camera geometry, entrance curve (no Mongo, no FFmpeg)."""
from types import SimpleNamespace as NS

from kv_worker.render import tableau_plan as tp
from kv_worker.render.tableau import popup_scale, static_frame


def span(loc, cast, speakers=(), trans="cut"):
    shot = {"locationKey": loc, "cast": [{"characterKey": k, "behavior": "idle"} for k in cast]}
    return NS(shot=shot, lines=[NS(target=s) for s in speakers], trans_out=trans)


def test_plan_rules_scene_start_speaker_change_and_last_pull_out():
    spans = [
        span("river", ["croc", "jackal"], ["narrator"]),       # scene start
        span("river", ["croc", "jackal"], ["jackal"]),         # speaker → push in
        span("river", ["croc", "jackal"], ["croc"]),           # new speaker → push in, but not twice → two_shot
        span("river", ["croc", "jackal"], ["croc"], "dissolve"),  # same speaker → two_shot, not twice → static_breath
        span("field", ["jackal"], []),                         # new scene
        span("field", ["jackal"], ["jackal"]),                 # last → pull_out
    ]
    moves = [p.move for p in tp.plan_shots(spans)]
    assert moves == ["establish_pan", "push_in_speaker", "two_shot", "static_breath", "establish_pan", "pull_out"]
    assert all(a != b for a, b in zip(moves, moves[1:]))


def test_scene_first_shot_is_pan_or_breath_and_entrances_once_per_scene():
    spans = [span("a", ["x"], [], "dissolve"), span("b", ["x", "y"], []), span("b", ["x", "y"], ["y"]), span("b", ["y"], [])]
    plans = tp.plan_shots(spans)
    assert plans[0].move == "establish_pan" and plans[1].move == "static_breath"  # never two pans in a row
    assert [p.scene_start for p in plans] == [True, True, False, False]
    assert plans[1].entrants == ["x", "y"] and plans[2].entrants == [] and plans[3].entrants == []
    assert plans[2].speaker == "y"


def test_narrator_is_never_a_push_in_target():
    plans = tp.plan_shots([span("a", ["x"]), span("a", ["x"], ["narrator"]), span("a", ["x"])])
    assert plans[1].speaker is None and plans[1].move == "static_breath"


def test_push_in_never_crops_the_head():
    W, H = 1920, 1080
    box = (1200, 330, 1500, 760)  # a 430 px tall figure
    for t in (0, 1, 2.5, 4, 5):
        x0, y0, x1, y1 = tp.camera_at("push_in_speaker", t, 5, W, H, speaker_box=box)
        ch = y1 - y0
        assert y0 + tp.TOP_SAFE * ch <= box[1]  # head below the top border strip
        assert x0 <= box[0] and x1 >= box[2]
        assert 0 <= x0 and x1 <= W + 1e-6 and 0 <= y0 and y1 <= H + 1e-6
    z_end = W / (tp.camera_at("push_in_speaker", 5, 5, W, H, speaker_box=box)[2] - tp.camera_at("push_in_speaker", 5, 5, W, H, speaker_box=box)[0])
    assert abs(z_end - 1.25) < 1e-6


def test_push_in_zoom_backs_off_for_a_tall_figure():
    W, H = 1920, 1080
    box = (800, 120, 1100, 1000)  # almost full height
    x0, y0, x1, y1 = tp.camera_at("push_in_speaker", 5, 5, W, H, speaker_box=box)
    assert W / (x1 - x0) < 1.25 and y0 + tp.TOP_SAFE * (y1 - y0) <= box[1] + 1e-6


def test_pan_travels_and_pull_out_ends_wide():
    W, H = 1920, 1080
    a = tp.camera_at("establish_pan", 0, 5, W, H)
    b = tp.camera_at("establish_pan", 5, 5, W, H)
    assert a[0] == 0 and abs(b[2] - W) < 1e-6
    end = tp.camera_at("pull_out", 6, 6, W, H, cast_box=(600, 400, 1300, 760))
    assert abs(end[2] - end[0] - W) < 1e-6


def test_popup_curve_keyframes():
    assert popup_scale(0) == 0 and popup_scale(1) == 1
    assert abs(popup_scale(0.5) - 1.08) < 1e-9 and abs(popup_scale(0.75) - 0.97) < 1e-9
    ys = [popup_scale(i / 100) for i in range(101)]
    assert max(ys) <= 1.08 + 1e-9 and min(ys[60:]) >= 0.97 - 1e-9


def test_static_frame_drops_b_frames():
    assert static_frame("talk_b") == "talk_a" and static_frame("walk_a") == "walk_a" and static_frame("scared") == "scared"
    assert static_frame(None) == "talk_a"
