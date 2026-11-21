"""Detect a built-in frame on a generated background plate (S1b).

Klein tends to paint plates as a framed panel: a blank cream margin and/or a straight rule or
ornamental band near the edges. The compositor needs full-bleed plates (the border is overlaid at
render time), so this reports whether a frame is present and how far to inset to remove it.

Only meant for plates/landscapes: character sheets have plain backgrounds by design.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np
from PIL import Image

SIDES = ("top", "bottom", "left", "right")


@dataclass
class FrameResult:
    hasFrame: bool
    insets: dict = field(default_factory=dict)  # px to trim per side
    kinds: dict = field(default_factory=dict)  # side -> "margin" | "edge" | None
    reason: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


def _luma(img: Image.Image) -> np.ndarray:
    a = np.asarray(img.convert("RGB"), dtype=np.float32)
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def _lines_from_edge(luma: np.ndarray, side: str) -> np.ndarray:
    """Rows/cols ordered from the given edge inward, each as one line of pixels."""
    if side == "top":
        return luma
    if side == "bottom":
        return luma[::-1]
    if side == "left":
        return luma.T
    return luma.T[::-1]


def _scan_side(lines: np.ndarray, depth: int, std_max: float, edge_delta: float, edge_frac: float) -> tuple[int, str | None]:
    """Return (inset, kind) for one side. inset 0 = nothing found."""
    window = lines[:depth]
    # trim 3% at each end of the line so a frame on the perpendicular sides doesn't spoil the stats
    trim = max(1, int(window.shape[1] * 0.03))
    window = window[:, trim:-trim]

    # (a) uniform margin: consecutive low-variance lines from the very edge
    stds = window.std(axis=1)
    margin = 0
    while margin < len(stds) and stds[margin] < std_max:
        margin += 1

    # (b) straight edge: a line boundary where most pixels change sharply (rule or band edge);
    # compare lines 2 apart so a 1-px anti-aliased edge still registers.
    diffs = np.abs(window[2:] - window[:-2]) > edge_delta
    frac = diffs.mean(axis=1)
    edges = np.nonzero(frac >= edge_frac)[0]
    innermost_edge = int(edges.max()) + 3 if edges.size else 0

    min_margin = max(3, int(lines.shape[0] * 0.01))
    if margin >= min_margin and margin >= innermost_edge:
        return margin, "margin"
    if innermost_edge:
        return innermost_edge, "edge"
    return 0, None


def detect_frame(img: Image.Image, max_depth: float = 0.15, std_max: float = 10.0, edge_delta: float = 40.0,
                 edge_frac: float = 0.85) -> FrameResult:
    luma = _luma(img)
    h, w = luma.shape
    insets, kinds = {}, {}
    for side in SIDES:
        lines = _lines_from_edge(luma, side)
        depth = int((h if side in ("top", "bottom") else w) * max_depth)
        inset, kind = _scan_side(lines, depth, std_max, edge_delta, edge_frac)
        insets[side], kinds[side] = inset, kind
    flagged = [s for s in SIDES if kinds[s]]
    wide_margin = [s for s in flagged if kinds[s] == "margin" and insets[s] >= 0.02 * (h if s in ("top", "bottom") else w)]
    has = len(flagged) >= 2 or bool(wide_margin)
    if has:
        reason = ", ".join(f"{s}: {kinds[s]} {insets[s]}px" for s in flagged)
    else:
        reason = "full-bleed" if not flagged else f"single weak edge ({flagged[0]}) ignored"
    return FrameResult(hasFrame=has, insets=insets if has else {s: 0 for s in SIDES}, kinds=kinds, reason=reason)
