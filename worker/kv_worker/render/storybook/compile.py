"""Director plan → storybook plan (kathavani-storybook/1), deterministically (docs/DIRECTOR.md § Compiler).

compile_plan(director, lines, images, cuts, set_size) turns the Scene Director's scenes → beats (who is where, in
which pose, with which effect tags and camera intent) plus the approved images and the voiced lines into the plan the
storybook renderer plays. Rules:
- one storybook scene per director scene; its set = the approved `set:<location>` image; lines in order;
- a beat's figures = the cut-outs of its `beat:<id>` image against the set, matched to the beat's characters by
  position (left → right); a character's first beat in a scene → pop-up (first beat: after the lead, staggered;
  later beats: 0.3 s into the beat's first line); a later beat with a different image → a pose swap at its first line;
  a character absent from every later beat of the scene → exit (fade) when it leaves;
- scene `enter`: "popup" (default) or "none" (the first beat's figures are already there; the default for a scene that
  returns to an earlier location);
- a beat `transform` {from, to, at}: the `from` figure flashes and crossfades into the `to` figure cut from the
  `beat:<id>_to` image at the same place (one actor: `to` then answers to that actor for the rest of the scene);
- camera from intents (wide | two-shot | push:<id>); the framing rules in camera.py do the rest;
- effects from tags with default parameters; titles: the opening title (sky, first scene) and the moral (last scene,
  after the last line, after the final pull-out); a music bed, per-scene ambience, whoosh on pop-ups.
The result is validated by parse_plan; compile never writes files.
"""

from __future__ import annotations

import re
from typing import Callable

from .plan import parse_plan

VERSION = "kathavani-storybook/1"
POS_X = {"left": 0.15, "centre-left": 0.33, "centre": 0.5, "centre-right": 0.67, "right": 0.85}
POS_RANK = {p: i for i, p in enumerate(POS_X)}
MUSIC = "assets/audio/music/indian-music-with-sitar-tanpura-and-sarangi.mp3"
NARRATOR_TEMPO, SPEAKER_TEMPO = 1.12, 1.06
OPEN_LEAD, LEAD, TAIL, END_TAIL = 4.2, 1.4, 1.2, 5.5
PUSH_ZOOM, TWO_SHOT_ZOOM = 1.3, 1.15
TRANSFORM_XFADE, TRANSFORM_FLASH = 0.6, 0.3  # the crossfade starts at `at`; the flash peaks 0.3 s later


class CompileError(ValueError):
    pass


def match_figures(chars: list[dict], boxes: list[dict], width: float) -> dict[str, int]:
    """Director characters (id, position) → cut-out index. Same count: by left→right order; otherwise each character
    takes the free cut-out nearest its position."""
    if not chars:
        return {}
    if len(boxes) < len(chars):
        raise CompileError(f"{len(chars)} character(s) but only {len(boxes)} figure(s) were cut out")
    order = sorted(chars, key=lambda c: (POS_RANK.get(c["position"], 2), chars.index(c)))
    if len(boxes) == len(chars):
        return {c["id"]: i for i, c in enumerate(order)}
    free = list(range(len(boxes)))
    out = {}
    for c in order:
        want = POS_X.get(c["position"], 0.5) * width
        best = min(free, key=lambda i: abs(boxes[i]["x"] + boxes[i]["w"] / 2 - want))
        out[c["id"]] = best
        free.remove(best)
    return out


def _after(base, off: float):
    """A time ref `off` seconds after base (a line id, or None = scene start)."""
    return round(off, 2) if base is None else f"{base}+{off:.2f}"


def shift_ref(ref, dt: float):
    """A time ref moved by dt seconds ("L13.end-1.2" + 0.3 → "L13.end-0.90"; 2.0 + 0.3 → 2.3)."""
    if isinstance(ref, (int, float)):
        return round(ref + dt, 2)
    m = re.fullmatch(r"(.*?)([+-]\d+(?:\.\d+)?)?", str(ref).strip())
    base, off = m.group(1), float(m.group(2) or 0) + dt
    return base if abs(off) < 1e-9 else f"{base}{off:+.2f}"


def scene_aliases(beats: list[dict]) -> dict[str, str]:
    """Transforms of one scene: the character it becomes → the actor (cast key) it plays on."""
    alias: dict[str, str] = {}
    for b in beats:
        t = b.get("transform")
        if t:
            alias[t["to"]] = alias.get(t["from"], t["from"])
    return alias


def _effect(tag: dict, first: str, last: str, scene_first_beat: bool, pop_at: dict[str, tuple], W: int) -> dict | None:
    t, tgt = tag["type"], tag.get("target") or None
    start = 0.3 if scene_first_beat else first
    if t == "rain":
        return {"type": "rain", "from": 0.2 if scene_first_beat else first, "to": f"{last}.end", "fade": 1.5}
    if t == "sun":
        return {"type": "sun", "from": start, "x": W / 2, "y": 120, "r": 240, "strength": 0.3, "rise": 0 if scene_first_beat else 2.0}
    if t == "birds":
        return {"type": "birds", "from": start}
    if t == "leaves":
        return {"type": "leaves", "from": start, "count": 14, "wind": 6}
    if t == "stars":
        return {"type": "stars", "from": start}
    if t == "glow":
        at = _after(pop_at[tgt][0], pop_at[tgt][1] + 0.4) if tgt in pop_at else f"{first}+0.8"
        return {"type": "glow", "target": tgt, "at": at, "width": 1.4, "r": 300, "strength": 0.8}
    if t == "flash":
        return {"type": "flash", "target": tgt, "at": f"{first}@0.5", "width": 0.8, "r": 600, "strength": 1.0}
    if t == "shake":
        return {"type": "shake", "at": f"{first}+0.2"}
    if t == "ash":
        return {"type": "ash", "target": tgt, "at": f"{first}+0.25", "dur": 2.4}
    return None


def compile_plan(director: dict, lines: list[dict], images: dict[str, str], cut: Callable[[str, str], list[dict]],
                 set_size: Callable[[str], tuple[int, int]], *, title: str | None = None) -> dict:
    """director: kathavani-director/1 data; lines: [{id, speaker ("narrator" | character id), text, audio}] in script
    order; images: slot → plan path ("set:<loc>", "beat:<beatId>"); cut(full, empty) → cut-out boxes sorted left→right
    [{x, y, w, h}]; set_size(path) → (W, H). Returns the validated storybook plan."""
    line_of = {ln["id"]: ln for ln in lines}
    used = [lid for s in director["scenes"] for b in s["beats"] for lid in b["lines"]]
    missing = [lid for lid in used if lid not in line_of]
    if missing:
        raise CompileError(f"lines without a voiced take: {', '.join(missing)}")
    plan_lines = {lid: {"speaker": line_of[lid]["speaker"], "text": line_of[lid]["text"], "audio": line_of[lid]["audio"]} for lid in used}
    speakers = {ln["speaker"] for ln in plan_lines.values()}
    tempo = {"*": SPEAKER_TEMPO, **({"narrator": NARRATOR_TEMPO} if "narrator" in speakers else {})}
    scenes = []
    seen_locations: set[str] = set()
    n_scenes = len(director["scenes"])
    for si, ds in enumerate(director["scenes"]):
        first_scene, last_scene = si == 0, si == n_scenes - 1
        set_ref = images.get(f"set:{ds['location']}")
        if not set_ref:
            raise CompileError(f"scene {ds['id']}: no approved set image for location {ds['location']}")
        W, H = set_size(set_ref)
        cast: dict[str, dict] = {}
        swaps: list[dict] = []
        effects: list[dict] = []
        camera: list[dict] = []
        sfx: list[dict] = []
        current: dict[str, tuple[str, int]] = {}  # character → (beat image, index) on stage
        boxes_of: dict[str, dict] = {}  # character → current cut box (for two-shot points)
        beats = ds["beats"]
        alias = scene_aliases(beats)
        key_of = lambda cid: alias.get(cid, cid)  # noqa: E731
        later = [{key_of(c["id"]) for b in beats[k + 1:] for c in b["characters"]} for k in range(len(beats))]
        enter = ds.get("enter") or ("none" if ds["location"] in seen_locations else "popup")
        seen_locations.add(ds["location"])
        prev_cam = None if first_scene else ("wide", None)
        if first_scene:
            camera.append({"at": 0, "target": {"x": W / 2, "y": (W / (16 / 9)) / 2}})  # top of the set: the title's sky
        else:
            camera.append({"at": 0, "target": "wide"})
        for bi, b in enumerate(beats):
            first, last = b["lines"][0], b["lines"][-1]
            n_pop = 0  # pop-ups of one beat are staggered by 0.45 s
            pop_at: dict[str, tuple] = {}
            if b["characters"]:
                full = images.get(f"beat:{b['id']}")
                if not full:
                    raise CompileError(f"beat {b['id']}: no approved beat image")
                boxes = cut(full, set_ref)
                idx = match_figures(b["characters"], boxes, W)
                for c in b["characters"]:
                    cid, ref = key_of(c["id"]), (full, idx[c["id"]])
                    boxes_of[cid] = boxes[idx[c["id"]]]
                    if cid not in cast and bi == 0 and enter == "none":
                        cast[cid] = {"image": {"cut": full, "index": idx[c["id"]]}, "enter": "none", "phase": round(0.4 + 0.7 * len(cast), 2)}
                    elif cid not in cast:
                        base, off = (None, 0.6 + 0.45 * n_pop) if bi == 0 and not first_scene else (first, (0.4 if bi == 0 else 0.3) + 0.45 * n_pop)
                        at = _after(base, off)
                        n_pop += 1
                        cast[cid] = {"image": {"cut": full, "index": idx[c["id"]]}, "enter": "popup", "at": at, "phase": round(0.4 + 0.7 * len(cast), 2)}
                        pop_at[cid] = (base, off)
                        sfx.append({"name": "whoosh-2", "at": at, "gainDb": -10})
                    elif current.get(cid) != ref:
                        swaps.append({"character": cid, "image": {"cut": full, "index": idx[c["id"]]}, "at": first})
                    current[cid] = ref
                t = b.get("transform")
                if t:
                    after = images.get(f"beat:{b['id']}_to")
                    if not after:
                        raise CompileError(f"beat {b['id']}: no approved transform image (beat:{b['id']}_to)")
                    chars2 = [dict(c, id=t["to"]) if c["id"] == t["from"] else c for c in b["characters"]]
                    boxes2 = cut(after, set_ref)
                    k2 = match_figures(chars2, boxes2, W)[t["to"]]
                    actor = key_of(t["from"])
                    swaps.append({"character": actor, "image": {"cut": after, "index": k2}, "at": t["at"], "xfade": TRANSFORM_XFADE})
                    effects.append({"type": "flash", "target": actor, "at": shift_ref(t["at"], TRANSFORM_FLASH), "width": 0.8, "r": 600, "strength": 1.0})
                    sfx.append({"name": "whoosh-2", "at": t["at"], "gainDb": -9})
                    current[actor], boxes_of[actor] = (after, k2), boxes2[k2]
            # exits: on stage, not in this beat, never back in this scene
            here = {key_of(c["id"]) for c in b["characters"]}
            for cid in list(current):
                if cid not in here and cid not in later[bi] and "exit" not in cast[cid] and "ash" not in cast[cid]:
                    if not any(e["type"] == "ash" and e.get("target") == cid for e in effects):
                        cast[cid]["exit"] = {"at": first, "dur": 0.6}
                    current.pop(cid)
            for tag in b.get("effects", []):
                tag = dict(tag, target=key_of(tag["target"])) if tag.get("target") else tag
                e = _effect(tag, first, last, bi == 0, {k: v for k, v in pop_at.items()}, W)
                if e and not any(x["type"] == e["type"] and x.get("target") == e.get("target") and e["type"] in ("rain", "sun", "birds", "leaves", "stars") for x in effects):
                    effects.append(e)
                    if e["type"] in ("shake", "ash"):
                        sfx.append({"name": "thud", "at": e["at"], "gainDb": -8})
            # camera intent
            intent = (b.get("camera") or "wide").strip()
            if intent.startswith("push:"):
                intent = "push:" + key_of(intent[5:])
            key: dict
            if intent.startswith("push:") and intent[5:] in here:
                key = {"at": f"{first}+0.6", "target": intent[5:], "zoom": PUSH_ZOOM, "until": f"{last}.end", "drift": 0.02}
            elif intent == "two-shot" and len(here) >= 2:
                bx = [boxes_of[c] for c in here if c in boxes_of]
                x0, x1 = min(o["x"] for o in bx), max(o["x"] + o["w"] for o in bx)
                y0, y1 = min(o["y"] for o in bx), max(o["y"] + o["h"] for o in bx)
                key = {"at": f"{first}+0.4", "target": {"x": round((x0 + x1) / 2), "y": round((y0 + y1) / 2)}, "zoom": TWO_SHOT_ZOOM}
            else:
                key = {"at": f"{first}+0.2" if bi else f"{first}", "target": "wide"}
            sig = (str(key["target"]), key.get("zoom"))
            if sig != prev_cam:
                camera.append(key)
                prev_cam = sig
        if last_scene:
            lastline = beats[-1]["lines"][-1]
            camera.append({"at": f"{lastline}.end+0.5", "target": {"x": W / 2, "y": (W / (16 / 9)) / 2}, "travel": 2.5})
        scene = {"id": ds["id"], "location": set_ref, "lead": OPEN_LEAD if first_scene else LEAD, "gap": 0.45,
                 "tail": END_TAIL if last_scene else TAIL, "lines": [lid for b in beats for lid in b["lines"]],
                 "cast": cast, "swaps": swaps, "effects": effects, "camera": camera, "titles": [],
                 "ambience": [{"name": "rain" if any(e["type"] == "rain" for e in effects) else "birds-day-2", "from": 0, "to": "end"}],
                 "sfx": sfx}
        if first_scene and director.get("opening_title_gu"):
            scene["titles"] += [{"text": director["opening_title_gu"], "size": 150, "y": 300, "from": 0.5, "to": 3.9},
                                {"text": "કથાવાણી", "size": 46, "y": 520, "from": 1.2, "to": 3.9}]
        if last_scene and director.get("moral_gu"):
            lastline = beats[-1]["lines"][-1]
            scene["titles"] += [{"text": director["moral_gu"], "size": 78, "y": 70, "from": f"{lastline}.end+0.6", "to": "end", "fadeIn": 1.0, "fadeOut": 0},
                                {"text": "— કથાવાણી —", "size": 44, "y": 250, "from": f"{lastline}.end+1.4", "to": "end", "fadeIn": 1.0, "fadeOut": 0}]
        scenes.append(scene)
    raw = {"version": VERSION, "title": title or director.get("title_gu") or "", "fps": 30, "xfade": 0.7,
           "voice": {"maxGap": 0.45, "lufs": -16, "tempo": tempo}, "lines": plan_lines,
           "music": {"file": MUSIC, "gainDb": -21, "fade": 2.5}, "scenes": scenes}
    # the moral is the last line's own subtitle when it repeats it word for word
    if director.get("moral_gu") and used and plan_lines[used[-1]]["text"].strip() == director["moral_gu"].strip():
        plan_lines[used[-1]]["subtitle"] = False
    return parse_plan(raw)
