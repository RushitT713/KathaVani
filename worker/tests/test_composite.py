import numpy as np
from PIL import Image, ImageDraw

from kv_worker.media.composite import ANCHOR_X, H, W, Item, compose_frame, inputs_hash
from kv_worker.media.heights import SHOT_SIZE_FRAC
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


def plate(w=2048, h=768, gl=500):
    paint = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(paint).rectangle([0, gl, w, gl + 6], fill=PAINT)
    return {"paint": paint, "texture": Image.new("L", (w, h), 128), "groundY": gl}


def placement(info, key):
    return next(p for p in info["placements"] if p["key"] == key)


def test_ground_contact_and_shot_size_heights():
    ground = round(TABLE["groundLine"] * H)
    for size, frac in SHOT_SIZE_FRAC.items():
        it = Item(kind="cast", key="jackal", height_key="jackal", cut=figure(), ref_size=(100, 200), anchor="center")
        _, info = compose_frame(items=[it], table=TABLE, shot_size=size, mood_rgb=MOODS["day"], plate=plate())
        box = placement(info, "jackal")["box"]
        assert abs(box[3] - ground) <= 1  # feet on the ground row
        assert abs((box[3] - box[1]) - frac * H) <= 2  # tallest member = 20/35/50 % of the frame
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
