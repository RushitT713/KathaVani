"""Layers: the repainted RGBA loader (reference engine.load_layer) and cutout.diff (reference cutout.py).

cut_diff(full, empty): |FULL − EMPTY| where the full image has white paint → strokes grouped into figures (opening,
closing, hole fill, dilation) → one RGBA layer per figure ≥ min_area px, alpha = soft white paint inside the figure.
Layers are sorted left → right; x, y are their exact painted position in the set image.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as nd

MIN_AREA = 4000
PAINT = (240.0, 228.0, 212.0)


def load_bg(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB")).astype(np.float32)


def to_layer(rgba: np.ndarray, paint=PAINT) -> np.ndarray:
    """uint8/float RGBA → float32 (h, w, 4): rgb = flat paint (no red fringe), alpha 0..1."""
    a = rgba.astype(np.float32)
    rgb = np.broadcast_to(np.asarray(paint, np.float32), a[..., :3].shape)
    return np.dstack([rgb, a[..., 3:] / 255.0]).astype(np.float32)


def load_layer(path: Path, paint=PAINT) -> np.ndarray:
    return to_layer(np.asarray(Image.open(path).convert("RGBA")), paint)


def cut_diff(full: np.ndarray | Path, empty: np.ndarray | Path, *, min_area: int = MIN_AREA) -> list[dict]:
    """Returns [{rgba (uint8 h×w×4), x, y, w, h, area}] left → right."""
    A = np.asarray(Image.open(full).convert("RGB") if isinstance(full, (str, Path)) else full).astype(np.int16)
    Bi = Image.open(empty).convert("RGB") if isinstance(empty, (str, Path)) else Image.fromarray(np.asarray(empty, np.uint8))
    if Bi.size != (A.shape[1], A.shape[0]):
        Bi = Bi.resize((A.shape[1], A.shape[0]), Image.LANCZOS)
    B = np.asarray(Bi).astype(np.int16)
    lum = A.mean(2)
    d = np.abs(A - B).sum(2)
    m = (d > 110) & (lum > 150)
    m = nd.binary_opening(m, iterations=1)
    blob = nd.binary_closing(m, iterations=6)
    blob = nd.binary_fill_holes(blob)
    blob = nd.binary_dilation(blob, iterations=4)
    lab, _ = nd.label(blob)
    out = []
    for i, sl in enumerate(nd.find_objects(lab), 1):
        if sl is None:
            continue
        region = lab[sl] == i
        area = int(region.sum())
        if area < min_area:
            continue
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        alpha = np.clip((lum[sl] - 110) / 90, 0, 1) * region
        alpha = cv2.GaussianBlur(alpha.astype(np.float32), (0, 0), 0.6)
        rgba = np.dstack([A[sl].clip(0, 255), alpha * 255]).astype(np.uint8)
        out.append({"rgba": rgba, "x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0), "area": area})
    out.sort(key=lambda o: o["x"])
    return out


def file_hash(path: Path) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def cut_cached(full: Path, empty: Path, cache: Path, *, min_area: int = MIN_AREA) -> list[dict]:
    """cut_diff with the layers written to cache/<hash>/objN.png; returns [{file, x, y, w, h, area}]."""
    key = hashlib.sha1(f"{file_hash(full)}:{file_hash(empty)}:{min_area}:v1".encode()).hexdigest()[:16]
    d = cache / key
    meta = d / "layers.json"
    if not meta.is_file():
        d.mkdir(parents=True, exist_ok=True)
        rows = []
        for k, o in enumerate(cut_diff(full, empty, min_area=min_area)):
            Image.fromarray(o["rgba"], "RGBA").save(d / f"obj{k}.png")
            rows.append({"name": f"obj{k}.png", **{x: o[x] for x in ("x", "y", "w", "h", "area")}})
        meta.write_text(json.dumps(rows, indent=1), encoding="utf-8")
    rows = json.loads(meta.read_text(encoding="utf-8"))
    return [{"file": str((d / r["name"]).resolve()), **{k: v for k, v in r.items() if k != "name"}} for r in rows]
