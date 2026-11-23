"""Plate frame detection with the wall-margin rule, ground line, paint/texture split, mood previews; border; heights."""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from kv_worker.media.border import render_border
from kv_worker.media.heights import base_px, figure_px, load_heights
from kv_worker.media.plate import (MOODS, detect_plate_frame, ground_line, mood_paint, mood_preview, mood_target, plate_band, recolour_mood,
                                   split_plate, trim_frame)

WALL = (157, 17, 0)  # the ChatGPT red, #9D1100
WHITE = (240, 236, 228)
ROOT = Path(__file__).resolve().parents[2]


def plate(w=1024, h=384, ground=0.62, seed=0):
    rng = np.random.default_rng(seed)
    a = np.array(WALL, np.float32)[None, None] * (1 + rng.normal(0, 0.03, (h, w, 1)))
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGB")
    d = ImageDraw.Draw(img)
    gy = int(h * ground)
    d.rectangle([0, gy, w, gy + 4], fill=WHITE)  # ground line
    for i in range(6):  # wavy river band
        y = gy + 30 + i * 18
        d.line([(x, y + 4 * np.sin(x / 30 + i)) for x in range(0, w, 8)], fill=WHITE, width=3)
    for x in range(40, w, 160):  # grass tufts
        d.line([(x, gy), (x - 6, gy - 18)], fill=WHITE, width=3)
        d.line([(x, gy), (x + 6, gy - 18)], fill=WHITE, width=3)
    return img, gy


def test_ground_line_found_within_3px():
    img, gy = plate()
    paint, tex, info = split_plate(img)
    gl = info["groundLine"]
    assert gl["found"] and abs(gl["y"] - gy) <= 3
    assert paint.mode == "RGBA" and tex.mode == "L" and tex.size == img.size


def test_texture_is_normalised_and_mood_recolours_without_touching_paint():
    img, gy = plate()
    paint, tex, _ = split_plate(img)
    t = np.asarray(tex, np.float32)
    assert 120 < np.median(t) < 136  # wall ≈ 1.0 (128)
    src = np.asarray(img, np.float32)
    day = np.asarray(mood_preview(img, paint, MOODS["day"], max_w=4096), np.float32)
    night = np.asarray(mood_preview(img, paint, MOODS["night"], max_w=4096), np.float32)
    assert np.array_equal(day, src)  # day = the original set, untouched
    assert night[20, 20, 2] > night[20, 20, 0]  # wall recoloured
    assert np.abs(night[gy + 2, 500] - np.array([243, 237, 226])).max() < 20  # paint stays paint (#F3EDE2)


def test_mood_recolour_keeps_every_stroke():
    """Whole-image recolour (M5): a 1 px anti-aliased hairline keeps its wall/paint mix in every mood (the old
    paint/texture split dropped such strokes)."""
    wall, pnt = np.array([150, 20, 2], np.float32), np.array([240, 205, 180], np.float32)
    share = np.linspace(0, 1, 64, dtype=np.float32)[None, :, None]  # 0 = wall .. 1 = paint (edge pixels in between)
    rgb = np.clip(np.rint(wall * (1 - share) + pnt * share), 0, 255).astype(np.uint8)
    for mood, colour in MOODS.items():
        out = recolour_mood(rgb, wall, pnt, colour).astype(np.float32)
        w2, p2 = mood_target(wall, colour), mood_paint(pnt, colour)
        got = ((out - w2) @ (p2 - w2)) / float((p2 - w2) @ (p2 - w2))  # projection onto wall→paint
        assert np.abs(got[0] - share[0, :, 0]).max() < 0.03, mood


def test_wall_margin_is_not_a_frame_but_a_cream_frame_is():
    img, _ = plate(seed=1)
    # empty wall above (no paint in the top band) is common in Warli plates: never cropped
    fr = detect_plate_frame(img)
    assert not fr["hasFrame"]
    framed = Image.new("RGB", (img.width + 60, img.height + 60), (236, 226, 200))
    framed.paste(img, (30, 30))
    fr2 = detect_plate_frame(framed)
    assert fr2["hasFrame"] and 25 <= fr2["insets"]["top"] <= 40
    assert trim_frame(framed, fr2).size[0] < framed.size[0]


def test_wall_coloured_margin_is_ignored():
    img, _ = plate(seed=2)
    a = np.asarray(img).copy()
    a[:60] = WALL  # perfectly flat wall strip at the top (reads as a "margin")
    a[-60:] = WALL
    fr = detect_plate_frame(Image.fromarray(a))
    assert not fr["hasFrame"]


def test_ground_line_not_found_on_an_empty_wall():
    a = np.zeros((200, 400), np.float32)
    assert ground_line(a)["found"] is False


def test_border_matches_the_committed_asset():
    b = render_border()
    assert b.size == (1920, 1080) and b.mode == "RGBA"
    assert b.getpixel((960, 540))[3] == 0
    assert b.getpixel((960, 10))[3] > 200 and b.getpixel((960, 1070))[3] > 200
    committed = ROOT / "assets" / "style" / "warli-border.png"
    if committed.exists():
        diff = np.abs(np.asarray(b, np.int16) - np.asarray(Image.open(committed).convert("RGBA"), np.int16))
        assert diff.mean() < 0.5


def test_heights_scale_and_overrides():
    t = load_heights(ROOT / "assets" / "style" / "warli-heights.json", {"tree": 2.5, "groundLine": 0.72})
    assert t["values"]["jackal"] == 0.7 and t["values"]["tree"] == 2.5 and t["groundLine"] == 0.72
    assert round(base_px(t, "human", 720)) == 200  # 300 px at 1080 → 200 at 720
    # wide shot, jackal tallest → jackal is 32 % of the frame
    assert round(figure_px(t, "jackal", "wide", "jackal", 1080)) == 346
    assert round(figure_px(t, "human", "medium", "jackal", 1080)) == round(0.512 * 1080 / 0.7)


def test_plate_band_is_the_densest_cluster_under_the_ground_stroke():
    a = np.zeros((900, 400), np.float32)
    a[600:603] = 1.0  # ground stroke
    a[672:676, ::3] = 1.0  # a faint first wave (34 % cover)
    a[700:704, ::3] = 1.0
    a[720:724, ::2] = 1.0  # denser rows further down
    a[840:845, ::10] = 1.0  # a lone small mark far below (10 %): its own cluster
    band = plate_band(a, 600)
    assert band["found"] and band["y0"] == 672 and 723 <= band["y1"] < 840
    assert not plate_band(np.zeros((100, 100), np.float32), 40)["found"]
    assert not plate_band(a, None)["found"]
