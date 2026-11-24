"""scripts/lora/dataset_ops.py: band crop, grid split, stats (synthetic white-on-red images)."""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts" / "lora"))
from dataset_ops import DAY_WALL, crop_bands, find_bands, hamming, image_stats, split_grid  # noqa: E402

PAINT = (240, 190, 150)


def wall(w, h, seed=0):
    rng = np.random.default_rng(seed)
    a = np.array(DAY_WALL, np.float32)[None, None] + rng.normal(0, 4, (h, w, 3))
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def bordered(w=600, h=400):
    img = wall(w, h)
    d = ImageDraw.Draw(img)
    for y0 in (6, h - 40):  # outer rule, triangles, inner rule
        d.rectangle((0, y0, w, y0 + 3), fill=PAINT)
        for x in range(0, w, 24):
            d.polygon([(x, y0 + 30), (x + 12, y0 + 8), (x + 24, y0 + 30)], fill=PAINT)
        d.rectangle((0, y0 + 31, w, y0 + 34), fill=PAINT)
    d.ellipse((250, 150, 350, 250), fill=PAINT)  # the picture
    return img


def test_bands_found_and_cropped_inside_the_inner_rule():
    img = bordered()
    top, bottom = find_bands(img)
    assert 40 < top < 50 and 350 < bottom < 362
    out, info = crop_bands(img)
    assert info["method"] == "detected" and out.size == (600, bottom - top)
    assert find_bands(out) is None


def test_no_bands_on_a_plain_figure():
    img = wall(400, 400)
    ImageDraw.Draw(img).rectangle((150, 100, 250, 380), fill=PAINT)
    assert find_bands(img) is None
    assert image_stats(img)["bordered"] is False


def test_grid_splits_into_square_crops_without_neighbours():
    img = wall(900, 400, seed=1)
    d = ImageDraw.Draw(img)
    d.rectangle((60, 120, 200, 260), fill=PAINT)
    d.ellipse((380, 100, 520, 280), fill=PAINT)
    d.ellipse((530, 140, 535, 145), fill=PAINT)  # a small part (a bubble) near the second figure joins it
    d.polygon([(680, 280), (760, 100), (840, 280)], fill=PAINT)
    crops = split_grid(img, out_size=256)
    assert len(crops) == 3
    assert [c["box"][0] < 300 for c in crops] == [True, False, False]  # reading order
    for c in crops:
        assert c["image"].size == (256, 256)
        a = np.asarray(c["image"].convert("L"), np.float32)
        assert a[:8].max() < 150 and a[-8:].max() < 150 and a[:, :8].max() < 150 and a[:, -8:].max() < 150  # wall at every edge


def test_stats_measure_wall_and_hash():
    img = bordered()
    s = image_stats(img)
    assert s["wallDeltaE"] < 3 and s["bordered"] is True and s["offPalette"] == 0
    assert hamming(int(s["dhash"], 16), int(image_stats(img.copy())["dhash"], 16)) == 0
