import numpy as np
from PIL import Image, ImageDraw

from kv_worker.media.composite import ANCHOR_X, GROUND_DROP, H, MARGIN, RIVER_USE, W, Item, compose_frame, inputs_hash, river_band
from kv_worker.media.heights import SHOT_SIZE_FRAC, WIDE_FRAC, ZOOM

CAP_ZOOM = 0.50 / WIDE_FRAC  # a single character is capped at half the frame height: the zoom is pulled back to this

from kv_worker.media.plate import MOODS

TABLE = {"basePx": 300.0, "frameH": 1080.0, "groundLine": 0.70, "values": {"human": 1.0, "jackal": 0.7, "crocodileLength": 1.1, "tree": 2.2, "melonPatchLength": 1.4}}
PAINT = (243, 237, 226, 255)


def figure(w=100, h=200, colour=PAINT) -> Image.Image:
    """A filled rectangle 'figure' with a notch at the top-right (so mirroring is detectable)."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, w - 1, h - 1], fill=colour)
    d.rectangle([w * 3 // 4, 0, w - 1, h // 4], fill=(0, 0, 0, 0))
    return im


def croc(w=300, h=60) -> Image.Image:
    """Long low figure, snout at the right (front-most column)."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(im).rectangle([0, h // 3, w - 1, h - 1], fill=PAINT)
    return im


def plate(w=2048, h=768, gl=538):
    paint = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(paint).rectangle([0, gl, w, gl + 6], fill=PAINT)
    return {"paint": paint, "texture": Image.new("L", (w, h), 128), "groundY": gl}


def placement(info, key):
    return next(p for p in info["placements"] if p["key"] == key)


def test_ground_contact_and_shot_size_heights():
    for size, frac in SHOT_SIZE_FRAC.items():
        ground = round((TABLE["groundLine"] + GROUND_DROP[size]) * H)  # zooming in lowers the ground row
        it = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center")
        _, info = compose_frame(items=[it], table=TABLE, shot_size=size, mood_rgb=MOODS["day"], plate=plate())
        box = placement(info, "jackal")["box"]
        assert abs(box[3] - ground) <= 1  # feet on the ground row
        assert abs(info["groundRow"] - ground) <= 1
        assert abs((box[3] - box[1]) - min(frac, 0.50) * H) <= 2  # tallest member = 32 % x zoom (capped at half the frame)
        assert abs((box[0] + box[2]) / 2 - ANCHOR_X["center"] * W) <= 1


def test_plate_ground_line_lands_on_ground_row():
    frame, info = compose_frame(items=[], table=TABLE, shot_size="wide", mood_rgb=MOODS["night"], plate=plate())
    a = np.asarray(frame, np.float32)
    row = round(TABLE["groundLine"] * H)
    assert a[row + 2, W // 2].mean() > 200  # the white ground stroke
    assert np.allclose(a[100, W // 2], MOODS["night"], atol=2)  # wall = mood colour x neutral texture


def test_facing_left_mirrors():
    right = Item(kind="cast", key="a", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center", facing="right")
    left = Item(kind="cast", key="a", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center", facing="left")
    # The notch (top quarter, outer quarter) is cut at the figure's front; the drop shadow keeps its offset either way.
    fr, ir = compose_frame(items=[right], table=TABLE, shot_size="close", mood_rgb=MOODS["day"])
    fl, il = compose_frame(items=[left], table=TABLE, shot_size="close", mood_rgb=MOODS["day"])
    for f, info, notch_right in ((fr, ir, True), (fl, il, False)):
        x0, y0, x1, y1 = placement(info, "a")["box"]
        a = np.asarray(f, np.float32)
        y = y0 + (y1 - y0) // 10
        right_px, left_px = a[y, x1 - (x1 - x0) // 10].mean(), a[y, x0 + (x1 - x0) // 10].mean()
        paint_on_left = left_px > 200 and right_px < 150
        assert paint_on_left == notch_right


def test_z_order_front_figure_wins():
    red = Item(kind="cast", key="back", height_key="jackal", cut=figure(colour=(255, 0, 0, 255)), ref_size=(100, 200), anchor="center", z=1)
    blue = Item(kind="cast", key="front", height_key="jackal", cut=figure(colour=(0, 0, 255, 255)), ref_size=(100, 200), anchor="center", z=2)
    f, _ = compose_frame(items=[blue, red], table=TABLE, shot_size="medium", mood_rgb=MOODS["day"])
    px = np.asarray(f)[round(0.70 * H) - 50, W // 2]
    assert px[2] > 200 and px[0] < 50


def test_accent_prop_keeps_its_colours():
    melon = Image.new("RGBA", (200, 80), (224, 122, 46, 255))  # saffron #E07A2E
    it = Item(kind="prop", key="watermelon_patch", height_key="melonPatchLength", cut=melon, ref_size=(200, 80), anchor="center")
    f, _ = compose_frame(items=[it], table=TABLE, shot_size="medium", mood_rgb=MOODS["day"])
    px = np.asarray(f)[round(0.70 * H) - 20, W // 2]
    assert np.allclose(px, (224, 122, 46), atol=3)


def test_rider_sits_on_carrier_back():
    carrier = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="center", z=1, river=True)
    rider = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="left", z=1, on="crocodile")
    _, info = compose_frame(items=[carrier, rider], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"])
    c, r = placement(info, "crocodile")["box"], placement(info, "jackal")["box"]
    back = c[1] + (c[3] - c[1]) / 3  # croc paint starts a third of the way down its box
    assert c[0] < (r[0] + r[2]) / 2 < c[2]  # over the carrier, not at its own anchor
    assert back <= r[3] <= back + 0.12 * (c[3] - c[1])  # base on (just into) the back
    assert c[3] > round(0.70 * H)  # swimmer in the river band
    assert info["placements"][-1]["key"] == "jackal"  # drawn above the carrier
    assert any(s.startswith("ride:") for s in info["staging"])


def test_caught_jaw_overlaps_hind_foot():
    jackal = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center", z=1, behavior="tremble")
    crocodile = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="left", z=2, behavior="bite")
    _, info = compose_frame(items=[jackal, crocodile], table=TABLE, shot_size="medium", mood_rgb=MOODS["drama"])
    j, c = placement(info, "jackal")["box"], placement(info, "crocodile")["box"]
    assert j[0] < c[2] <= j[0] + 0.15 * (j[2] - j[0])  # snout just past the jackal's hind (left) edge
    assert info["placements"][-1]["key"] == "crocodile"  # z2 in front
    assert any(s.startswith("caught:") for s in info["staging"])


def test_inputs_hash_changes_with_mood_only_fields():
    shot = {"locationKey": "x", "shotSize": "wide", "mood": "day", "props": [], "cast": [], "camera": {"move": "hold"}, "durationSec": 3}
    h1 = inputs_hash(shot, {}, TABLE, "saffron")
    assert h1 == inputs_hash({**shot, "durationSec": 9}, {}, TABLE, "saffron")  # duration is not a frame input
    assert h1 != inputs_hash({**shot, "mood": "night"}, {}, TABLE, "saffron")


def test_shot_size_is_a_camera_crop_plate_zooms_with_the_cast():
    scales = {}
    for size in ZOOM:
        it = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200))
        _, info = compose_frame(items=[it], table=TABLE, shot_size=size, mood_rgb=MOODS["day"], plate=plate())
        scales[size] = (info["plate"]["scale"], placement(info, "jackal")["scale"])
    for size, z in ZOOM.items():
        z = min(z, CAP_ZOOM)
        assert abs(scales[size][0] / scales["wide"][0] - z) < 0.01  # plate zooms ...
        assert abs(scales[size][1] / scales["wide"][1] - z) < 0.01  # ... by the same factor as the figures


def test_single_character_capped_at_half_the_frame():
    tall = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=figure(100, 300), ref_size=(100, 300))
    _, info = compose_frame(items=[tall], table=TABLE, shot_size="close", mood_rgb=MOODS["day"], plate=plate())
    box = placement(info, "crocodile")["box"]
    assert box[3] - box[1] <= 0.5 * H + 1
    assert info["camera"]["zoom"] < ZOOM["close"] and any(s.startswith("camera:") for s in info["staging"])


def test_dialogue_pair_faces_each_other_at_35_65():
    a = Item(kind="cast", key="a", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="left", facing="left", behavior="talk")
    b = Item(kind="cast", key="b", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="right", facing="right", behavior="idle")
    _, info = compose_frame(items=[a, b], table=TABLE, shot_size="medium", mood_rgb=MOODS["day"], purpose="dialogue")
    pa, pb = placement(info, "a"), placement(info, "b")
    assert abs((pa["box"][0] + pa["box"][2]) / 2 - 0.35 * W) <= 1 and abs((pb["box"][0] + pb["box"][2]) / 2 - 0.65 * W) <= 1
    assert (pa["facing"], pb["facing"]) == ("right", "left")


def test_single_dialogue_character_is_centred_ish():
    a = Item(kind="cast", key="a", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="left", behavior="talk")
    _, info = compose_frame(items=[a], table=TABLE, shot_size="medium", mood_rgb=MOODS["day"], purpose="dialogue")
    box = placement(info, "a")["box"]
    assert abs((box[0] + box[2]) / 2 - 0.40 * W) <= 1


def river_plate(w=2048, h=768, gl=486):
    p = plate(w, h, gl)
    ImageDraw.Draw(p["paint"]).rectangle([0, gl + 50, w, gl + 120], fill=PAINT)  # the wave band
    return p


def test_river_band_detected_and_swimmer_stands_in_it():
    p = river_plate()
    assert river_band(p) == (536.0, 606.0)  # detected on the paint when the plate has no stored band
    assert river_band({**p, "band": {"found": True, "y0": 540, "y1": 600}}) == (540.0, 600.0)  # the stored band wins
    for size in ZOOM:
        c = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), behavior="talk", river=True)
        _, info = compose_frame(items=[c], table=TABLE, shot_size=size, mood_rgb=MOODS["day"], plate=p, border=border())
        top, bot = info["camera"]["riverBand"]
        base = placement(info, "crocodile")["box"][3]
        assert top < base < bot  # in the band, not on the ground line
        assert base <= 1015 - MARGIN + 1  # the swimmer stays above the bottom border


def border():
    b = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(b)
    d.rectangle([0, 0, W, 64], fill=(40, 20, 10, 255))
    d.rectangle([0, 1015, W, H], fill=(40, 20, 10, 255))
    return b


def test_caught_biter_is_in_front_even_with_lower_z():
    jackal = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center", z=2, behavior="talk")
    crocodile = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="left", z=1, behavior="bite")
    _, info = compose_frame(items=[jackal, crocodile], table=TABLE, shot_size="medium", mood_rgb=MOODS["drama"], purpose="dialogue")
    assert info["placements"][-1]["key"] == "crocodile"


def test_bite_with_nobody_to_hold_bites_the_nearest_prop_base():
    tree = Item(kind="prop", key="banyan_tree", height_key="tree", cut=figure(200, 300), ref_size=(200, 300), anchor="center-right")
    crocodile = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="left", z=1, behavior="bite", river=True)
    _, info = compose_frame(items=[tree, crocodile], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=river_plate())
    t, c = placement(info, "banyan_tree")["box"], placement(info, "crocodile")["box"]
    assert t[0] < c[2] <= t[0] + 0.1 * (t[2] - t[0])  # snout just into the trunk base
    assert c[3] <= t[3] + 0.35 * (c[3] - c[1]) + 1  # risen from the river to the bank
    assert info["placements"][-1]["key"] == "crocodile"


def test_props_stay_inside_the_border():
    tree = Item(kind="prop", key="banyan_tree", height_key="tree", cut=figure(300, 300), ref_size=(300, 300), anchor="right")
    j = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center")
    _, info = compose_frame(items=[tree, j], table=TABLE, shot_size="close", mood_rgb=MOODS["day"], plate=plate(), border=border())
    x0, y0, x1, y1 = placement(info, "banyan_tree")["box"]
    assert y0 >= 65 + MARGIN - 1 and MARGIN - 1 <= x0 and x1 <= W - MARGIN + 1
    assert any(s.startswith("fit:") for s in info["staging"])


def test_inputs_hash_includes_purpose():
    shot = {"purpose": "dialogue", "locationKey": "x", "shotSize": "wide", "mood": "day", "props": [], "cast": [], "camera": {}}
    assert inputs_hash(shot, {}, TABLE, None) != inputs_hash({**shot, "purpose": "travel"}, {}, TABLE, None)


def test_a_band_running_off_the_plate_only_uses_its_top_part():
    p = river_plate()
    p["band"] = {"found": True, "y0": 536, "y1": 767}  # like the ChatGPT river: waves down to the plate's bottom edge
    c = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), behavior="talk", river=True)
    _, info = compose_frame(items=[c], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=p, border=border())
    top, bot = info["camera"]["riverBand"]
    assert bot - top <= RIVER_USE * H + 1
    assert top < placement(info, "crocodile")["box"][3] < bot


def test_one_scale_per_location_not_per_shot():
    """The same character is the same size in a shot with a taller companion and in a shot alone (ref_tallest)."""
    def jackal():
        return Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center")

    tall = Item(kind="cast", key="man", height_key="human", cut=figure(), ref_size=(100, 200), anchor="left")
    _, alone = compose_frame(items=[jackal()], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=plate(), ref_tallest="human")
    _, pair = compose_frame(items=[jackal(), tall], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=plate(), ref_tallest="human")
    assert placement(alone, "jackal")["scale"] == placement(pair, "jackal")["scale"]
    assert abs((placement(pair, "man")["box"][3] - placement(pair, "man")["box"][1]) - WIDE_FRAC * H) <= 2  # tallest of the location = 32 %


def test_push_in_starts_wide_and_records_the_target():
    it = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center")
    _, start = compose_frame(items=[it], table=TABLE, shot_size="close", mood_rgb=MOODS["day"], camera={"move": "push-in", "intensity": 1}, plate=plate())
    assert start["camera"]["zoom"] == 1.0 and start["camera"]["push"] and abs(start["camera"]["zoomEnd"] - min(ZOOM["close"], CAP_ZOOM)) < 0.01
    _, end = compose_frame(items=[it], table=TABLE, shot_size="close", mood_rgb=MOODS["day"], camera={"move": "push-in", "intensity": 1}, plate=plate(), end_view=True)
    assert abs(end["camera"]["zoom"] - min(ZOOM["close"], CAP_ZOOM)) < 0.01 and not end["camera"]["push"]
    _, held = compose_frame(items=[it], table=TABLE, shot_size="close", mood_rgb=MOODS["day"], camera={"move": "hold", "intensity": 1}, plate=plate())
    assert abs(held["camera"]["zoom"] - min(ZOOM["close"], CAP_ZOOM)) < 0.01  # a hold keeps its size (the plan should not ask for it)


def test_caught_biter_leaves_the_river_for_the_bank_edge():
    jackal = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center", z=1, behavior="talk")
    crocodile = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="left", z=1, behavior="bite", river=True)
    _, info = compose_frame(items=[jackal, crocodile], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=river_plate())
    j, c = placement(info, "jackal")["box"], placement(info, "crocodile")["box"]
    assert 0 < c[3] - j[3] <= 0.02 * H  # base on the jackal's bank edge, a hair in front
    assert info["placements"][-1]["key"] == "crocodile"
    assert not any(s.startswith("river:") for s in info["staging"])


def test_crocodile_comes_up_beside_the_bride():
    bride = Item(kind="prop", key="bride_dummy", height_key="human", cut=figure(120, 240), ref_size=(120, 240), anchor="center-left")
    crocodile = Item(kind="cast", key="crocodile", height_key="crocodileLength", cut=croc(), ref_size=(300, 60), anchor="center-right", facing="left", river=True, behavior="talk")
    _, info = compose_frame(items=[bride, crocodile], table=TABLE, shot_size="wide", mood_rgb=MOODS["day"], plate=river_plate())
    b, c = placement(info, "bride_dummy")["box"], placement(info, "crocodile")["box"]
    assert b[0] < c[0] < b[2]  # snout inside her right side
    assert 0 < c[3] - b[3] <= 0.02 * H  # on the bank beside her
    assert any(s.startswith("beside:") for s in info["staging"])


def test_landmark_span_finds_the_trunk_inside_the_roots():
    from kv_worker.media.composite import landmark_span
    paint = Image.new("RGBA", (1000, 600), (0, 0, 0, 0))
    d = ImageDraw.Draw(paint)
    d.rectangle((600, 340, 900, 395), fill=(255, 255, 255, 255))  # root flare just above the ground (y 400)
    d.rectangle((720, 150, 780, 380), fill=(255, 255, 255, 255))  # trunk
    span = landmark_span(paint, 400, 1.0, 0)
    assert span and abs(span[0] - 600) < 15 and abs(span[2] - 720) < 6
