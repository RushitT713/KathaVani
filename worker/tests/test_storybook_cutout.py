import os
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from kv_worker.render.storybook.layers import cut_cached, cut_diff

WALL = (157, 17, 0)
BHASMASUR = Path(os.environ.get("BHASMASUR_DIR", r"D:\bhasmasur")) / "bg"


def _set(figures=()):
    rng = np.random.default_rng(1)
    base = np.clip(np.array(WALL, np.float32) + rng.normal(0, 6, (400, 700, 3)), 0, 255).astype(np.uint8)
    im = Image.fromarray(base)
    d = ImageDraw.Draw(im)
    d.line([(0, 360), (700, 360)], fill=(243, 237, 226), width=4)  # ground line, in both images
    for x, y in figures:  # a stick figure in white paint: head, body, arms, legs
        d.ellipse([x + 20, y, x + 50, y + 30], fill=(243, 237, 226))
        d.polygon([(x + 10, y + 35), (x + 60, y + 35), (x + 35, y + 90)], fill=(243, 237, 226))
        d.line([(x + 35, y + 90), (x + 15, y + 150)], fill=(243, 237, 226), width=8)
        d.line([(x + 35, y + 90), (x + 55, y + 150)], fill=(243, 237, 226), width=8)
        d.line([(x, y + 60), (x + 70, y + 40)], fill=(243, 237, 226), width=8)
    return im


def test_two_figures_found_left_to_right(tmp_path):
    empty, full = _set(), _set([(420, 200), (100, 190)])
    layers = cut_diff(np.asarray(full), np.asarray(empty))
    assert len(layers) == 2
    a, b = layers
    assert a["x"] < b["x"]
    assert abs(a["x"] - 100) < 15 and abs(a["y"] - 190) < 15
    assert abs(b["x"] - 420) < 15 and abs(b["y"] - 200) < 15
    for o in layers:
        assert o["rgba"].shape == (o["h"], o["w"], 4)
        assert o["rgba"][..., 3].max() > 200
        assert o["y"] + o["h"] < 362  # the shared ground line is not a figure


def test_identical_images_have_no_figures():
    im = np.asarray(_set())
    assert cut_diff(im, im) == []


def test_cache_writes_layers_once(tmp_path):
    _set().save(tmp_path / "e.png")
    _set([(200, 190)]).save(tmp_path / "f.png")
    a = cut_cached(tmp_path / "f.png", tmp_path / "e.png", tmp_path / "cache")
    assert len(a) == 1 and Path(a[0]["file"]).is_file()
    assert cut_cached(tmp_path / "f.png", tmp_path / "e.png", tmp_path / "cache") == a


@pytest.mark.skipif(not (BHASMASUR / "s3_full.png").is_file(), reason="Bhasmasura images not on this machine (set BHASMASUR_DIR)")
def test_bhasmasur_s3_pair_finds_the_three_figures():
    layers = cut_diff(BHASMASUR / "s3_full.png", BHASMASUR / "s3_empty.png")
    assert 2 <= len(layers) <= 3
    assert len(layers) == 3  # kneeling asura, Shiva, Parvati
    xs = [o["x"] for o in layers]
    assert xs == sorted(xs)
    assert all(o["h"] > 300 for o in layers)
