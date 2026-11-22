"""Procedural Warli border (S1e, PROMPTS §1.3): triangle-and-dot frieze bands top and bottom, transparent centre.
Overlaid at render time on every frame; never generated.

Regenerate the committed asset:  worker\\.venv\\Scripts\\python -m kv_worker.media.border
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

BAND = 64
SUPERSAMPLE = 4
BAND_FILL = (58, 28, 16, 232)  # dark wall #3A1C10, ~90 %
PAINT = (243, 237, 226, 255)  # #F3EDE2
SEED = 1017


def _band(draw: ImageDraw.ImageDraw, w: int, y0: int, band: int, inner_top: bool, rng: np.random.Generator, s: int) -> None:
    draw.rectangle([0, y0 * s, w * s, (y0 + band) * s], fill=BAND_FILL)
    # thin rules: one on the inner edge (towards the picture), one on the outer edge
    rule_in = (y0 + band - 6) if inner_top else (y0 + 4)
    rule_out = (y0 + 4) if inner_top else (y0 + band - 6)
    for ry in (rule_in, rule_out):
        pts = [(x * s, (ry + rng.normal(0, 0.35)) * s) for x in range(0, w + 40, 40)]
        draw.line(pts, fill=PAINT, width=int(2.2 * s))
    # alternating triangles with a dot between each pair, slightly irregular like a brush
    tw, th, cy, step = 36, 28, y0 + band / 2, 30

    def j(v: float) -> float:
        return v + rng.normal(0, 0.8)

    x, up = -tw, True
    while x < w + tw:
        if up:
            tri = [(j(x), j(cy + th / 2)), (j(x + tw / 2), j(cy - th / 2)), (j(x + tw), j(cy + th / 2))]
        else:
            tri = [(j(x), j(cy - th / 2)), (j(x + tw / 2), j(cy + th / 2)), (j(x + tw), j(cy - th / 2))]
        draw.polygon([(px * s, py * s) for px, py in tri], fill=PAINT)
        dx, r = x + (tw + step) / 2, 3.0 + rng.normal(0, 0.35)
        draw.ellipse([(dx - r) * s, (cy - r) * s, (dx + r) * s, (cy + r) * s], fill=PAINT)
        x += step
        up = not up


def render_border(w: int = 1920, h: int = 1080, band: int = BAND, seed: int = SEED) -> Image.Image:
    """RGBA w x h: bands of `band` px at top and bottom, alpha 0 in the centre. Drawn at 4x and downsampled."""
    s = SUPERSAMPLE
    rng = np.random.default_rng(seed)
    img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    _band(d, w, 0, band, True, rng, s)
    _band(d, w, h - band, band, False, rng, s)
    return img.resize((w, h), Image.LANCZOS)


def main() -> None:
    from ..config import load_config

    out = Path(load_config().assets_dir) / "style" / "warli-border.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    img = render_border()
    img.save(out)
    print(f"{out} {img.size} centre alpha={img.getchannel('A').getpixel((img.width // 2, img.height // 2))}")


if __name__ == "__main__":
    main()
