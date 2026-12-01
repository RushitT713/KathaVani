"""Scene-plan JSON (docs/STORYBOOK.md, version "kathavani-storybook/1"): validation + defaults.

`parse_plan(raw)` returns a normalised plain dict (picklable, defaults filled in) or raises PlanError listing every
problem by JSON path, e.g. `scenes[2].camera[3].target: unknown character "sva"`. No time ref is resolved here
(that needs the voice durations); only its syntax and its line id are checked.
"""

from __future__ import annotations

from pathlib import Path

from .timeline import parse_ref

VERSION = "kathavani-storybook/1"
ENTER = ("popup", "none")
SKY_SPRITES = ("bird",)

# effect type → {param: (kind, default)}; kind: num | ref | str | bool | color | xy | box | flock | target
_T = "target"
EFFECTS: dict[str, dict[str, tuple[str, object]]] = {
    "rain": {"from": ("ref", 0), "to": ("ref", "end"), "fade": ("num", 1.5), "strength": ("num", 1.0), "seed": ("num", 3), "over": ("bool", True)},
    "sun": {"from": ("ref", 0), "to": ("ref", None), "rise": ("num", 2.0), "x": ("num", None), "y": ("num", 120), "r": ("num", 260),
            "strength": ("num", 0.35), "wobble": ("num", 0.0), "speed": ("num", 0.8), "color": ("color", [255, 214, 150]), "over": ("bool", False)},
    "birds": {"from": ("ref", 0), "to": ("ref", "end"), "flock": ("flock", None), "dir": ("str", "ltr"), "count": ("num", 3), "y": ("num", 140),
              "speed": ("num", 68), "h": ("num", 34), "over": ("bool", False)},
    "leaves": {"from": ("ref", 0), "to": ("ref", "end"), "count": ("num", 14), "region": ("box", None), "wind": ("num", 0.0), "seed": ("num", 1),
               "over": ("bool", False)},
    "stars": {"from": ("ref", 0), "to": ("ref", "end"), "count": ("num", 22), "region": ("box", None), "r": ("num", 14), "strength": ("num", 0.6),
              "seed": ("num", 3), "over": ("bool", False)},
    "glow": {_T: ("target", None), "x": ("num", None), "y": ("num", None), "offset": ("xy", None), "at": ("ref", None), "width": ("num", 1.2),
             "from": ("ref", None), "to": ("ref", None), "r": ("num", 300), "strength": ("num", 0.8), "wobble": ("num", 0.0), "speed": ("num", 1.4),
             "color": ("color", [255, 214, 150]), "over": ("bool", False)},
    "flash": {_T: ("target", None), "x": ("num", None), "y": ("num", None), "offset": ("xy", None), "at": ("ref", None), "width": ("num", 0.7),
              "r": ("num", 700), "strength": ("num", 1.0), "color": ("color", [255, 246, 230]), "over": ("bool", True)},
    "ash": {_T: ("target", None), "at": ("ref", None), "dur": ("num", 2.4), "seed": ("num", 5)},
    "shake": {"at": ("ref", None), "dur": ("num", 0.6), "amp": ("xy", [6, 5]), "freq": ("xy", [41, 37])},
}
REQUIRED = {"glow": ("at|from",), "flash": ("at",), "ash": ("target", "at"), "shake": ("at",)}


class PlanError(ValueError):
    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("Invalid storybook plan:\n- " + "\n- ".join(errors[:40]) + (f"\n… {len(errors) - 40} more" if len(errors) > 40 else ""))


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


class _V:
    def __init__(self):
        self.errors: list[str] = []

    def err(self, path: str, msg: str):
        self.errors.append(f"{path}: {msg}")

    def num(self, d: dict, key: str, path: str, default=None, *, required=False, lo=None, hi=None):
        v = d.get(key, default)
        if v is None:
            if required:
                self.err(f"{path}.{key}", "required")
            return None
        if not _num(v):
            self.err(f"{path}.{key}", f"must be a number, got {v!r}")
            return default
        if (lo is not None and v < lo) or (hi is not None and v > hi):
            self.err(f"{path}.{key}", f"{v} is out of range [{lo}, {hi}]")
        return float(v)

    def ref(self, v, path: str, line_ids: set[str]):
        p = parse_ref(v)
        if p is None:
            self.err(path, f'bad time ref {v!r} (seconds, "L04", "L04+0.5", "L04.end-0.6", "L11@0.55", "end-2")')
            return v
        if p[0] != "abs" and p[0] != "end" and p[0] not in line_ids:
            self.err(path, f"line {p[0]} is not in this scene's lines")
        if p[0] == "end" and p[1] != "start":
            self.err(path, f"bad time ref {v!r}")
        return v

    def image(self, v, path: str):
        if isinstance(v, str) and v.strip():
            return v
        if isinstance(v, dict) and isinstance(v.get("cut"), str):
            idx = v.get("index", 0)
            if not isinstance(idx, int) or isinstance(idx, bool) or idx < 0:
                self.err(f"{path}.index", "must be an integer ≥ 0")
            if "empty" in v and not isinstance(v["empty"], str):
                self.err(f"{path}.empty", "must be an image path")
            return {"cut": v["cut"], "index": int(idx) if isinstance(idx, int) else 0, **({"empty": v["empty"]} if isinstance(v.get("empty"), str) else {})}
        self.err(path, 'must be an image path or {"cut": "<full image>", "index": n}')
        return None


def _layer_xy(v: _V, src: dict, out: dict, path: str):
    for k in ("x", "y"):
        if k in src:
            out[k] = v.num(src, k, path)
    if "scale" in src:
        out["scale"] = v.num(src, "scale", path, 1.0, lo=0.1, hi=6)
    if isinstance(out.get("image"), str) and ("x" not in out or "y" not in out):
        v.err(path, "x and y are required when image is a plain layer file (a {cut} gives them)")


def _cast(v: _V, raw: dict, path: str, ids: set[str]) -> dict:
    out = {}
    if not isinstance(raw, dict):
        v.err(path, "must be an object of character → layer")
        return out
    for name, c in raw.items():
        p = f"{path}.{name}"
        if not isinstance(c, dict):
            v.err(p, "must be an object")
            continue
        a = {"image": v.image(c.get("image"), f"{p}.image")}
        _layer_xy(v, c, a, p)
        a["enter"] = c.get("enter", "popup" if "at" in c else "none")
        if a["enter"] not in ENTER:
            v.err(f"{p}.enter", f"must be one of {ENTER}")
        a["at"] = v.ref(c.get("at", 0), f"{p}.at", ids)
        a["pop"] = v.num(c, "pop", p, 0.75, lo=0.05, hi=5)
        a["phase"] = v.num(c, "phase", p, 0.0)
        a["xfade"] = v.num(c, "xfade", p, 0.3, lo=0, hi=5)
        for k in ("exit", "ash"):
            if k in c:
                e = c[k]
                if not isinstance(e, dict) or "at" not in e:
                    v.err(f"{p}.{k}", 'must be {"at": <time>, "dur": seconds}')
                    continue
                a[k] = {"at": v.ref(e["at"], f"{p}.{k}.at", ids), "dur": v.num(e, "dur", f"{p}.{k}", 2.4 if k == "ash" else 0.6, lo=0.05)}
        out[name] = a
    return out


def _target(v: _V, t, path: str, cast: dict, *, allow_wide: bool):
    if allow_wide and t == "wide":
        return t
    if isinstance(t, str):
        if t not in cast:
            v.err(path, f'unknown character "{t}"' + (' (or "wide")' if allow_wide else ""))
        return t
    if isinstance(t, dict) and _num(t.get("x")) and _num(t.get("y")):
        return {"x": float(t["x"]), "y": float(t["y"])}
    v.err(path, 'must be a character name, "wide" or {"x", "y"}' if allow_wide else "must be a character name")
    return None


def _effect(v: _V, e, path: str, ids: set[str], cast: dict) -> dict | None:
    if not isinstance(e, dict) or e.get("type") not in EFFECTS:
        v.err(f"{path}.type", f"must be one of {', '.join(EFFECTS)}")
        return None
    typ, spec = e["type"], EFFECTS[e["type"]]
    unknown = set(e) - set(spec) - {"type"}
    if unknown:
        v.err(path, f"unknown {typ} params: {', '.join(sorted(unknown))}")
    out = {"type": typ}
    for k, (kind, dflt) in spec.items():
        val = e.get(k, dflt)
        p = f"{path}.{k}"
        if val is None:
            out[k] = None
        elif kind == "ref":
            out[k] = v.ref(val, p, ids)
        elif kind == "num":
            out[k] = v.num(e, k, path, dflt)
        elif kind == "bool":
            out[k] = bool(val) if isinstance(val, bool) else (v.err(p, "must be true/false") or dflt)
        elif kind == "str":
            out[k] = val if isinstance(val, str) else (v.err(p, "must be a string") or dflt)
        elif kind == "target":
            out[k] = _target(v, val, p, cast, allow_wide=False)
        elif kind in ("color", "xy", "box"):
            n = {"color": 3, "xy": 2, "box": 4}[kind]
            if not (isinstance(val, list) and len(val) == n and all(_num(x) for x in val)):
                v.err(p, f"must be a list of {n} numbers")
                val = dflt
            out[k] = [float(x) for x in val] if val is not None else None
        elif kind == "flock":
            if not (isinstance(val, list) and all(isinstance(b, list) and len(b) == 4 and all(_num(x) for x in b) for b in val)):
                v.err(p, "must be a list of [x0, y0, vx, phase]")
                val = None
            out[k] = val
    for req in REQUIRED.get(typ, ()):
        if not any(e.get(r) is not None for r in req.split("|")):
            v.err(path, f"{typ} needs {' or '.join(req.split('|'))}")
    if typ in ("glow", "flash") and out.get(_T) is None and (out.get("x") is None or out.get("y") is None):
        v.err(path, f"{typ} needs a target or x and y")
    if typ == "birds" and out["dir"] not in ("ltr", "rtl"):
        v.err(f"{path}.dir", 'must be "ltr" or "rtl"')
    return out


def _audio_cue(v: _V, c, path: str, ids: set[str], *, loop: bool) -> dict | None:
    if not isinstance(c, dict) or not (isinstance(c.get("name"), str) or isinstance(c.get("file"), str)):
        v.err(path, "needs a name (assets/audio/<kind>/<name>.mp3) or a file")
        return None
    out = {k: c[k] for k in ("name", "file") if isinstance(c.get(k), str)}
    if loop:
        out["from"] = v.ref(c.get("from", 0), f"{path}.from", ids)
        out["to"] = v.ref(c.get("to", "end"), f"{path}.to", ids)
        out["gainDb"] = v.num(c, "gainDb", path, -17.0)
        out["fade"] = v.num(c, "fade", path, 1.0, lo=0)
    else:
        if "at" not in c:
            v.err(f"{path}.at", "required")
        out["at"] = v.ref(c.get("at", 0), f"{path}.at", ids)
        out["gainDb"] = v.num(c, "gainDb", path, -8.0)
    return out


def _scene(v: _V, s, path: str, lines: dict) -> dict:
    if not isinstance(s, dict):
        v.err(path, "must be an object")
        return {}
    out = {"id": s.get("id") if isinstance(s.get("id"), str) else (v.err(f"{path}.id", "required") or path)}
    if not isinstance(s.get("location"), str):
        v.err(f"{path}.location", "required: the empty set image")
    out["location"] = s.get("location")
    for k, d in (("lead", 1.4), ("gap", 0.45), ("tail", 1.2)):
        out[k] = v.num(s, k, path, d, lo=0, hi=60)
    ids = s.get("lines", [])
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        v.err(f"{path}.lines", "must be a list of line ids")
        ids = []
    for j, i in enumerate(ids):
        if i not in lines:
            v.err(f"{path}.lines[{j}]", f"unknown line {i}")
    out["lines"] = ids
    idset = set(ids)
    extra = s.get("extra", {})
    if not isinstance(extra, dict):
        v.err(f"{path}.extra", "must be {lineId: seconds}")
        extra = {}
    for k in extra:
        if k not in idset:
            v.err(f"{path}.extra.{k}", "line is not in this scene")
    out["extra"] = {k: v.num(extra, k, f"{path}.extra", 0.0) for k in extra}
    cast = _cast(v, s.get("cast", {}), f"{path}.cast", idset)
    out["cast"] = cast
    out["swaps"] = []
    for j, w in enumerate(s.get("swaps", []) or []):
        p = f"{path}.swaps[{j}]"
        if not isinstance(w, dict):
            v.err(p, "must be an object")
            continue
        o = {"character": _target(v, w.get("character"), f"{p}.character", cast, allow_wide=False),
             "image": v.image(w.get("image"), f"{p}.image"), "at": v.ref(w.get("at"), f"{p}.at", idset) if "at" in w else v.err(f"{p}.at", "required")}
        if "xfade" in w:
            o["xfade"] = v.num(w, "xfade", p, lo=0, hi=5)
        _layer_xy(v, w, o, p)
        out["swaps"].append(o)
    out["effects"] = [x for j, e in enumerate(s.get("effects", []) or []) if (x := _effect(v, e, f"{path}.effects[{j}]", idset, cast))]
    out["camera"] = []
    for j, c in enumerate(s.get("camera", []) or []):
        p = f"{path}.camera[{j}]"
        if not isinstance(c, dict) or "at" not in c:
            v.err(p, 'needs "at"')
            continue
        o = {"at": v.ref(c["at"], f"{p}.at", idset), "target": _target(v, c.get("target", "wide"), f"{p}.target", cast, allow_wide=True),
             "zoom": v.num(c, "zoom", p, 1.0, lo=1.0, hi=4.0)}
        if "offset" in c:
            off = c["offset"]
            if isinstance(off, list) and len(off) == 2 and all(_num(x) for x in off):
                o["offset"] = [float(x) for x in off]
            else:
                v.err(f"{p}.offset", "must be [dx, dy] pixels from the layer's top-left")
        if "travel" in c:
            o["travel"] = v.num(c, "travel", p, lo=0.2, hi=60)
        if "until" in c:
            o["until"] = v.ref(c["until"], f"{p}.until", idset)
            o["drift"] = v.num(c, "drift", p, 0.02, lo=-0.5, hi=0.5)
        out["camera"].append(o)
    out["titles"] = []
    for j, t in enumerate(s.get("titles", []) or []):
        p = f"{path}.titles[{j}]"
        if not isinstance(t, dict) or not isinstance(t.get("text"), str):
            v.err(p, "needs text")
            continue
        out["titles"].append({"text": t["text"], "size": v.num(t, "size", p, 78, lo=8, hi=400), "y": v.num(t, "y", p, 250),
                              "from": v.ref(t.get("from", 0), f"{p}.from", idset), "to": v.ref(t.get("to", "end"), f"{p}.to", idset),
                              "fadeIn": v.num(t, "fadeIn", p, 1.0, lo=0), "fadeOut": v.num(t, "fadeOut", p, 0.7, lo=0)})
    out["ambience"] = [x for j, c in enumerate(s.get("ambience", []) or []) if (x := _audio_cue(v, c, f"{path}.ambience[{j}]", idset, loop=True))]
    out["sfx"] = [x for j, c in enumerate(s.get("sfx", []) or []) if (x := _audio_cue(v, c, f"{path}.sfx[{j}]", idset, loop=False))]
    return out


def parse_plan(raw) -> dict:
    v = _V()
    if not isinstance(raw, dict):
        raise PlanError(["$: the plan must be a JSON object"])
    if raw.get("version", VERSION) != VERSION:
        v.err("version", f'must be "{VERSION}"')
    plan = {"version": VERSION, "title": raw.get("title") or "",
            "fps": v.num(raw, "fps", "$", 30, lo=12, hi=60), "xfade": v.num(raw, "xfade", "$", 0.7, lo=0, hi=3)}
    paint = raw.get("paint", [240, 228, 212])
    if not (isinstance(paint, list) and len(paint) == 3 and all(_num(x) for x in paint)):
        v.err("paint", "must be [r, g, b]")
        paint = [240, 228, 212]
    plan["paint"] = [float(x) for x in paint]
    vo = raw.get("voice", {}) or {}
    tempo = vo.get("tempo", {"*": 1.0})
    if not isinstance(tempo, dict) or not all(_num(x) and 0.5 <= x <= 2.0 for x in tempo.values()):
        v.err("voice.tempo", 'must be {speaker | "*": 0.5…2.0}')
        tempo = {"*": 1.0}
    plan["voice"] = {"maxGap": v.num(vo, "maxGap", "voice", 0.45, lo=0.05), "lufs": v.num(vo, "lufs", "voice", -16.0, lo=-40, hi=-5),
                     "tempo": {str(k): float(x) for k, x in tempo.items()}, "prepare": bool(vo.get("prepare", True))}
    lines = raw.get("lines")
    if not isinstance(lines, dict) or not lines:
        v.err("lines", "required: {lineId: {speaker, text, audio}}")
        lines = {}
    plan["lines"] = {}
    for lid, ln in lines.items():
        p = f"lines.{lid}"
        if not isinstance(ln, dict):
            v.err(p, "must be an object")
            continue
        for k in ("speaker", "text"):
            if not isinstance(ln.get(k), str):
                v.err(f"{p}.{k}", "required")
        if "audio" in ln and not isinstance(ln["audio"], str):
            v.err(f"{p}.audio", "must be a file path")
        plan["lines"][lid] = {"speaker": ln.get("speaker") or "narrator", "text": ln.get("text") or "", "audio": ln.get("audio"),
                              "subtitle": ln.get("subtitle", True) is not False}
    mu = raw.get("music")
    if mu is not None:
        if not isinstance(mu, dict) or not isinstance(mu.get("file"), str):
            v.err("music", 'must be {"file": path, "gainDb": -21, "fade": 2.5}')
            mu = None
        else:
            mu = {"file": mu["file"], "gainDb": v.num(mu, "gainDb", "music", -21.0), "fade": v.num(mu, "fade", "music", 2.5, lo=0)}
    plan["music"] = mu
    scenes = raw.get("scenes")
    if not isinstance(scenes, list) or not scenes:
        v.err("scenes", "required: a non-empty list")
        scenes = []
    plan["scenes"] = [_scene(v, s, f"scenes[{i}]", plan["lines"]) for i, s in enumerate(scenes)]
    seen: dict[str, str] = {}
    for i, s in enumerate(plan["scenes"]):
        for lid in s.get("lines", []):
            if lid in seen:
                v.err(f"scenes[{i}].lines", f"line {lid} is already used in scene {seen[lid]}")
            seen[lid] = s.get("id")
    if v.errors:
        raise PlanError(v.errors)
    return plan


def image_refs(plan: dict) -> set[tuple[str, str]]:
    """Every (full, empty) pair that needs a cutout.diff."""
    pairs = set()
    for s in plan["scenes"]:
        imgs = [c["image"] for c in s["cast"].values()] + [w["image"] for w in s["swaps"]]
        for im in imgs:
            if isinstance(im, dict):
                pairs.add((im["cut"], im.get("empty") or s["location"]))
    return pairs


def locate(ref: str, roots: dict) -> Path:
    """A plan path → a file: "<root>/<rest>" when <root> is a key of roots (images, voices, …), else relative to
    roots[""] (the plan's folder). Absolute paths are used as is."""
    p = Path(ref)
    if p.is_absolute():
        return p
    parts = ref.replace("\\", "/").split("/", 1)
    if len(parts) == 2 and parts[0] in roots:
        return Path(roots[parts[0]]) / parts[1]
    return Path(roots.get("", ".")) / ref
