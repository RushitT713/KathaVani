"""Image operations for the Warli LoRA dataset (docs/LORA.md): border-band crop, animal-grid split, per-image stats.

Pure numpy + Pillow. Every image is cream paint on a red mud wall, so "paint" is any pixel clearly brighter than the
wall's median luminance.
"""

from __future__ import annotations

from collections import deque

import numpy as np
from PIL import Image, ImageFilter

DAY_WALL = (157, 17, 0)  # #9D1100 (CLAUDE.md visual rules)
PAINT = (243, 237, 226)  # #F3EDE2
LUMA = np.array([0.299, 0.587, 0.114], np.float32)
PAINT_DELTA = 40.0  # a pixel is paint when its luminance is this far above the wall's


# ---------- basics ----------

def as_rgb(img: Image.Image) -> np.ndarray:
    return np.asarray(img.convert("RGB"), np.float32)


def paint_mask(a: np.ndarray, delta: float = PAINT_DELTA) -> np.ndarray:
    """Boolean mask of paint pixels (luminance above the whole-image median + delta; the wall dominates every image)."""
    lum = a @ LUMA
    return lum > float(np.median(lum)) + delta


# ---------- border bands ----------

def find_bands(img: Image.Image, max_frac: float = 0.15, line: float = 0.75, pad: int = 3) -> tuple[int, int] | None:
    """Rows (top, bottom) that cut off ornamental bands at the top and bottom edges, or None when there are none.

    A band = full-width paint lines (>= 75 % of the row is paint) within 15 % of the edge: an outer rule, a row of
    triangles, an inner rule. The crop is `pad` rows inside the innermost rule (the picture can start right after it).
    """
    a = as_rgb(img)
    frac = paint_mask(a).mean(axis=1)
    h = len(frac)
    limit = int(h * max_frac)
    top_rows = [y for y in range(limit) if frac[y] > line]
    bottom_rows = [y for y in range(h - limit, h) if frac[y] > line]
    if not top_rows or not bottom_rows:
        return None
    return max(top_rows) + 1 + pad, min(bottom_rows) - pad


def crop_bands(img: Image.Image) -> tuple[Image.Image, dict]:
    rows = find_bands(img)
    if rows is None:
        h = img.height
        top, bottom, how = int(h * 0.07), h - int(h * 0.07), "fallback-7%"
    else:
        (top, bottom), how = rows, "detected"
    return img.crop((0, top, img.width, bottom)), {"top": top, "bottom": bottom, "method": how}


# ---------- animal grid ----------

def _label(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """4-connected component labels (BFS). Small masks only (the grid is split at quarter scale)."""
    labels = np.zeros(mask.shape, np.int32)
    h, w = mask.shape
    n = 0
    for y0, x0 in zip(*np.nonzero(mask)):
        if labels[y0, x0]:
            continue
        n += 1
        labels[y0, x0] = n
        q = deque([(y0, x0)])
        while q:
            y, x = q.popleft()
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not labels[yy, xx]:
                    labels[yy, xx] = n
                    q.append((yy, xx))
    return labels, n


def wall_patch(a: np.ndarray, mask: np.ndarray, size: int = 128) -> np.ndarray:
    """An empty size x size wall window (no paint within it), found with an integral image."""
    m = np.pad(mask.astype(np.int32), ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    h, w = mask.shape
    best = None
    for y in range(0, h - size, 8):
        for x in range(0, w - size, 8):
            s = m[y + size, x + size] - m[y, x + size] - m[y + size, x] + m[y, x]
            if s == 0:
                return a[y:y + size, x:x + size]
            if best is None or s < best[0]:
                best = (s, y, x)
    _, y, x = best
    return a[y:y + size, x:x + size]


def tile_wall(patch: np.ndarray, h: int, w: int) -> np.ndarray:
    """Mirror-tiled wall (no seams) of shape (h, w, 3)."""
    quad = np.concatenate([np.concatenate([patch, patch[:, ::-1]], 1), np.concatenate([patch[::-1], patch[::-1, ::-1]], 1)], 0)
    reps = (h // quad.shape[0] + 1, w // quad.shape[1] + 1, 1)
    return np.tile(quad, reps)[:h, :w]


def split_grid(img: Image.Image, scale: int = 4, dilate: int = 3, min_area_frac: float = 0.002, margin: float = 0.12,
               out_size: int = 1024) -> list[dict]:
    """Cut a grid of figures into one square image each, on the same wall, with a margin. Reading order (rows, then x).

    Returns [{image, box, upscale}] where box is the source crop (x0, y0, x1, y1) before squaring.
    """
    a = as_rgb(img)
    full_mask = paint_mask(a)
    h, w = full_mask.shape
    small = Image.fromarray((full_mask * 255).astype(np.uint8)).resize((w // scale, h // scale), Image.BOX)
    coarse = np.asarray(small) > 64  # specks of wall texture average out
    coarse = np.asarray(Image.fromarray((coarse * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(dilate))) > 0
    labels, n = _label(coarse)
    boxes = {}
    for k in range(1, n + 1):
        ys, xs = np.nonzero(labels == k)
        boxes[k] = [xs.min(), ys.min(), xs.max() + 1, ys.max() + 1, len(ys)]
    areas = sorted(b[4] for b in boxes.values() if b[4] >= min_area_frac * coarse.size)
    big_area = 0.25 * areas[len(areas) // 2] if areas else 0
    big = {k for k, b in boxes.items() if b[4] >= max(big_area, min_area_frac * coarse.size)}

    def gap(b, c):  # distance between two boxes (0 when they overlap)
        return max(b[0] - c[2], c[0] - b[2], 0) + max(b[1] - c[3], c[1] - b[3], 0)

    # Small parts (peacock eyes, water lines under a duck, a fish's bubbles) join the nearest figure; specks are dropped.
    for k, b in boxes.items():
        if k in big or not big:
            continue
        near = min(big, key=lambda j: gap(b, boxes[j]))
        if gap(b, boxes[near]) <= 12:
            labels[labels == k] = near
            nb = boxes[near]
            boxes[near] = [min(nb[0], b[0]), min(nb[1], b[1]), max(nb[2], b[2]), max(nb[3], b[3]), nb[4] + b[4]]
        else:
            labels[labels == k] = 0
    comps = [(k, boxes[k][0] * scale, boxes[k][1] * scale, boxes[k][2] * scale, boxes[k][3] * scale) for k in big]
    # Reading order: group into rows by vertical centre, then left to right.
    comps.sort(key=lambda c: (c[2] + c[4]) / 2)
    med_h = float(np.median([c[4] - c[2] for c in comps])) if comps else 0
    rows, row = [], []
    for c in comps:
        if row and (c[2] + c[4]) / 2 - np.mean([(r[2] + r[4]) / 2 for r in row]) > 0.5 * med_h:
            rows.append(row)
            row = []
        row.append(c)
    if row:
        rows.append(row)
    ordered = [c for r in rows for c in sorted(r, key=lambda c: c[1])]

    big_labels = np.asarray(Image.fromarray(labels.astype(np.int32)).resize((w, h), Image.NEAREST)) if n else np.zeros((h, w), np.int32)
    patch = wall_patch(a, full_mask)
    wall = tile_wall(patch, h, w)
    out = []
    for k, x0, y0, x1, y1 in ordered:
        bw, bh = x1 - x0, y1 - y0
        side = int(max(bw, bh) * (1 + 2 * margin))
        cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
        sx0, sy0 = cx - side // 2, cy - side // 2
        canvas = tile_wall(patch, side, side).copy()
        # Copy the overlapping part of the source, with other figures replaced by wall.
        ix0, iy0, ix1, iy1 = max(sx0, 0), max(sy0, 0), min(sx0 + side, w), min(sy0 + side, h)
        src = a[iy0:iy1, ix0:ix1].copy()
        lab = big_labels[iy0:iy1, ix0:ix1]
        other = (lab != 0) & (lab != k)
        src[other] = wall[iy0:iy1, ix0:ix1][other]
        canvas[iy0 - sy0:iy1 - sy0, ix0 - sx0:ix1 - sx0] = src
        im = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8))
        up = out_size / side
        if side != out_size:
            im = im.resize((out_size, out_size), Image.LANCZOS)
        out.append({"image": im, "box": [int(x0), int(y0), int(x1), int(y1)], "upscale": round(up, 2)})
    return out


# ---------- stats ----------

def _srgb_to_lab(rgb) -> np.ndarray:
    c = np.asarray(rgb, np.float64) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = (m @ c) / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])


def delta_e(a, b) -> float:
    return float(np.linalg.norm(_srgb_to_lab(a) - _srgb_to_lab(b)))


def dhash(img: Image.Image) -> int:
    g = np.asarray(img.convert("L").resize((9, 8), Image.LANCZOS), np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2)


def hamming(a: int, b: int) -> int:
    return bin(a ^ b).count("1")


def hexcol(c) -> str:
    return "#" + "".join(f"{int(round(v)):02X}" for v in c)


def image_stats(img: Image.Image) -> dict:
    small = img.convert("RGB")
    small.thumbnail((512, 512))
    a = as_rgb(small)
    mask = paint_mask(a)
    strong = paint_mask(a, 80)
    wall = np.median(a[~mask], axis=0)
    paint = np.median(a[strong], axis=0) if strong.sum() > 50 else np.array(PAINT, np.float32)
    hsv = np.asarray(small.convert("HSV"), np.float32)
    hue = hsv[..., 0] * 360 / 255
    sat, val = hsv[..., 1] / 255, hsv[..., 2] / 255
    off = (sat > 0.35) & (val > 0.25) & (hue > 40) & (hue < 340)
    return {
        "wall": hexcol(wall),
        "wallDeltaE": round(delta_e(wall, DAY_WALL), 1),
        "paint": hexcol(paint),
        "paintDeltaE": round(delta_e(paint, PAINT), 1),
        "paintCoverage": round(float(mask.mean()), 3),
        "offPalette": round(float(off.mean()), 4),
        "bordered": find_bands(img) is not None,
        "dhash": f"{dhash(img):016x}",
    }
