"""Living tableau (motion style "living_tableau"): deterministic per-shot plan + camera geometry. No Gemini call.

Plan rules (pure, from the storyboard timeline):
- A scene is a run of shots joined by cuts (a dissolve or dip, i.e. a location change or a planned transition,
  starts a new scene).
- A character's entrance (pop-up book reveal) plays the first time it appears in a scene, and on any `walk_in`.
- Camera per shot, one of MOVES:
    last shot of the video             → pull_out (wins over every other rule)
    first shot of a scene              → establish_pan (static_breath when the previous shot already panned)
    a cast member speaks, and the main speaker differs from the previous shot's → push_in_speaker (on that speaker)
    otherwise                          → two_shot with ≥ 2 cast, else static_breath
  and never the same move on two consecutive shots (the next choice in ALTERNATIVES is taken).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

MOVES = ("establish_pan", "push_in_speaker", "two_shot", "pull_out", "static_breath")
PUSH_ZOOM = 1.25
PAN_ZOOM = 1.08
PULL_ZOOM = 1.22
TWO_SHOT_MAX = 1.15
TOP_SAFE, BOTTOM_SAFE = 0.06, 0.06  # border strips (65 / 1080 px) the head must stay below / feet above
HEAD_MARGIN = 0.035  # extra room above the head, fraction of the crop height


@dataclass
class ShotPlan:
    move: str
    speaker: str | None = None  # the speaking cast member a push_in targets (first cast speaker of the shot)
    scene: int = 0
    scene_start: bool = True
    entrants: list[str] = field(default_factory=list)  # characters that pop up in this shot, in stagger order


def _cast_keys(shot: dict) -> list[str]:
    return [c.get("characterKey") for c in shot.get("cast") or [] if c.get("characterKey")]


def plan_shots(spans) -> list[ShotPlan]:
    """spans: timeline ShotSpans (shot dict, lines with .target, trans_out). One ShotPlan per span."""
    plans: list[ShotPlan] = []
    scene, seen = -1, set()
    prev_speaker = None
    for i, sp in enumerate(spans):
        start = i == 0 or spans[i - 1].trans_out != "cut"
        if start:
            scene += 1
            seen = set()
            prev_speaker = None
        cast = _cast_keys(sp.shot)
        behaviours = {c.get("characterKey"): c.get("behavior") for c in sp.shot.get("cast") or []}
        entrants = [k for k in cast if k not in seen or behaviours.get(k) == "walk_in"]
        seen.update(cast)
        speakers = [ln.target for ln in sp.lines if ln.target in cast]
        speaker = speakers[0] if speakers else None
        prev = plans[-1].move if plans else None
        last = i == len(spans) - 1
        if last:
            move = "pull_out"
        elif start:
            move = "establish_pan" if prev != "establish_pan" else "static_breath"
        elif speaker and speaker != prev_speaker:
            move = "push_in_speaker"
        else:
            move = "two_shot" if len(cast) >= 2 else "static_breath"
        if move == prev and not last:
            move = next(m for m in _alternatives(move, start, len(cast), speaker) if m != prev)
        plans.append(ShotPlan(move=move, speaker=speaker, scene=scene, scene_start=start, entrants=entrants))
        if speaker:
            prev_speaker = speaker
    return plans


def _alternatives(move: str, start: bool, n_cast: int, speaker: str | None) -> list[str]:
    if start:
        return ["static_breath", "establish_pan"]
    two = ["two_shot"] if n_cast >= 2 else []
    push = ["push_in_speaker"] if speaker else []
    order = {"push_in_speaker": two + ["static_breath"], "two_shot": ["static_breath"] + push,
             "static_breath": two + push + ["establish_pan"], "establish_pan": ["static_breath"]}
    return order.get(move, []) + ["static_breath", "establish_pan"]


# ── camera geometry ──────────────────────────────────────────────────────────────────────────────────────────────
def ease_in_out_sine(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return 0.5 - 0.5 * math.cos(math.pi * x)


def max_zoom_for(box, W: float, H: float, want: float) -> float:
    """Largest zoom ≤ want at which `box` (x0, y0, x1, y1, world px) fits the crop with the head below the top
    border strip (+ margin) and the feet above the bottom strip."""
    if box is None:
        return want
    bw, bh = max(1.0, box[2] - box[0]), max(1.0, box[3] - box[1])
    usable = 1 - TOP_SAFE - BOTTOM_SAFE - HEAD_MARGIN
    return max(1.0, min(want, usable * H / bh, 0.92 * W / bw))


def crop_box(z: float, focus, W: float, H: float, box=None, follow: float = 1.0):
    """Crop (x0, y0, x1, y1) of the world at zoom z. The centre moves from the frame centre toward `focus` by
    `follow` (0..1); then, when `box` is given, it is shifted so the box's top (the head) stays under the top
    border strip and its bottom over the bottom strip; finally clamped inside the world."""
    cw, ch = W / z, H / z
    cx, cy = W / 2, H / 2
    if focus is not None:
        cx += (focus[0] - W / 2) * follow
        cy += (focus[1] - H / 2) * follow
    if box is not None:
        top_ok = box[1] - (TOP_SAFE + HEAD_MARGIN) * ch  # crop top must be at or above this
        bot_ok = box[3] + BOTTOM_SAFE * ch  # crop bottom must be at or below this
        y0 = cy - ch / 2
        if y0 > top_ok:
            cy -= y0 - top_ok
        if cy + ch / 2 < bot_ok and (bot_ok - ch / 2) - ch / 2 <= top_ok:
            cy = bot_ok - ch / 2
        x0, x1 = cx - cw / 2, cx + cw / 2
        if box[0] < x0:
            cx -= x0 - box[0]
        elif box[2] > x1:
            cx += box[2] - x1
    cx = min(max(cx, cw / 2), W - cw / 2)
    cy = min(max(cy, ch / 2), H - ch / 2)
    return (cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)


def camera_at(move: str, t: float, dur: float, W: float, H: float, *, speaker_box=None, cast_box=None, pan_dir: int = 1):
    """World crop box for `move` at shot time t."""
    u = ease_in_out_sine(t / max(0.1, dur))
    if move == "push_in_speaker" and speaker_box is not None:
        zt = max_zoom_for(speaker_box, W, H, PUSH_ZOOM)
        z = 1 + (zt - 1) * u
        focus = ((speaker_box[0] + speaker_box[2]) / 2, (speaker_box[1] + speaker_box[3]) / 2)
        return crop_box(z, focus, W, H, speaker_box, follow=(z - 1) / max(1e-3, zt - 1))
    if move == "two_shot" and cast_box is not None:
        zt = max_zoom_for((cast_box[0] - 0.04 * W, cast_box[1], cast_box[2] + 0.04 * W, cast_box[3]), W, H, TWO_SHOT_MAX)
        z = zt * (1 + 0.015 * u)  # framed from the first frame, a slow 1.5 % drift in
        z = min(z, max_zoom_for(cast_box, W, H, z))
        focus = ((cast_box[0] + cast_box[2]) / 2, (cast_box[1] + cast_box[3]) / 2)
        return crop_box(z, focus, W, H, cast_box)
    if move == "pull_out":
        zt = max_zoom_for(cast_box, W, H, PULL_ZOOM)
        z = zt - (zt - 1) * u
        focus = ((cast_box[0] + cast_box[2]) / 2, (cast_box[1] + cast_box[3]) / 2) if cast_box else None
        return crop_box(z, focus, W, H, cast_box, follow=(z - 1) / max(1e-3, zt - 1))
    if move == "establish_pan":
        z = PAN_ZOOM
        span = W - W / z  # the full room the crop can travel
        cx = W / 2 + pan_dir * span * (u - 0.5)
        return crop_box(z, (cx, H / 2), W, H)
    # static_breath: a barely-there 1.0 → 1.012 breath of the camera (7 s), centred on the cast
    z = 1 + 0.012 * (0.5 - 0.5 * math.cos(2 * math.pi * t / 7.0))
    focus = ((cast_box[0] + cast_box[2]) / 2, (cast_box[1] + cast_box[3]) / 2) if cast_box else None
    return crop_box(z, focus, W, H, cast_box, follow=0.5)
