"""Height table (PROMPTS §1.2, §3.8): assets/style/warli-heights.json + project overrides → pixel sizes.

Sizes are relative to a standing human (1.0). `*Length` keys (e.g. crocodileLength) are widths, not heights.
Shot size sets the tallest cast member's height (wide 20 %, medium 35 %, close 50 % of the frame); everyone and
every prop scales from it by the table.
"""

from __future__ import annotations

import json
from pathlib import Path

META = {"_note", "basePx", "frameH", "groundLine"}
SHOT_SIZE_FRAC = {"wide": 0.20, "medium": 0.35, "close": 0.50}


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
    A length key as the tallest member is treated by its standing height: a third of its length."""
    def standing(k: str) -> float:
        v = table["values"][k]
        return v / 3 if is_length(k) else v

    target = SHOT_SIZE_FRAC[shot_size] * frame_h
    return table["values"][key] * target / standing(tallest_key)
