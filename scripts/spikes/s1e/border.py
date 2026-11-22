"""S1e border: procedural Warli triangle-and-dot frieze bands (top + bottom), no AI.

Run: worker\\.venv\\Scripts\\python scripts/spikes/s1e/border.py
Output: assets/style/warli-border.png (1920x1080 RGBA, transparent centre).
Drawn at 4x and downsampled for smooth, slightly irregular hand-painted edges.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "assets" / "style" / "warli-border.png"
W, H, BAND = 1920, 1080, 64
SS = 4  # supersample
BAND_FILL = (58, 28, 16, 232)  # dark wall #3A1C10, ~90 %
PAINT = (243, 237, 226, 255)  # #F3EDE2


def band(draw: ImageDraw.ImageDraw, y0: int, inner_top: bool, rng: np.random.Generator) -> None:
    s = SS
    draw.rectangle([0, y0 * s, W * s, (y0 + BAND) * s], fill=BAND_FILL)
    # thin rules: one on the inner edge (towards the picture), one on the outer edge
    rule_in = (y0 + BAND - 6) if inner_top else (y0 + 4)
    rule_out = (y0 + 4) if inner_top else (y0 + BAND - 6)
    for ry in (rule_in, rule_out):
        pts = [(x * s, (ry + rng.normal(0, 0.35)) * s) for x in range(0, W + 40, 40)]
        draw.line(pts, fill=PAINT, width=int(2.2 * s))
    # alternating triangles with a dot between each pair
    tw, th, cy, step = 36, 28, y0 + BAND / 2, 30
    j = lambda v: v + rng.normal(0, 0.8)  # noqa: E731
    x, up = -tw, True
    while x < W + tw:
        if up:
            tri = [(j(x), j(cy + th / 2)), (j(x + tw / 2), j(cy - th / 2)), (j(x + tw), j(cy + th / 2))]
        else:
            tri = [(j(x), j(cy - th / 2)), (j(x + tw / 2), j(cy + th / 2)), (j(x + tw), j(cy - th / 2))]
        draw.polygon([(px * s, py * s) for px, py in tri], fill=PAINT)
        # dot centred in the diagonal gap to the next triangle
        dx, r = x + (tw + step) / 2, 3.0 + rng.normal(0, 0.35)
        draw.ellipse([(dx - r) * s, (cy - r) * s, (dx + r) * s, (cy + r) * s], fill=PAINT)
        x += step
        up = not up


def main() -> None:
    rng = np.random.default_rng(1017)
    img = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    band(d, 0, inner_top=True, rng=rng)
    band(d, H - BAND, inner_top=False, rng=rng)
    img = img.resize((W, H), Image.LANCZOS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT)
    a = img.getchannel("A")
    print(f"{OUT.relative_to(ROOT)} {img.size} {img.mode} centre alpha={a.getpixel((W // 2, H // 2))}")


if __name__ == "__main__":
    main()
