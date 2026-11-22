"""Brightness cut-out, outline/shadow, pair boxes, prop ground stroke, upload modes (synthetic Warli images)."""

import numpy as np
from PIL import Image, ImageDraw

from kv_worker.media.cutout import (
    colour_cut, DAY_WALL, PAD, bbox, brightness_cut, crop_ground_stroke, cut_any, has_useful_alpha, is_wall_image, outline_shadow, union,
)

WHITE = (240, 236, 228)


def wall(w=400, h=400, colour=DAY_WALL, seed=0):
    rng = np.random.default_rng(seed)
    a = np.clip(np.array(colour, np.float32)[None, None] + rng.normal(0, 4, (h, w, 3)), 0, 255).astype(np.uint8)
    return Image.fromarray(a, "RGB")


def figure(img, x=150, y=100, mouth=None, nose=None):
    d = ImageDraw.Draw(img)
    d.ellipse([x + 20, y, x + 80, y + 60], fill=WHITE)  # head
    d.polygon([(x, y + 70), (x + 100, y + 70), (x + 50, y + 140)], fill=WHITE)  # torso triangles
    d.polygon([(x + 50, y + 140), (x, y + 210), (x + 100, y + 210)], fill=WHITE)
    d.line([(x + 30, y + 210), (x + 20, y + 280)], fill=WHITE, width=8)  # stick legs
    d.line([(x + 70, y + 210), (x + 80, y + 280)], fill=WHITE, width=8)
    if mouth:
        d.rectangle([x + 55, y + 35, x + 75, y + 45], fill=mouth)
    if nose:
        d.ellipse([x + 74, y + 20, x + 80, y + 26], fill=nose)
    return img


def test_alpha_follows_white_paint_and_colour_marks_drop_out():
    img = figure(wall(), mouth=(200, 30, 30), nose=(10, 10, 10))
    cut, info = brightness_cut(img)
    a = np.asarray(cut.getchannel("A"))
    rgb = np.asarray(cut.convert("RGB"), np.int32)
    assert info["mode"] == "brightness"
    assert a[150, 200] > 240  # torso
    assert a[10, 10] == 0  # wall
    assert a[140, 215] < 40  # red mouth is not paint
    # every visible pixel is paint white (x texture), never red/black
    vis = a > 128
    assert rgb[vis][:, 0].min() >= int(243 * 0.88) - 1
    assert (rgb[vis][:, 0] - rgb[vis][:, 2]).max() < 25


def test_specks_are_removed():
    img = wall()
    ImageDraw.Draw(img).point([(50, 50), (51, 50), (300, 300)], fill=WHITE)
    cut, _ = brightness_cut(img)
    assert np.asarray(cut.getchannel("A")).max() < 64


def test_outline_is_3px_dark_wall_outside_the_figure_plus_shadow():
    cut, _ = brightness_cut(figure(wall()))
    c = cut.crop(bbox(cut))
    out = outline_shadow(c)
    assert out.size == (c.width + 2 * PAD, c.height + 2 * PAD)
    a = np.asarray(c.getchannel("A")) > 128
    # a pixel 2 px left of the leftmost painted pixel in the torso row is opaque dark outline
    row = int(np.argmax(a.sum(axis=1)))
    x0 = int(np.argmax(a[row]))
    px = out.getpixel((PAD + x0 - 2, PAD + row))
    assert px[3] > 200 and max(px[:3]) < 90
    # well beyond the outline only the faint shadow remains
    far = out.getpixel((PAD + x0 - 9, PAD + row))
    assert far[3] < 120


def test_pair_union_box_gives_identical_sprite_sizes():
    a_cut, _ = brightness_cut(figure(wall()))
    b_img = figure(wall(seed=1))
    ImageDraw.Draw(b_img).line([(250, 300), (300, 380)], fill=WHITE, width=8)  # leg forward in _b
    b_cut, _ = brightness_cut(b_img)
    u = union(bbox(a_cut), bbox(b_cut))
    assert a_cut.crop(u).size == b_cut.crop(u).size
    assert union(None, u) == u


def test_prop_ground_stroke_is_removed_but_object_kept():
    img = wall(400, 500)
    d = ImageDraw.Draw(img)
    d.rectangle([180, 100, 220, 400], fill=WHITE)  # trunk
    d.ellipse([100, 40, 300, 200], fill=WHITE)  # canopy
    d.rectangle([60, 400, 340, 408], fill=WHITE)  # its own ground line
    cut, _ = brightness_cut(img)
    out, row = crop_ground_stroke(cut)
    assert row is not None and 395 <= row <= 402
    b = bbox(out)
    assert b[3] <= 402 and b[1] <= 45  # stroke gone, canopy kept
    # a plain figure without a stroke is untouched
    fig, _ = brightness_cut(figure(wall()))
    assert crop_ground_stroke(fig)[1] is None


def test_upload_modes():
    assert is_wall_image(figure(wall()))
    assert is_wall_image(figure(wall(colour=(166, 110, 68))))  # S1d key drift #A66E44
    assert not is_wall_image(Image.new("RGB", (200, 200), (250, 250, 250)))
    rgba = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    ImageDraw.Draw(rgba).ellipse([20, 20, 80, 80], fill=(200, 50, 50, 255))
    assert has_useful_alpha(rgba)
    cut, info = cut_any(rgba)
    assert info["mode"] == "alpha" and cut.getpixel((50, 50))[0] == 200  # colours kept for real cut-out uploads
    assert cut_any(figure(wall()))[1]["mode"] == "brightness"


def test_colour_cut_keeps_the_accent_prop_colours():
    img = wall()
    d = ImageDraw.Draw(img)
    d.ellipse([100, 120, 300, 280], fill=(46, 125, 50))  # green rind
    d.ellipse([140, 150, 260, 250], fill=(224, 122, 46))  # saffron flesh #E07A2E
    cut, info = colour_cut(img)
    assert info["mode"] == "colour"
    px = cut.getpixel((200, 200))
    assert px[3] > 240 and abs(px[0] - 224) < 6 and abs(px[1] - 122) < 6
    assert cut.getpixel((110, 200))[1] > 100  # rind stays green
    assert cut.getpixel((20, 20))[3] == 0
