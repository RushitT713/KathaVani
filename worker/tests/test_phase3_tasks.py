"""Phase 3 worker side: voices v2 alignment (snap to pauses, per-speaker checks, fallback) on synthetic audio, the
audio.align task, and the storybook-flow plan.cutout + storybook.compile tasks on a tiny synthetic project."""

import json
from types import SimpleNamespace

import numpy as np
from bson import ObjectId
from PIL import Image, ImageDraw

from kv_worker.config import ROOT_DIR
from kv_worker.media.align import align, fallback_split, snap
from kv_worker.media.audio import SR, wav_bytes
from kv_worker.tasks.plan import plan_cutout, storybook_compile
from kv_worker.tasks.voices_v2 import audio_align


def tone(sec, amp=0.3, f=200.0):
    t = np.arange(int(sec * SR)) / SR
    return (amp * np.sin(2 * np.pi * f * t)).astype(np.float32)


def gap(sec):
    return np.zeros(int(sec * SR), np.float32)


def take():
    """L1 0.3–1.8 · L2 2.6–3.6 · L3 read twice: 4.4–5.6 + 6.1–7.3 · (L4 never read)."""
    return np.concatenate([gap(0.3), tone(1.5), gap(0.8), tone(1.0), gap(0.8), tone(1.2), gap(0.5), tone(1.2), gap(0.3)])


LINES = [
    {"lineId": "L1", "hash": "h1", "words": 6, "start": 0.5, "end": 1.6, "repeated": False, "missing": False},
    {"lineId": "L2", "hash": "h2", "words": 4, "start": 2.4, "end": 3.8, "repeated": False, "missing": False},
    {"lineId": "L3", "hash": "h3", "words": 5, "start": 4.6, "end": 7.0, "repeated": False, "missing": False},
    {"lineId": "L4", "hash": "h4", "words": 5, "start": None, "end": None, "repeated": False, "missing": True},
]


def test_snap_moves_aligner_times_to_real_pauses():
    out = {r["lineId"]: r for r in snap(take(), LINES)}
    assert abs(out["L1"]["start"] - (0.3 - 0.04)) < 0.03 and abs(out["L1"]["end"] - (1.8 + 0.08)) < 0.03
    assert abs(out["L2"]["start"] - (2.6 - 0.04)) < 0.03 and abs(out["L2"]["end"] - (3.6 + 0.08)) < 0.03
    assert abs(out["L3"]["end"] - 7.3) < 0.1  # the end of speech, not the aligner's 7.0
    assert out["L4"]["start"] is None


def test_a_word_between_two_lines_is_never_dropped():
    # "…line one. <pause> word <long pause> line two": the aligner ends L1 before the word and starts L2 after it
    x = np.concatenate([gap(0.2), tone(1.5), gap(0.35), tone(0.2), gap(0.6), tone(1.5), gap(0.2)])
    lines = [{"lineId": "A", "words": 5, "start": 0.2, "end": 1.7}, {"lineId": "B", "words": 5, "start": 2.85, "end": 4.35}]
    out = snap(x, lines)
    # the boundary is the LONGEST pause between them (2.25–2.85): the word (2.05–2.25) stays with A
    assert abs(out[0]["end"] - (2.25 + 0.08)) < 0.03 and abs(out[1]["start"] - (2.85 - 0.04)) < 0.03
    checked, _ = align(x, lines)
    assert "boundary" in checked[0]["flags"]  # moved 0.55 s: a human should listen


def test_checks_use_the_speakers_own_pace():
    lines, info = align(take(), LINES)
    by = {r["lineId"]: r for r in lines}
    assert by["L1"]["flags"] == [] and by["L2"]["flags"] == []
    assert "long" in by["L3"]["flags"] and "repeated" in by["L3"]["flags"]  # read twice: 2 similar halves
    assert by["L4"]["flags"] == ["missing"]
    assert info["method"] == "aligner" and info["snapped"] >= 5
    # a model "repeated" flag is kept even when the audio can't tell
    lines, _ = align(take(), [dict(LINES[0], repeated=True)] + LINES[1:])
    assert "repeated" in lines[0]["flags"]


def test_fallback_split_when_the_aligner_returned_nothing():
    x = np.concatenate([gap(0.3), tone(1.0), gap(0.9), tone(0.8), gap(0.7), tone(1.1), gap(0.3)])
    cuts = fallback_split(x, 3)
    assert len(cuts) == 3 and abs(cuts[1][0] - 2.2) < 0.05
    lines, info = align(x, [{"lineId": f"L{i}", "hash": "h", "words": 4, "start": None, "end": None, "missing": False} for i in range(3)])
    assert info["method"] == "silence-split" and all(ln["start"] is not None for ln in lines)


class Ctx:
    def __init__(self, jobs, storage, assets=None):
        self.jobs = jobs
        self.config = SimpleNamespace(storage_dir=storage, assets_dir=assets or (ROOT_DIR / "assets"), ffmpeg="ffmpeg")
        self.logs = []

    def progress(self, *_):
        pass

    def log(self, msg, level="info"):
        self.logs.append(msg)

    def check_cancelled(self):
        pass


def test_audio_align_task_cuts_lines_flags_and_queues_retries(jobs, tmp_path):
    db = jobs.database
    pid = ObjectId()
    d = tmp_path / "projects" / str(pid) / "audio" / "speakers"
    d.mkdir(parents=True)
    (d / "shiva.wav").write_bytes(wav_bytes(take()))
    raw = db["assets"].insert_one({"projectId": pid, "kind": "audio", "role": "speaker-raw", "path": f"projects/{pid}/audio/speakers/shiva.wav", "model": "tts"}).inserted_id
    out = audio_align({"projectId": str(pid), "rawAssetId": str(raw), "speakerId": "shiva", "lines": LINES, "model": "fake"}, Ctx(jobs, tmp_path))
    assert out["flagged"] == ["L3", "L4"]
    la = {a["lineId"]: a for a in db["lineaudios"].find({"projectId": pid})}
    assert la["L1"]["assetId"] and la["L1"]["hash"] == "h1" and la["L1"]["checks"]["flags"] == []
    assert abs(la["L1"]["durationSec"] - 1.66) < 0.1  # post-processed: trimmed to the tone + pads
    assert "repeated" in la["L3"]["checks"]["flags"]
    assert la["L4"].get("rawAssetId") is None and la["L4"]["checks"]["flags"] == ["missing"]
    retries = list(jobs.find({"type": "voice.retry"}))
    assert sorted(j["payload"]["lineId"] for j in retries) == ["L3", "L4"] and all(j["runner"] == "node" for j in retries)
    assert db["assets"].find_one({"_id": raw})["meta"]["align"]["method"] == "aligner"


# ── plan.cutout + storybook.compile ──────────────────────────────────────────
def _set(tmp):
    im = Image.new("RGB", (768, 512), (157, 17, 0))
    ImageDraw.Draw(im).line([(0, 470), (768, 470)], fill=(243, 237, 226), width=4)
    im.save(tmp / "set.png")
    full = im.copy()
    d = ImageDraw.Draw(full)
    for cx in (230, 540):
        d.ellipse([cx - 20, 250, cx + 20, 290], fill=(243, 237, 226))
        d.polygon([(cx - 35, 295), (cx + 35, 295), (cx, 380)], fill=(243, 237, 226))
        d.line([(cx, 380), (cx - 20, 465)], fill=(243, 237, 226), width=10)
        d.line([(cx, 380), (cx + 20, 465)], fill=(243, 237, 226), width=10)
    full.save(tmp / "beat.png")


def _asset(db, pid, rel, kind="image"):
    return db["assets"].insert_one({"projectId": pid, "kind": kind, "role": "x", "path": rel}).inserted_id


def test_plan_cutout_and_compile(jobs, tmp_path):
    db = jobs.database
    pid = ObjectId()
    pdir = tmp_path / "projects" / str(pid)
    pdir.mkdir(parents=True)
    _set(pdir)
    set_id, beat_id = _asset(db, pid, f"projects/{pid}/set.png"), _asset(db, pid, f"projects/{pid}/beat.png")
    slot = lambda key, kind, aid, **kw: {"projectId": pid, "key": key, "kind": kind, "ref": key.split(":")[1], "orphan": False,  # noqa: E731
                                         "image": {"assetId": aid, "approved": True}, **kw}
    db["planimages"].insert_many([
        slot("set:field", "set", set_id, location="field"),
        slot("beat:b1", "beat", beat_id, location="field", refs=["set:field", "design:hero", "design:friend"]),
    ])
    ctx = Ctx(jobs, tmp_path)
    out = plan_cutout({"projectId": str(pid), "slot": "beat:b1"}, ctx)
    assert out["figures"] == 2 and out["characters"] == 2
    layers = db["planimages"].find_one({"key": "beat:b1"})["layers"]
    assert [l["index"] for l in layers] == [0, 1] and layers[0]["x"] < layers[1]["x"]

    # voices: two short lines
    for i, lid in enumerate(("L1", "L2")):
        (pdir / f"{lid}.wav").write_bytes(wav_bytes(np.concatenate([gap(0.2), tone(1.2 + i * 0.3), gap(0.2)])))
        db["lineaudios"].insert_one({"projectId": pid, "lineId": lid, "assetId": _asset(db, pid, f"projects/{pid}/{lid}.wav", "audio")})
    director = {
        "title_gu": "કથા", "opening_title_gu": "કથા", "moral_gu": "",
        "characters": [{"id": c, "name_gu": c, "name_en": c, "gender": "male", "kind": "human", "design_prompt": "d", "voice": "Puck"} for c in ("hero", "friend")],
        "locations": [{"id": "field", "name_en": "Field", "set_prompt": "s"}],
        "scenes": [{"id": "one", "location": "field", "title_en": "", "beats": [{"id": "b1", "lines": ["L1", "L2"], "image_prompt": "x", "camera": "two-shot", "effects": [{"type": "birds", "target": ""}],
                                                                                 "characters": [{"id": "hero", "pose": "p", "position": "left", "facing": "right"}, {"id": "friend", "pose": "p", "position": "right", "facing": "left"}]}]}],
    }
    db["projects"].insert_one({"_id": pid, "title": {"gu": "કથા"}, "director": {"plan": director, "approved": True, "version": 3},
                               "screenplay": {"speakers": [{"id": "narrator", "characterKey": "narrator"}, {"id": "hero", "characterKey": "hero"}],
                                              "beats": [{"id": "x", "lines": [{"id": "L1", "speakerId": "narrator", "text": "એક વાર્તા."}, {"id": "L2", "speakerId": "hero", "text": "હા!"}]}]}})
    res = storybook_compile({"projectId": str(pid)}, ctx)
    assert res["compiled"] and res["scenes"] == 1 and res["lines"] == 2 and res["figures"] == 2
    p = db["projects"].find_one({"_id": pid})
    assert p["storybook"]["compiled"] is True and p["storybook"]["planAssetId"]
    plan = json.loads((tmp_path / db["assets"].find_one({"_id": p["storybook"]["planAssetId"]})["path"]).read_text(encoding="utf-8"))["plan"]
    assert plan["lines"]["L2"]["speaker"] == "hero" and plan["scenes"][0]["cast"]["friend"]["image"]["index"] == 1
    assert res["clips"] == []
