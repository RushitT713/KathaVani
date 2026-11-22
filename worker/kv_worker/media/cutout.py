"""Warli cut-outs (S1e, PROMPTS §2.7): brightness alpha + paint #F3EDE2 x brush texture + 3 px dark outline + soft shadow.

Every generated figure is white paint on the day wall #8B4A2B, so the alpha comes from luminance above the wall
key. Setting the RGB to the paint colour (x a subtle brush texture) enforces "white only": a red mouth or black
nose dot simply drops out. The outline (the wall colour darkened) + soft shadow keeps white figures readable on a
white-stroked plate. Uploads that are not white-on-wall fall back to their own alpha or to rembg.
"""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter

PAINT = np.array([243, 237, 226], np.float32)  # #F3EDE2
DAY_WALL = (139, 74, 43)  # #8B4A2B
LUMA = np.array([0.299, 0.587, 0.114], np.float32)

LO, SPAN = 25.0, 70.0  # alpha = smoothstep((lum - key_lum - LO) / SPAN)
OPEN_PX, KEEP_DILATE_PX = 5, 11  # speck removal: opening 5, keep alpha within 11 px of a real stroke
ALPHA_BLUR = 0.6
TEX_MIN = 0.88  # brush texture: paint x [0.88, 1.0] by the stroke's own luminance
OUTLINE_PX, PAD = 3, 16
SHADOW_OFFSET, SHADOW_BLUR, SHADOW_OPACITY = (4, 5), 6, 0.35
OUTLINE_DARKEN = 0.45
BBOX_THRESHOLD = 24


def smoothstep(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def wall_key(a: np.ndarray, whole: bool = False, strip: int = 16) -> np.ndarray:
    """Median wall colour: 16 px border strips for single figures, the whole image for plates (wall dominates)."""
    if whole:
        return np.median(a.reshape(-1, 3), axis=0)
    b = np.concatenate([a[:strip].reshape(-1, 3), a[-strip:].reshape(-1, 3), a[:, :strip].reshape(-1, 3), a[:, -strip:].reshape(-1, 3)])
    return np.median(b, axis=0)


def brightness_cut(img: Image.Image, whole_key: bool = False, lo: float = LO, span: float = SPAN) -> tuple[Image.Image, dict]:
    """RGBA cut-out of the white paint; non-white marks drop out. Returns (image, info)."""
    a = np.asarray(img.convert("RGB"), np.float32)
    key = wall_key(a, whole_key)
    lum, key_lum = a @ LUMA, float(key @ LUMA)
    alpha = smoothstep((lum - key_lum - lo) / span)
    am = Image.fromarray((alpha * 255).astype(np.uint8))
    keep = (
        am.filter(ImageFilter.MinFilter(OPEN_PX)).filter(ImageFilter.MaxFilter(OPEN_PX))
        .point(lambda v: 255 if v > 64 else 0).filter(ImageFilter.MaxFilter(KEEP_DILATE_PX))
    )
    am = Image.fromarray(np.minimum(np.asarray(am), np.asarray(keep)))
    alpha = np.asarray(am.filter(ImageFilter.GaussianBlur(ALPHA_BLUR)), np.float32) / 255
    paint_lum = lum[alpha > 0.9]
    p_lo, p_hi = (np.percentile(paint_lum, 5), np.percentile(paint_lum, 99)) if paint_lum.size > 100 else (key_lum, 255.0)
    tex = TEX_MIN + (1 - TEX_MIN) * np.clip((lum - p_lo) / max(p_hi - p_lo, 1), 0, 1)
    rgb = np.clip(PAINT[None, None] * tex[..., None], 0, 255)
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    info = {"mode": "brightness", "key": [int(v) for v in key], "keyLum": round(key_lum, 1), "paintP5P99": [round(float(p_lo), 1), round(float(p_hi), 1)]}
    return Image.fromarray(rgba, "RGBA"), info


def colour_cut(img: Image.Image, lo: float = 30.0, span: float = 50.0) -> tuple[Image.Image, dict]:
    """The one coloured object (accent prop, M2 review exception): alpha from the colour distance to the wall key, so
    green rind and saffron flesh are kept as painted (no white repaint). Same speck removal as brightness_cut."""
    a = np.asarray(img.convert("RGB"), np.float32)
    key = wall_key(a)
    dist = np.linalg.norm(a - key[None, None], axis=2)
    alpha = smoothstep((dist - lo) / span)
    am = Image.fromarray((alpha * 255).astype(np.uint8))
    keep = (
        am.filter(ImageFilter.MinFilter(OPEN_PX)).filter(ImageFilter.MaxFilter(OPEN_PX))
        .point(lambda v: 255 if v > 64 else 0).filter(ImageFilter.MaxFilter(KEEP_DILATE_PX))
    )
    am = Image.fromarray(np.minimum(np.asarray(am), np.asarray(keep))).filter(ImageFilter.GaussianBlur(ALPHA_BLUR))
    rgba = np.dstack([a, np.asarray(am, np.float32)]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA"), {"mode": "colour", "key": [int(v) for v in key]}


def outline_shadow(cut: Image.Image, wall=DAY_WALL, px: int = OUTLINE_PX, pad: int = PAD) -> Image.Image:
    """3 px dark-wall outline + soft drop shadow behind the figure, on a canvas padded by `pad` px."""
    w, h = cut.size
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    a = Image.new("L", canvas.size, 0)
    a.paste(cut.getchannel("A"), (pad, pad))
    dil = a.filter(ImageFilter.MaxFilter(2 * px + 1)).filter(ImageFilter.GaussianBlur(0.7))
    shadow = Image.new("L", canvas.size, 0)
    shadow.paste(dil, SHADOW_OFFSET)
    shadow = shadow.filter(ImageFilter.GaussianBlur(SHADOW_BLUR)).point(lambda v: int(v * SHADOW_OPACITY))
    canvas.alpha_composite(Image.merge("RGBA", (*(Image.new("L", canvas.size, 0),) * 3, shadow)))
    dark = tuple(int(c * OUTLINE_DARKEN) for c in wall)
    canvas.alpha_composite(Image.merge("RGBA", (*(Image.new("L", canvas.size, c) for c in dark), dil)))
    canvas.alpha_composite(cut, (pad, pad))
    return canvas


def bbox(img: Image.Image, thr: int = BBOX_THRESHOLD):
    return img.getchannel("A").point(lambda v: 255 if v > thr else 0).getbbox()


def union(b1, b2):
    if b1 is None:
        return b2
    if b2 is None:
        return b1
    return (min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3]))


def crop_ground_stroke(cut: Image.Image, max_band: float = 0.15, min_cover: float = 0.5, max_thick: float = 0.06) -> tuple[Image.Image, int | None]:
    """Props: drop a wide horizontal stroke at the bottom (the S1e banyan painted its own ground line, which doubles
    the plate's). Returns (image, row removed from) — rows from the stroke's top edge down are cleared."""
    box = bbox(cut)
    if not box:
        return cut, None
    x0, y0, x1, y1 = box
    alpha = np.asarray(cut.getchannel("A"), np.float32)[y0:y1, x0:x1] / 255
    h = alpha.shape[0]
    cover = (alpha > 0.5).mean(axis=1)
    band_start = int(h * (1 - max_band))
    rows = np.nonzero(cover[band_start:] >= min_cover)[0]
    if not rows.size:
        return cut, None
    top = band_start + int(rows.min())
    if (h - top) > max(3, int(h * max_thick)) and cover[top:].mean() < min_cover:
        return cut, None  # not a thin stroke: a wide object base
    # A brushed stroke tapers: walk up through its fading ends until the coverage is back to the object's own
    # baseline (e.g. the trunk), so no sliver of the stroke is left beside the base (S1e banyan).
    base_rows = cover[max(0, band_start - 20):band_start]
    baseline = float(np.median(base_rows)) if base_rows.size else 0.0
    while top > band_start // 2 and cover[top - 1] > baseline * 1.25 + 0.01:
        top -= 1
    cut_row = y0 + max(0, top - 2)
    a = np.asarray(cut).copy()
    a[cut_row:, :, 3] = 0
    return Image.fromarray(a, "RGBA"), cut_row


def has_useful_alpha(img: Image.Image) -> bool:
    """An uploaded RGBA cut-out (transparent background) is used as it is."""
    if img.mode not in ("RGBA", "LA", "PA"):
        return False
    a = np.asarray(img.convert("RGBA").getchannel("A"))
    return (a < 16).mean() > 0.05


def is_wall_image(img: Image.Image) -> bool:
    """White paint on a warm, fairly dark, uniform mud wall (generated, or a Warli upload): brightness path."""
    a = np.asarray(img.convert("RGB"), np.float32)
    b = np.concatenate([a[:16].reshape(-1, 3), a[-16:].reshape(-1, 3), a[:, :16].reshape(-1, 3), a[:, -16:].reshape(-1, 3)])
    key = np.median(b, axis=0)
    r, g, bl = key
    warm = r > g > bl and r - bl > 25
    uniform = float(np.mean(np.abs(b - key))) < 30
    return bool(warm and uniform and float(key @ LUMA) < 175)


def cut_any(img: Image.Image) -> tuple[Image.Image, dict]:
    """Cut-out for any slot image: brightness for wall images, own alpha for transparent uploads, rembg otherwise."""
    if has_useful_alpha(img):
        return img.convert("RGBA"), {"mode": "alpha"}
    if is_wall_image(img):
        return brightness_cut(img)
    from rembg import new_session, remove  # heavy: imported only for non-wall uploads

    out = remove(img.convert("RGB"), session=new_session("isnet-general-use"))
    return out.convert("RGBA"), {"mode": "rembg", "model": "isnet-general-use"}
