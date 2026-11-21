from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from kv_worker.media.frame_detect import detect_frame

ROOT = Path(__file__).resolve().parents[2]
S1 = ROOT / "storage" / "spikes" / "s1"


def noise(w=768, h=432, seed=1) -> Image.Image:
    rng = np.random.default_rng(seed)
    # blocky colour noise: busy painting-like content right up to the edges
    small = rng.integers(0, 255, (h // 8, w // 8, 3), dtype=np.uint8)
    return Image.fromarray(small).resize((w, h), Image.NEAREST)


def test_full_bleed_noise_has_no_frame():
    r = detect_frame(noise())
    assert not r.hasFrame, r.reason


def test_cream_margin_with_black_rule_is_detected():
    w, h, m = 768, 432, 30
    canvas = Image.new("RGB", (w, h), (244, 232, 205))
    inner = noise(w - 2 * m, h - 2 * m, seed=2)
    canvas.paste(inner, (m, m))
    ImageDraw.Draw(canvas).rectangle([m - 3, m - 3, w - m + 2, h - m + 2], outline=(0, 0, 0), width=3)
    r = detect_frame(canvas)
    assert r.hasFrame, r.reason
    for side in ("top", "bottom", "left", "right"):
        assert m - 4 <= r.insets[side] <= m + 6, (side, r.insets)


def test_straight_rule_without_margin_is_detected():
    canvas = noise(seed=3)
    d = ImageDraw.Draw(canvas)
    d.rectangle([12, 12, canvas.width - 13, canvas.height - 13], outline=(0, 0, 0), width=4)
    r = detect_frame(canvas)
    assert r.hasFrame, r.reason


@pytest.mark.parametrize("name", ["plate-river-4b.png", "plate-river-9b.png"])
def test_s1_plates_are_known_positives(name):
    path = S1 / name
    if not path.exists():
        pytest.skip("S1 outputs not present")
    assert detect_frame(Image.open(path)).hasFrame
