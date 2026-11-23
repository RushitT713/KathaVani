"""Height table (PROMPTS §1.2, §3.8): assets/style/warli-heights.json + project overrides → pixel sizes.

Sizes are relative to a standing human (1.0). `*Length` keys (e.g. crocodileLength) are widths, not heights.
Shot size is a camera zoom on the whole scene (M3 review): the scene is laid out at wide scale (tallest cast member
= 32 % of the frame height), and medium/close crop into it (x1.6 / x2.2), plate and figures together. The compositor may
pull the zoom back so no single character exceeds half the frame (composite.py).
"""

from __future__ import annotations

import json
from pathlib import Path

META = {"_note", "basePx", "frameH", "groundLine"}
WIDE_FRAC = 0.32  # tallest cast member at the wide (zoom 1) scale (was 0.20 until 2026-11-23)
LENGTH_DIV = 1.95  # a *Length key stands as length / LENGTH_DIV: a lone crocodile = 35 % of the frame width at wide
ZOOM = {"wide": 1.0, "medium": 1.6, "close": 2.2}
SHOT_SIZE_FRAC = {k: round(WIDE_FRAC * z, 4) for k, z in ZOOM.items()}  # nominal tallest-member height per shot size


def load_heights(path: Path | str, overrides: dict | None = None) -> dict:
    table = json.loads(Path(path).read_text(encoding="utf-8"))
    values = {k: float(v) for k, v in table.items() if k not in META and isinstance(v, (int, float))}
    for k, v in (overrides or {}).items():
        if k in META or not isinstance(v, (int, float)) or v <= 0:
            continue
        values[k] = float(v)
    ground = float((overrides or {}).get("groundLine", table.get("groundLine", 0.70)))
    return {"basePx": float(table.get("basePx", 300)), "frameH": float(table.get("frameH", 1080)), "groundLine": ground, "values": values}


def is_length(key: str) -> bool:
    return key.endswith("Length")


def base_px(table: dict, key: str, frame_h: int) -> float:
    """S1e scale: rel x basePx at frameH, scaled to the output frame height."""
    return table["values"][key] * table["basePx"] * frame_h / table["frameH"]


def figure_px(table: dict, key: str, shot_size: str, tallest_key: str, frame_h: int) -> float:
    """Pixel size (height, or width for *Length keys) of `key` in a shot whose tallest member is `tallest_key`.
    A length key as the tallest member is treated by its standing height: length / LENGTH_DIV."""
    def standing(k: str) -> float:
        v = table["values"][k]
        return v / LENGTH_DIV if is_length(k) else v

    target = SHOT_SIZE_FRAC[shot_size] * frame_h
    return table["values"][key] * target / standing(tallest_key)
