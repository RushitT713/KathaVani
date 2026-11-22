"""media.cutout / media.plate against a real test Mongo and a temp storage dir."""

from types import SimpleNamespace

import numpy as np
from bson import ObjectId
from PIL import ImageDraw

from kv_worker.store import abs_path, save_image_asset
from kv_worker.tasks.cast import media_cutout, media_plate
from test_cutout import WHITE, figure, wall
from test_plate import plate


class Ctx:
    def __init__(self, jobs, storage):
        self.jobs = jobs
        self.config = SimpleNamespace(storage_dir=storage)
        self.messages = []

    def progress(self, pct, msg=None):
        self.messages.append(msg)

    def log(self, msg, level="info"):
        self.messages.append(msg)

    def check_cancelled(self):
        pass


def test_character_pairs_share_one_box_and_rerun_skips_unchanged(jobs, tmp_path):
    db = jobs.database
    pid = ObjectId()
    a_img = figure(wall())
    b_img = figure(wall(seed=3))
    ImageDraw.Draw(b_img).line([(230, 380), (300, 395)], fill=WHITE, width=8)  # _b moves a leg further out
    a_id = save_image_asset(db, tmp_path, pid, ["cast", "jackal"], "talk_a.png", a_img, role="talk_a")
    b_id = save_image_asset(db, tmp_path, pid, ["cast", "jackal"], "talk_b.png", b_img, role="talk_b")
    s_id = save_image_asset(db, tmp_path, pid, ["cast", "jackal"], "scared.png", figure(wall(), x=100), role="scared")
    cid = db["characters"].insert_one({"projectId": pid, "key": "jackal", "poses": [
        {"name": "talk_a", "kind": "pair", "frame": "a", "assetId": a_id},
        {"name": "talk_b", "kind": "pair", "frame": "b", "assetId": b_id},
        {"name": "scared", "kind": "single", "frame": None, "assetId": s_id},
    ]}).inserted_id
    ctx = Ctx(jobs, tmp_path)
    r = media_cutout({"characterId": str(cid)}, ctx)
    assert sorted(r["cut"]) == ["scared", "talk_a", "talk_b"]
    assert r["pairs"]["talk"]["sameSize"] is True
    assert r["pairs"]["talk"]["iou"] > 0.8
    ch = db["characters"].find_one({"_id": cid})
    p = {x["name"]: x for x in ch["poses"]}
    assert p["talk_a"]["cropBox"] == p["talk_b"]["cropBox"]
    assert p["scared"]["cropBox"] != p["talk_a"]["cropBox"]
    cut = db["assets"].find_one({"_id": p["talk_a"]["cutoutAssetId"]})
    assert cut["role"] == "cutout" and cut["sourceAssetId"] == a_id
    assert abs_path(tmp_path, cut["path"]).exists()
    assert p["talk_b"]["processing"]["pair"]["sameSize"] is True
    again = media_cutout({"characterId": str(cid)}, ctx)
    assert sorted(again["unchanged"]) == ["scared", "talk_a", "talk_b"]


def test_cutout_never_overwrites_a_newer_image(jobs, tmp_path, monkeypatch):
    import kv_worker.tasks.cast as cast_mod

    db = jobs.database
    pid = ObjectId()
    a_id = save_image_asset(db, tmp_path, pid, ["cast", "j"], "a.png", figure(wall()), role="talk_a")
    cid = db["characters"].insert_one({"projectId": pid, "key": "j", "poses": [{"name": "talk_a", "kind": "pair", "frame": "a", "assetId": a_id}]}).inserted_id
    newer = ObjectId()
    real_load = cast_mod.load_asset_image

    def load_then_replace(*args):
        out = real_load(*args)
        db["characters"].update_one({"_id": cid}, {"$set": {"poses.0.assetId": newer}})  # user uploads meanwhile
        return out

    monkeypatch.setattr(cast_mod, "load_asset_image", load_then_replace)
    media_cutout({"characterId": str(cid)}, Ctx(jobs, tmp_path))
    pose = db["characters"].find_one({"_id": cid})["poses"][0]
    assert pose["assetId"] == newer and "cutoutAssetId" not in pose


def test_prop_ground_stroke_and_plate_split(jobs, tmp_path):
    db = jobs.database
    pid = ObjectId()
    img = wall(400, 500)
    d = ImageDraw.Draw(img)
    d.rectangle([180, 100, 220, 400], fill=WHITE)
    d.ellipse([100, 40, 300, 200], fill=WHITE)
    d.rectangle([60, 400, 340, 408], fill=WHITE)
    src = save_image_asset(db, tmp_path, pid, ["cast", "props"], "banyan.png", img, role="image")
    prop_id = db["props"].insert_one({"projectId": pid, "key": "banyan", "image": {"assetId": src}}).inserted_id
    r = media_cutout({"propId": str(prop_id)}, Ctx(jobs, tmp_path))
    assert r["mode"] == "brightness" and r["groundStrokeRemovedFrom"] is not None
    pr = db["props"].find_one({"_id": prop_id})
    assert pr["image"]["cropBox"][3] <= 402 and pr["image"]["previewAssetId"]

    pimg, gy = plate()
    psrc = save_image_asset(db, tmp_path, pid, ["plates"], "river.png", pimg, role="plate")
    loc_id = db["locations"].insert_one({"projectId": pid, "key": "river", "plate": {"assetId": psrc}}).inserted_id
    r = media_plate({"locationId": str(loc_id)}, Ctx(jobs, tmp_path))
    assert abs(r["groundLine"]["y"] - gy) <= 3
    loc = db["locations"].find_one({"_id": loc_id})
    assert loc["plate"]["paintAssetId"] and loc["plate"]["textureAssetId"]
    assert set(loc["plate"]["moodPreviews"]) == {"day", "drama", "night"}
    night = db["assets"].find_one({"_id": loc["plate"]["moodPreviews"]["night"]})
    assert night["role"] == "plate-night"
    assert np.asarray(__import__("PIL.Image", fromlist=["Image"]).open(abs_path(tmp_path, night["path"]))).shape[2] == 3


def test_contact_sheet_lists_only_approved_assets(jobs, tmp_path):
    from kv_worker.tasks.cast import media_contact_sheet

    db = jobs.database
    pid = ObjectId()
    db["projects"].insert_one({"_id": pid, "title": {"gu": "x", "en": "Test"}})
    a = save_image_asset(db, tmp_path, pid, ["c"], "a.png", figure(wall()), role="talk_a")
    b = save_image_asset(db, tmp_path, pid, ["c"], "b.png", figure(wall(seed=2)), role="talk_b")
    cid = db["characters"].insert_one({"projectId": pid, "key": "jackal", "sheet": {"assetId": a, "approved": True}, "voice": {"voiceName": "Puck"}, "poses": [
        {"name": "talk_a", "kind": "pair", "frame": "a", "assetId": a, "approved": True},
        {"name": "talk_b", "kind": "pair", "frame": "b", "assetId": b, "approved": True},
        {"name": "scared", "kind": "single", "frame": None, "assetId": b, "approved": False},
    ]}).inserted_id
    ctx = Ctx(jobs, tmp_path)
    media_cutout({"characterId": str(cid)}, ctx)
    pimg, _ = plate()
    ps = save_image_asset(db, tmp_path, pid, ["plates"], "p.png", pimg, role="plate")
    lid = db["locations"].insert_one({"projectId": pid, "key": "river", "band": "river", "plate": {"assetId": ps, "approved": True}}).inserted_id
    media_plate({"locationId": str(lid)}, ctx)
    r = media_contact_sheet({"projectId": str(pid)}, ctx)
    assert r["approvedSlots"] == 4  # sheet, talk_a, talk_b, plate (scared is not approved)
    assert r["flips"] == [f"projects/{pid}/review/flips/jackal-talk.gif"]
    assert (tmp_path / "projects" / str(pid) / "review" / "m2-contact-sheet.png").exists()
