"""M4 renderer units: motion curves, timeline, subtitles, mix helpers (no Mongo, no FFmpeg)."""
import numpy as np

from kv_worker.render import motion as mo
from kv_worker.render.mix import _box, envelope, library
from kv_worker.render.subs import events, split_text, srt_doc, wrap
from kv_worker.render.timeline import LEAD_IN_SEC, TITLE_SEC, build_timeline

FR = {"talk_a", "talk_b", "walk_a", "walk_b", "swim_a", "swim_b", "bite_a", "bite_b", "scared", "sad"}


def test_idle_breath_is_smooth_and_small():
    ys = [mo.behaviour_pose("idle", n / 24, 5, n, FR, "talk_a").sy for n in range(120)]
    assert max(ys) <= 1 + mo.BREATH_AMP + 1e-9 and min(ys) >= 1 - 1e-9
    assert max(abs(a - b) for a, b in zip(ys, ys[1:])) < 0.001  # no steps


def test_walk_swaps_legs_at_8fps_and_slides_in():
    names = [mo.behaviour_pose("walk_in", n / 24, 4, n, FR, "walk_a", enter_dist=3).frame for n in range(12)]
    assert names[:3] == ["walk_a"] * 3 and names[3:6] == ["walk_b"] * 3
    d0 = mo.behaviour_pose("walk_in", 0, 4, 0, FR, "walk_a", enter_dist=3).dx
    d1 = mo.behaviour_pose("walk_in", 3.0, 4, 72, FR, "walk_a", enter_dist=3).dx
    assert d0 == -3 and abs(d1) < 1e-6  # from off-frame to the mark


def test_speaker_mouth_follows_rms_with_hold():
    m = mo.MouthState()
    seq = [m.step(r, 0.35, 1.0)[0] for r in [0.9] * 6 + [0.0] * 6]
    assert seq[:3] == [True] * 3 and seq[3:6] == [False] * 3  # 8 fps alternation while voiced
    assert not any(seq[-3:])  # closed in silence after the hold


def test_non_speaking_talker_keeps_closed_mouth():
    assert mo.behaviour_pose("talk", 1.0, 5, 24, FR, "talk_a").frame == "talk_a"


def test_push_in_eases_to_zoom_end_and_dialogue_barely_drifts():
    assert mo.drift(0, 5, "dialogue", "push-in", 1.6)[0] == 1.0
    assert abs(mo.drift(5, 5, "dialogue", "push-in", 1.6)[0] - 1.6) < 1e-9
    z = [mo.drift(t / 10, 5, "dialogue", "hold", 1.0)[0] for t in range(51)]
    assert max(z) - min(z) <= 0.005


def _shot(sid, loc, lines, dur=None, tr="cut", mood="day"):
    return {"shotId": sid, "locationKey": loc, "lineIds": lines, "durationSec": dur, "plannedSeconds": 4, "transition": tr, "mood": mood}


def test_timeline_offsets_and_transitions():
    shots = [_shot("s1", "a", ["l1", "l2"], 6), _shot("s2", "a", [], 3, tr="dip-black"), _shot("s3", "b", ["l3"], 4)]
    lines = {k: {"target": "jackal", "text": "x"} for k in ("l1", "l2", "l3")}
    audio = {"l1": {"durationSec": 2.0, "rms": [], "path": "a"}, "l2": {"durationSec": 1.5}, "l3": {"durationSec": 1.0}}
    tl = build_timeline(shots, lines, audio, key_moments=["s3"])
    s1, s2, s3 = tl.shots
    assert s1.start == TITLE_SEC and s1.lines[0].start == TITLE_SEC + LEAD_IN_SEC and s1.lines[1].start == TITLE_SEC + LEAD_IN_SEC + 2.0
    assert [s.trans_out for s in tl.shots] == ["cut", "dip", "dip"] and s3.key_moment
    assert abs(tl.total - (TITLE_SEC + 13 + 3)) < 1e-9


def test_location_change_dissolves():
    tl = build_timeline([_shot("s1", "a", [], 2), _shot("s2", "b", [], 2)], {}, {})
    assert tl.shots[0].trans_out == "dissolve"


def test_subtitles_wrap_to_two_lines_and_split_long_lines():
    long = "મગરભાઈ, સામે પાર તરબૂચની વાડી દેખાય છે. મને નદી પાર કરાવી દેશો તો મજા પડી જશે અને આપણે સાથે ખાઈશું!"
    parts = split_text(long)
    assert len(parts) >= 2 and all(len(p) <= 64 for p in parts)
    assert all(len(wrap(p)) <= 2 for p in parts)

    class L:
        def __init__(self, i, s, d, text):
            self.id, self.start, self.dur, self.text, self.rms = i, s, d, text, [1.0] * int(d * 24)

    ev = events([L("l1", 3.35, 6.0, long), L("l2", 10.0, 1.0, "હા!")])
    assert ev[0][0] == 3.35 and ev[-2][1] <= 10.0 and ev[-1] == (10.0, 11.15, "હા!")
    assert "-->" in srt_doc(ev)


def test_mix_helpers():
    assert np.allclose(_box(np.ones(100, np.float32), 10)[20:80], 1.0)
    sr = 48000
    v = np.zeros(sr * 2, np.float32)
    v[sr // 2: sr] = 0.3 * np.sin(np.arange(sr // 2) * 0.05)
    e = envelope(v, sr)
    assert e[: sr // 4].max() < 0.05 and e[int(0.9 * sr)] > 0.9  # ducks under speech only


def test_audio_library_tags(tmp_path):
    for n in ("river.mp3", "river-2.mp3", "birds-day.mp3", "notes.txt"):
        (tmp_path / n).write_bytes(b"x")
    lib = library(tmp_path)
    assert set(lib) == {"river", "birds-day"} and len(lib["river"]) == 2
