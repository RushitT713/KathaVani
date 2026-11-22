"""Location plates (S1e, PROMPTS §2.5/§2.7): frame detection with the wall-margin rule, ground-line detection, and the
paint/texture split that lets the wall be recoloured per shot mood at render time (no regeneration)."""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter

from .cutout import LUMA, brightness_cut, wall_key
from .frame_detect import detect_frame

WALL_MARGIN_TOLERANCE = 25  # a "margin" within this RGB distance of the wall key is empty wall, not a frame
MOODS = {"day": (139, 74, 43), "drama": (91, 26, 18), "night": (31, 53, 87)}  # #8B4A2B #5B1A12 #1F3557
TEXTURE_RANGE = (0.7, 1.25)  # wall luminance / key, stored as L = ratio * 128


def detect_plate_frame(img: Image.Image) -> dict:
    """detect_frame + the Warli rule: plain wall above the ground line or below the band is not a margin (S1e)."""
    fr = detect_frame(img).to_dict()
    if not fr["hasFrame"]:
        return {**fr, "wallMarginsIgnored": []}
    a = np.asarray(img.convert("RGB"), np.float32)
    key = wall_key(a, whole=True)
    insets = dict(fr["insets"])
    ignored = []
    for side, kind in fr["kinds"].items():
        n = insets.get(side, 0)
        if kind == "margin" and n:
            # Walk inward line by line: the margin is frame only up to the first wall-coloured line. A margin that is
            # wall from the very edge is empty wall (S1e rule); a cream frame followed by plain wall keeps the wall.
            lines = {"top": a[:n], "bottom": a[-n:][::-1], "left": a[:, :n].transpose(1, 0, 2), "right": a[:, -n:][:, ::-1].transpose(1, 0, 2)}[side]
            dist = np.linalg.norm(np.median(lines, axis=1) - key, axis=1)
            wall_lines = np.nonzero(dist < WALL_MARGIN_TOLERANCE)[0]
            first_wall = int(wall_lines[0]) if wall_lines.size else n
            if first_wall == 0:
                insets[side] = 0
                ignored.append(side)
            else:
                insets[side] = min(n, first_wall + 2)
    has = any(insets.values())
    return {**fr, "insets": insets, "wallMarginsIgnored": ignored, "hasFrame": has, "reason": fr["reason"] + (f"; wall margins ignored: {', '.join(ignored)}" if ignored else "")}


def trim_frame(img: Image.Image, fr: dict) -> Image.Image:
    if not fr.get("hasFrame"):
        return img
    i = fr["insets"]
    return img.crop((i["left"], i["top"], img.width - i["right"], img.height - i["bottom"]))


def ground_line(alpha: np.ndarray, lo: float = 0.4, hi: float = 0.92) -> dict:
    """Row band with the widest horizontal white run; the ground is its top edge (prompts can't place it: S1e 55 %)."""
    h = alpha.shape[0]
    cover = (alpha > 0.5).mean(axis=1)
    r0, r1 = int(h * lo), int(h * hi)
    best = r0 + int(np.argmax(cover[r0:r1]))
    if cover[best] < 0.5:
        return {"found": False, "y": None, "frac": None, "cover": round(float(cover[best]), 3)}
    top = best
    while top > 0 and cover[top - 1] > 0.5 * cover[best]:
        top -= 1
    return {"found": True, "y": int(top), "frac": round(top / h, 4), "cover": round(float(cover[best]), 3)}


def split_plate(img: Image.Image) -> tuple[Image.Image, Image.Image, dict]:
    """Paint layer (RGBA white) + wall texture (L, 128 = the key's luminance) + info incl. the ground line."""
    paint, info = brightness_cut(img, whole_key=True)
    a = np.asarray(img.convert("RGB"), np.float32)
    alpha = np.asarray(paint.getchannel("A"), np.float32) / 255
    ratio = np.clip((a @ LUMA) / max(info["keyLum"], 1), *TEXTURE_RANGE)
    ratio = np.where(alpha > 0.05, 1.0, ratio)
    tex = Image.fromarray(np.clip(ratio * 128, 0, 255).astype(np.uint8), "L").filter(ImageFilter.MedianFilter(5))
    info["groundLine"] = ground_line(alpha)
    return paint, tex, info


def mood_wall(texture: Image.Image, colour) -> Image.Image:
    t = np.asarray(texture, np.float32)[..., None] / 128
    return Image.fromarray(np.clip(t * np.array(colour, np.float32)[None, None], 0, 255).astype(np.uint8), "RGB")


def mood_preview(paint: Image.Image, texture: Image.Image, colour, max_w: int = 1024) -> Image.Image:
    """Wall = texture x mood colour, paint on top (what the compositor does per shot)."""
    out = mood_wall(texture, colour).convert("RGBA")
    out.alpha_composite(paint)
    if out.width > max_w:
        out = out.resize((max_w, round(out.height * max_w / out.width)), Image.LANCZOS)
    return out.convert("RGB")
