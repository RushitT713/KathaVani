"""S1e compose — brightness cut-outs (+outline/shadow), plate decomposition, frame/ground detection, cut-out comparison.

Run (after generate.mjs): worker\\.venv\\Scripts\\python scripts/spikes/s1e/compose.py
Outputs in storage/spikes/s1e/:
  cutouts/<id>.png         final sprite: paint-white figure + 3 px dark-wall outline + soft shadow (pairs share a bbox)
  cutouts-plain/<id>.png   brightness alpha only (no outline)
  plate-paint.png          plate paint layer (RGBA, white with alpha)   plate-texture.png  wall luminance texture (L, 128 = 1.0)
  plate-flat.png           paint over a flat #8B4A2B wall              cutout-compare.png  S1d colour key vs S1e
  compose.json             timings, keys, frame detector, ground line
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
sys.path.insert(0, str(ROOT / "scripts" / "spikes" / "s1d"))
from kv_worker.media.frame_detect import detect_frame  # noqa: E402
from compose import checker, cut_colourkey, font, trim  # noqa: E402  (S1d helpers)

OUT = ROOT / "storage" / "spikes" / "s1e"
PAINT = np.array([243, 237, 226], np.float32)  # #F3EDE2
WALL = (139, 74, 43)  # #8B4A2B
LUMA = np.array([0.299, 0.587, 0.114], np.float32)

# Chosen after visual review (re-rolls replace the originals).
CHOSEN = {
    "jackal-talk_a": "jackal-talk_a", "jackal-talk_b": "jackal-talk_b",
    "jackal-walk_a": "jackal-walk_a", "jackal-walk_b": "jackal-walk_b",
    "jackal-scared": "jackal-scared",
    "crocodile-swim_a": "crocodile-swim_a", "crocodile-swim_b": "crocodile-swim_b2",
    "banyan": "banyan", "plate": "plate-pano-b",
}
PAIRS = [("jackal-talk_a", "jackal-talk_b"), ("jackal-walk_a", "jackal-walk_b"), ("crocodile-swim_a", "crocodile-swim_b")]


def smoothstep(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def wall_key(a: np.ndarray, whole: bool = False) -> np.ndarray:
    """Median wall colour: border strips for single figures, the whole image for plates (wall dominates)."""
    if whole:
        return np.median(a.reshape(-1, 3), axis=0)
    b = np.concatenate([a[:16].reshape(-1, 3), a[-16:].reshape(-1, 3), a[:, :16].reshape(-1, 3), a[:, -16:].reshape(-1, 3)])
    return np.median(b, axis=0)


def brightness_cut(img: Image.Image, whole_key: bool = False, lo: float = 25, span: float = 70) -> tuple[Image.Image, dict]:
    """Alpha from luminance above the wall; RGB = paint white x brush texture. Non-white marks drop out."""
    a = np.asarray(img.convert("RGB"), np.float32)
    key = wall_key(a, whole_key)
    lum, key_lum = a @ LUMA, float(key @ LUMA)
    alpha = smoothstep((lum - key_lum - lo) / span)
    am = Image.fromarray((alpha * 255).astype(np.uint8))
    # drop isolated wall specks: opening (min 5, max 5) finds real strokes; keep alpha only near them
    keep = am.filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MaxFilter(5)).point(lambda v: 255 if v > 64 else 0).filter(ImageFilter.MaxFilter(11))
    am = Image.fromarray(np.minimum(np.asarray(am), np.asarray(keep)))
    alpha = np.asarray(am.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255
    paint_lum = lum[alpha > 0.9]
    p_lo, p_hi = (np.percentile(paint_lum, 5), np.percentile(paint_lum, 99)) if paint_lum.size > 100 else (key_lum, 255.0)
    tex = 0.88 + 0.12 * np.clip((lum - p_lo) / max(p_hi - p_lo, 1), 0, 1)
    rgb = np.clip(PAINT[None, None] * tex[..., None], 0, 255)
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA"), {"key": [int(v) for v in key], "keyLum": round(key_lum, 1), "paintP5P99": [round(float(p_lo), 1), round(float(p_hi), 1)]}


def outline_shadow(cut: Image.Image, wall=WALL, px: int = 3, pad: int = 16) -> Image.Image:
    """3 px dark-wall outline + soft drop shadow behind the figure."""
    w, h = cut.size
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    a = Image.new("L", canvas.size, 0)
    a.paste(cut.getchannel("A"), (pad, pad))
    dil = a.filter(ImageFilter.MaxFilter(2 * px + 1)).filter(ImageFilter.GaussianBlur(0.7))
    shadow = Image.new("L", canvas.size, 0)
    shadow.paste(dil, (4, 5))
    shadow = shadow.filter(ImageFilter.GaussianBlur(6)).point(lambda v: int(v * 0.35))
    canvas.alpha_composite(Image.merge("RGBA", (*(Image.new("L", canvas.size, 0),) * 3, shadow)))
    dark = tuple(int(c * 0.45) for c in wall)
    canvas.alpha_composite(Image.merge("RGBA", (*(Image.new("L", canvas.size, c) for c in dark), dil)))
    canvas.alpha_composite(cut, (pad, pad))
    return canvas


def bbox(img: Image.Image, thr: int = 24):
    return img.getchannel("A").point(lambda v: 255 if v > thr else 0).getbbox()


def union(b1, b2):
    return (min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3]))


def ground_line(alpha: np.ndarray, lo: float = 0.4, hi: float = 0.92) -> dict:
    """Row band with the widest horizontal white run; the ground is its top edge."""
    h = alpha.shape[0]
    cover = (alpha > 0.5).mean(axis=1)
    r0, r1 = int(h * lo), int(h * hi)
    best = r0 + int(np.argmax(cover[r0:r1]))
    if cover[best] < 0.5:
        return {"found": False, "y": None, "cover": round(float(cover[best]), 3)}
    top = best
    while top > 0 and cover[top - 1] > 0.5 * cover[best]:
        top -= 1
    return {"found": True, "y": int(top), "frac": round(top / h, 4), "cover": round(float(cover[best]), 3)}


def plate(rep: dict) -> None:
    img = Image.open(OUT / f"{CHOSEN['plate']}.png").convert("RGB")
    fr = detect_frame(img).to_dict()
    rep["frame"] = fr
    # Warli rule: a "margin" whose colour is the wall itself is just empty wall, not a frame.
    key = wall_key(np.asarray(img, np.float32), whole=True)
    a0 = np.asarray(img, np.float32)
    ignored = []
    for side, kind in fr["kinds"].items():
        n = fr["insets"][side]
        if kind == "margin" and n:
            strip = {"top": a0[:n], "bottom": a0[-n:], "left": a0[:, :n], "right": a0[:, -n:]}[side]
            if np.linalg.norm(np.median(strip.reshape(-1, 3), axis=0) - key) < 25:
                fr["insets"][side] = 0
                ignored.append(side)
    fr["wallMarginsIgnored"] = ignored
    fr["hasFrame"] = any(fr["insets"].values())
    if fr["hasFrame"]:
        i = fr["insets"]
        img = img.crop((i["left"], i["top"], img.width - i["right"], img.height - i["bottom"]))
    t0 = time.time()
    paint, info = brightness_cut(img, whole_key=True)
    a = np.asarray(img, np.float32)
    alpha = np.asarray(paint.getchannel("A"), np.float32) / 255
    # wall luminance texture (cracks, mottling) relative to the key, paint areas filled with 1.0
    ratio = np.clip((a @ LUMA) / info["keyLum"], 0.7, 1.25)
    ratio = np.where(alpha > 0.05, 1.0, ratio)
    tex = Image.fromarray(np.clip(ratio * 128, 0, 255).astype(np.uint8), "L").filter(ImageFilter.MedianFilter(5))
    paint.save(OUT / "plate-paint.png")
    tex.save(OUT / "plate-texture.png")
    flat = Image.new("RGBA", img.size, WALL + (255,))
    flat.alpha_composite(paint)
    flat.convert("RGB").save(OUT / "plate-flat.png")
    gl = ground_line(alpha)
    rep["plate"] = {"source": CHOSEN["plate"], "size": list(img.size), **info, "groundLine": gl, "seconds": round(time.time() - t0, 2)}


def main() -> None:
    (OUT / "cutouts").mkdir(exist_ok=True)
    (OUT / "cutouts-plain").mkdir(exist_ok=True)
    rep: dict = {"chosen": CHOSEN, "cutouts": {}}
    plain, timings = {}, {}
    for role, src in CHOSEN.items():
        if role == "plate":
            continue
        t0 = time.time()
        cut, info = brightness_cut(Image.open(OUT / f"{src}.png"))
        timings[role] = round(time.time() - t0, 3)
        plain[role] = cut
        rep["cutouts"][role] = {"source": src, **info, "seconds": timings[role]}

    # Pairs share one crop box so swapping frames never jitters.
    boxes = {r: bbox(c) for r, c in plain.items()}
    for a, b in PAIRS:
        u = union(boxes[a], boxes[b])
        boxes[a] = boxes[b] = u
    for role, cut in plain.items():
        c = cut.crop(boxes[role])
        c.save(OUT / "cutouts-plain" / f"{role}.png")
        final = outline_shadow(c)
        final.save(OUT / "cutouts" / f"{role}.png")
        rep["cutouts"][role]["box"] = list(boxes[role])
        rep["cutouts"][role]["sprite"] = list(final.size)

    plate(rep)
    compare(rep)
    (OUT / "compose.json").write_text(json.dumps(rep, indent=2), encoding="utf-8")
    print(json.dumps(rep, indent=1))


def compare(rep: dict) -> None:
    """S1d colour key vs S1e brightness vs S1e + outline/shadow, on checker and on the busiest plate crop."""
    plate_img = Image.open(OUT / "plate-flat.png").convert("RGBA")
    pa = np.asarray(Image.open(OUT / "plate-paint.png").getchannel("A"), np.float32)
    # busiest 600x600-ish window along the top half (most white paint)
    cw, ch = 520, 520
    best, bx = -1.0, 0
    for x in range(0, plate_img.width - cw, 32):
        s = pa[:ch, x:x + cw].mean()
        if s > best:
            best, bx = s, x
    gl = rep["plate"]["groundLine"]
    y0 = max(0, (gl["y"] or int(plate_img.height * 0.6)) - ch + 40)
    busy = plate_img.crop((bx, y0, bx + cw, y0 + ch))
    rep["compareCrop"] = [bx, y0, cw, ch]

    rows = [("jackal-talk_b", CHOSEN["jackal-talk_b"]), ("crocodile-swim_a", CHOSEN["crocodile-swim_a"])]
    cols = ["S1d colour key", "S1e brightness", "S1e + outline + shadow"]
    cell, pad, top = 300, 10, 70
    sheet = Image.new("RGB", (pad + 6 * (cell + pad), top + len(rows) * (cell + 30 + pad)), (250, 245, 234))
    d = ImageDraw.Draw(sheet)
    d.text((pad, 10), "Cut-out comparison: left three on checkerboard, right three on the busiest plate crop", fill=(40, 30, 20), font=font(20, True))
    for i, c in enumerate(cols * 2):
        d.text((pad + i * (cell + pad), 42), c, fill=(110, 60, 30), font=font(15, True))
    for r, (role, src) in enumerate(rows):
        src_img = Image.open(OUT / f"{src}.png").convert("RGB")
        ck, _ = cut_colourkey(src_img, "#8B4A2B")
        ck = trim(ck)
        variants = [ck, Image.open(OUT / "cutouts-plain" / f"{role}.png"), Image.open(OUT / "cutouts" / f"{role}.png")]
        y = top + r * (cell + 30 + pad)
        for i, v in enumerate(variants):
            v = v.copy()
            v.thumbnail((cell - 20, cell - 20))
            for j, bg in enumerate([checker((cell, cell)).convert("RGBA"), busy.resize((cell, cell))]):
                tile = bg.copy()
                tile.alpha_composite(v, ((cell - v.width) // 2, cell - v.height - 10))
                sheet.paste(tile.convert("RGB"), (pad + (j * 3 + i) * (cell + pad), y))
        d.text((pad, y + cell + 4), role, fill=(40, 30, 20), font=font(14, True))
    sheet.save(OUT / "cutout-compare.png")


if __name__ == "__main__":
    main()
