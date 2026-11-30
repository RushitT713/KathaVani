import pytest

from kv_worker.render.storybook.camera import BAND, Cam, build_keys, crop, ease_io

W, H, ASPECT = 1536, 1024, 16 / 9
BOXES = {"asura": (220, 414, 272, 477), "tall": (346, 240, 202, 650), "small": (585, 484, 203, 252)}


def keys(entries, times=None):
    times = times or {}
    return build_keys(entries, lambda r: times.get(r, r), lambda n, t: BOXES[n], W, H, ASPECT)


def test_ease_is_monotone_and_bounded():
    vals = [ease_io(i / 20) for i in range(21)]
    assert vals[0] == 0 and vals[-1] == pytest.approx(1)
    assert all(b >= a for a, b in zip(vals, vals[1:]))


def test_key_arrives_at_its_time_and_eases_between():
    k, _ = keys([{"at": 0, "target": "wide", "zoom": 1.0}, {"at": 2.0, "target": {"x": 500, "y": 500}, "zoom": 1.4}])
    cam = Cam(k)
    assert cam.at(2.0) == pytest.approx((500, 500, 1.4))
    assert cam.at(5.0) == pytest.approx((500, 500, 1.4))
    mid = cam.at(1.0)
    assert 1.0 < mid[2] < 1.4 and mid[2] == pytest.approx(1.2)


def test_wide_is_whole_width_bottom_aligned():
    (t, cx, cy, z), = keys([{"at": 0, "target": "wide"}])[0]
    x0, y0, cw, ch = crop(W, H, cx, cy, z, ASPECT)
    assert (x0, cw) == (0, W) and y0 + ch == pytest.approx(H)


def test_until_adds_a_drifting_hold():
    k, _ = keys([{"at": 1.0, "target": {"x": 700, "y": 500}, "zoom": 1.3, "until": 4.0, "drift": 0.03}])
    assert [round(x[0], 3) for x in k] == [1.0, 4.0]
    assert k[1][3] == pytest.approx(1.33) and k[1][1:3] == k[0][1:3]


def feet_ok(key, box):
    _, cx, cy, z = key
    x0, y0, cw, ch = crop(W, H, cx, cy, z, ASPECT)
    return box[1] + box[3] <= y0 + ch * (1 - BAND) + 1


def test_feet_stay_above_subtitle_band():
    # this push frames the asura's chest so high that its feet (y 891) would be under the subtitles
    (k,), _ = keys([{"at": 0, "target": "asura", "offset": [136, 100], "zoom": 1.35}])
    assert feet_ok(k, BOXES["asura"])
    assert k[3] == pytest.approx(1.35)  # it fits: moved down, not zoomed out


def test_too_tall_figure_zooms_out_to_fit():
    (k,), _ = keys([{"at": 0, "target": "tall", "offset": [104, 320], "zoom": 1.6}])
    assert feet_ok(k, BOXES["tall"])
    _, cx, cy, z = k
    x0, y0, cw, ch = crop(W, H, cx, cy, z, ASPECT)
    assert 1.0 <= z < 1.6
    assert y0 <= BOXES["tall"][1] + 0.15 * BOXES["tall"][3] + 1  # at most 15 % of the figure leaves the top


def test_small_figure_push_is_untouched():
    (k,), _ = keys([{"at": 0, "target": "small", "offset": [170, 160], "zoom": 1.6}])
    assert k[1:] == pytest.approx((755, 644, 1.6))


def test_same_push_twice_is_varied():
    e = {"target": "small", "offset": [170, 160], "zoom": 1.5, "until": 0, "drift": 0.02}
    k, warns = keys([{**e, "at": 0, "until": 2}, {"at": 3, "target": "wide"}, {**e, "at": 5, "until": 7}])
    assert len(warns) == 1 and "small" in warns[0]
    first, second = k[0], k[3]
    assert second[3] == pytest.approx(first[3] + 0.06)
    assert k[4][3] < second[3]  # drift reversed: a slow pull back instead of a second push


def test_different_framings_are_not_varied():
    k, warns = keys([{"at": 0, "target": "small", "zoom": 1.3}, {"at": 2, "target": "small", "zoom": 1.5}])
    assert warns == [] and k[1][3] == pytest.approx(1.5)
