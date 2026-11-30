import math

import pytest

from kv_worker.render.storybook.camera import (MARGIN, POP_SETTLE, TRAVEL, Cam, Figure, build_keys, crop, ease_io,
                                               framing_clips, zoom_cap)

W, H, ASPECT = 1536, 1024, 16 / 9
DUR = 20.0


def fig(name, x, y, w, h, **kw):
    return Figure(name, [(-math.inf, (x, y, x + w, y + h))], **kw)


# the tapovan layout: the asura with raised hands left, Shiva on the rock, Parvati right
TALL = fig("tall", 346, 240, 202, 650)  # 650 px figure, hands up
SMALL = fig("small", 585, 484, 203, 252)


def keys(entries, figures=None, times=None, dur=DUR):
    times = times or {}
    figures = figures if figures is not None else {"tall": TALL, "small": SMALL}
    return build_keys(entries, lambda r: times.get(r, r), figures, W, H, ASPECT, dur)


def window(cam_or_key, t=None):
    cx, cy, z = cam_or_key.at(t) if t is not None else cam_or_key[1:]
    x0, y0, cw, ch = crop(W, H, cx, cy, z, ASPECT)
    return x0, y0, x0 + cw, y0 + ch


def inside(box, win, margin=0.0):
    mx, my = margin * (win[2] - win[0]), margin * (win[3] - win[1])
    return (box[0] >= win[0] + min(mx, box[0]) - 1 and box[2] <= win[2] - min(mx, W - box[2]) + 1
            and box[1] >= win[1] + min(my, box[1]) - 1 and box[3] <= win[3] + 1)


def test_ease_is_monotone_and_bounded():
    vals = [ease_io(i / 20) for i in range(21)]
    assert vals[0] == 0 and vals[-1] == pytest.approx(1)
    assert all(b >= a for a, b in zip(vals, vals[1:]))


def test_move_takes_travel_seconds_and_arrives_at_its_time():
    k, holds, _ = keys([{"at": 0, "target": "wide"}, {"at": 5.0, "target": {"x": 700, "y": 500}, "zoom": 1.2}], figures={})
    cam = Cam(k)
    assert cam.at(5.0 - TRAVEL - 0.01) == pytest.approx(cam.at(0))  # still holding the wide
    assert cam.at(5.0) == pytest.approx((700, 500, 1.2))
    assert holds == [(0, 5.0 - TRAVEL), (5.0, DUR)]


def test_explicit_travel_is_a_slow_glide():
    k, _, _ = keys([{"at": 0, "target": "wide"}, {"at": 5.0, "target": {"x": 700, "y": 500}, "zoom": 1.2, "travel": 5}], figures={})
    assert Cam(k).at(2.5)[2] == pytest.approx(1.1)


def test_wide_is_whole_width_bottom_aligned_zoom_1():
    (k,), _, _ = keys([{"at": 0, "target": "wide", "zoom": 1.4}], figures={})
    x0, y0, x1, y1 = window(k)
    assert (x0, x1) == (0, W) and y1 == pytest.approx(H) and k[3] == 1.0


def test_until_adds_a_drifting_hold():
    k, _, _ = keys([{"at": 1.0, "target": {"x": 700, "y": 600}, "zoom": 1.2, "until": 4.0, "drift": 0.03}], figures={})
    assert [round(x[0], 3) for x in k] == [1.0, 4.0]
    assert k[1][3] == pytest.approx(1.23)


def test_full_figure_with_raised_hands_stays_in_frame():
    # v3 aimed this push at the asura's chest at 1.35: the raised hands left the top of the frame
    (k,), _, _ = keys([{"at": 0, "target": "tall", "offset": [104, 320], "zoom": 1.35}], figures={"tall": TALL})
    box = TALL.poses[0][1]
    assert inside(box, window(k), MARGIN)
    assert 1.0 <= k[3] < 1.3  # zoomed out to the largest zoom that fits the whole figure


def test_feet_may_sit_behind_the_subtitle_band_but_in_frame():
    (k,), _, _ = keys([{"at": 0, "target": "tall", "zoom": 1.3}], figures={"tall": TALL})
    win = window(k)
    assert TALL.poses[0][1][3] <= win[3] + 1
    assert TALL.poses[0][1][3] > win[3] - 0.13 * (win[3] - win[1])  # i.e. under the band: the head had priority


def test_close_up_cap_and_small_figure_exception():
    big = fig("big", 500, 300, 250, 560)
    (k,), _, _ = keys([{"at": 0, "target": "big", "zoom": 1.8}], figures={"big": big})
    assert k[3] <= 1.3 + 1e-9
    (k,), _, _ = keys([{"at": 0, "target": "small", "offset": [170, 160], "zoom": 1.6}], figures={"small": SMALL})
    assert k[3] == pytest.approx(1.6) and zoom_cap(SMALL.poses[0][1], W, ASPECT) > 1.6


def test_another_character_half_in_frame_is_included():
    a = fig("a", 300, 400, 250, 450)
    b = fig("b", 1050, 400, 250, 450)  # ~half of b would show at the right edge
    (k,), _, warns = keys([{"at": 0, "target": "a", "zoom": 1.3}], figures={"a": a, "b": b})
    win = window(k)
    assert inside(a.poses[0][1], win) and inside(b.poses[0][1], win)
    assert any("include b" in w for w in warns)


def test_a_sliver_of_another_character_is_pushed_out():
    a = fig("a", 500, 400, 250, 450)
    b = fig("b", 1190, 420, 300, 430)  # at zoom 1.3 aimed at a, ~9 % of b would show at the right edge
    (k,), _, _ = keys([{"at": 0, "target": "a", "zoom": 1.3}], figures={"a": a, "b": b})
    win = window(k)
    assert inside(a.poses[0][1], win)
    assert win[2] <= b.poses[0][1][0] + 1  # b fully out


def test_camera_is_still_during_a_pop_up_and_waits_for_the_target():
    shiva = fig("shiva", 787, 273, 289, 472, t_in=8.0, pop=(8.0, 8.9))
    entries = [{"at": 0, "target": "wide"}, {"at": 7.0, "target": "wide"}, {"at": 9.0, "target": "shiva", "zoom": 1.3}]
    k, holds, warns = keys(entries, figures={"shiva": shiva})
    cam = Cam(k)
    still = cam.at(8.0)
    for t in (8.2, 8.5, 8.9, 8.9 + POP_SETTLE):
        assert cam.at(t) == pytest.approx(still)
    assert still[2] == 1.0  # stayed wide for the pop, did not travel to the empty spot first
    assert k[-1][0] == pytest.approx(8.9 + POP_SETTLE + TRAVEL)
    assert any("pop-ups" in w for w in warns)


def test_unrelated_move_finishes_before_a_pop_up():
    other = fig("other", 900, 300, 250, 500, t_in=5.0, pop=(5.0, 5.75))
    k, _, _ = keys([{"at": 0, "target": {"x": 700, "y": 600}, "zoom": 1.1}, {"at": 5.3, "target": "wide"}], figures={"other": other})
    cam = Cam(k)
    assert cam.at(5.0) == pytest.approx(cam.at(5.75))
    assert k[-1][0] < 5.0


def test_framing_check_reports_a_clip_and_passes_solved_keys():
    k, holds, _ = keys([{"at": 0, "target": "tall", "zoom": 1.35}], figures={"tall": TALL})
    assert framing_clips(Cam(k), holds, {"tall": TALL}, W, H, ASPECT) == []
    bad = Cam([(0.0, 450, 650, 1.33)])  # the old v3 push: hands cut at the top
    clips = framing_clips(bad, [(0.0, 2.0)], {"tall": TALL}, W, H, ASPECT)
    assert len(clips) == 1 and clips[0]["character"] == "tall" and "top" in clips[0]["edges"]
    assert clips[0]["from"] == 0 and clips[0]["to"] == pytest.approx(2.0, abs=0.01)


def test_same_push_twice_is_varied():
    e = {"target": "small", "offset": [170, 160], "zoom": 1.4, "drift": 0.02}
    k, _, warns = keys([{**e, "at": 0, "until": 2}, {"at": 6, "target": "wide"}, {**e, "at": 10, "until": 12}], figures={"small": SMALL})
    assert sum("same push" in w for w in warns) == 1
    first, second = k[0], [x for x in k if x[0] == 10][0]
    assert second[3] == pytest.approx(first[3] + 0.06)
    assert k[-1][3] < second[3]  # drift reversed: a slow pull back instead of a second push
