import pytest

from kv_worker.render.storybook.timeline import parse_ref, resolve, scene_offsets, scene_times

DURS = {"A": 2.0, "B": 1.0, "C": 3.0}


def test_scene_times_lead_gap_extra_tail():
    st = scene_times(["A", "B", "C"], DURS, lead=1.4, gap=0.45, tail=1.2, extra={"B": 0.4})
    assert st.lines["A"] == pytest.approx((1.4, 3.4))
    assert st.lines["B"] == pytest.approx((3.4 + 0.45 + 0.4, 3.4 + 0.45 + 0.4 + 1.0))
    c0 = st.lines["B"][1] + 0.45
    assert st.lines["C"] == pytest.approx((c0, c0 + 3.0))
    assert st.duration == pytest.approx(c0 + 3.0 + 1.2)


def test_scene_without_lines_is_lead_plus_tail():
    assert scene_times([], {}, lead=2.0, gap=0.45, tail=3.0).duration == pytest.approx(5.0)


def test_offsets_overlap_by_xfade():
    offs, total = scene_offsets([10.0, 20.0, 5.0], 0.7)
    assert offs == pytest.approx([0.0, 9.3, 28.6])
    assert total == pytest.approx(33.6)


def test_resolve_refs():
    st = scene_times(["A", "B"], DURS, lead=1.0, gap=0.5, tail=2.0)  # A 1–3, B 3.5–4.5, D 6.5
    assert resolve(0.6, st) == 0.6
    assert resolve("A", st) == pytest.approx(1.0)
    assert resolve("A+0.5", st) == pytest.approx(1.5)
    assert resolve("B-0.1", st) == pytest.approx(3.4)
    assert resolve("A.end", st) == pytest.approx(3.0)
    assert resolve("A.end-1", st) == pytest.approx(2.0)
    assert resolve("A@0.55", st) == pytest.approx(2.1)
    assert resolve("A@0.45+0.4", st) == pytest.approx(2.3)
    assert resolve("end", st) == pytest.approx(6.5)
    assert resolve("end-2.5", st) == pytest.approx(4.0)


@pytest.mark.parametrize("bad", ["", "A++1", "A@", "A.start", "1A", True, None, [1]])
def test_bad_refs(bad):
    assert parse_ref(bad) is None


def test_ref_to_line_outside_scene():
    st = scene_times(["A"], DURS, lead=1.0, gap=0.5, tail=1.0)
    with pytest.raises(ValueError):
        resolve("C", st)
