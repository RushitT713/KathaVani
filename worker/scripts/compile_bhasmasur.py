"""Compile the hand-written Bhasmasura DIRECTOR plan (worker/fixtures/bhasmasur/director.json) into a storybook plan with
the existing images and audio_v3 voices, check its framing, and render a preview (Phase 3 compiler test).

    worker\\.venv\\Scripts\\python worker\\scripts\\compile_bhasmasur.py [--no-render] [--final]

Writes renders/bhasmasur_compiled.json (the compiled plan), renders/bhasmasur_compiled_720p.mp4 (+ _grid_N.jpg) and
prints the framing report and a structural comparison with the hand-written plan (fixtures/bhasmasur/plan.json).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve()
WORKER = HERE.parents[1]
ROOT = WORKER.parent
sys.path.insert(0, str(WORKER))
sys.path.insert(0, str(HERE.parent))

from PIL import Image  # noqa: E402

from kv_worker.render.storybook.compile import compile_plan  # noqa: E402
from kv_worker.render.storybook.layers import cut_cached  # noqa: E402
from kv_worker.render.storybook.plan import locate  # noqa: E402

FIX = WORKER / "fixtures" / "bhasmasur"


def derive(bg: Path, work: Path) -> Path:
    """Images the hand-made set never had, composed from its own figures on the empty set (no new painting):
    s9_shiva_mohini.png = the forest set + Shiva from s9_full (left) + Mohini, hand on head, from s8_handhead (right):
    the L19 beat BEFORE Mohini turns into Vishnu (s9_full is the image after the transform)."""
    out = work / "derived"
    out.mkdir(parents=True, exist_ok=True)
    dst = out / "s9_shiva_mohini.png"
    if not dst.is_file():
        empty = bg / "s7_empty.png"
        canvas = Image.open(empty).convert("RGBA")
        for full, k in (("s9_full.png", 0), ("s8_handhead.png", 1)):
            lay = cut_cached(bg / full, empty, work / "cuts")[k]
            with Image.open(lay["file"]) as fig:
                canvas.alpha_composite(fig.convert("RGBA"), (int(lay["x"]), int(lay["y"])))
        canvas.convert("RGB").save(dst)
    return out


def build(bg: Path, audio: Path, work: Path) -> tuple[dict, dict]:
    director = json.loads((FIX / "director.json").read_text(encoding="utf-8"))
    sp = json.loads((FIX / "screenplay.json").read_text(encoding="utf-8"))
    images = json.loads((FIX / "images.json").read_text(encoding="utf-8"))
    roots = {"images": str(bg), "voices": str(audio), "work": str(derive(bg, work)), "": str(FIX)}
    lines = []
    for b in sp["beats"]:
        for ln in b["lines"]:
            f = f"{ln['id']}_{ln['speakerId']}.wav"
            if not (audio / f).is_file():
                raise SystemExit(f"missing voice {audio / f}")
            lines.append({"id": ln["id"], "speaker": ln["speakerId"], "text": ln["text"], "audio": f"voices/{f}"})

    def cut(full: str, empty: str) -> list[dict]:
        return cut_cached(locate(full, roots), locate(empty, roots), work / "cuts")

    def size(ref: str) -> tuple[int, int]:
        with Image.open(locate(ref, roots)) as im:
            return im.size

    return compile_plan(director, lines, images, cut, size), roots


def compare(plan: dict, hand: dict) -> list[str]:
    out = []
    for a, b in zip(plan["scenes"], hand["scenes"]):
        out.append(f"{a['id']:<13} lines {'=' if a['lines'] == b['lines'] else '≠'}  cast {sorted(a['cast'])} vs {sorted(b['cast'])}  "
                   f"swaps {len(a['swaps'])}/{len(b['swaps'])}  effects {len(a['effects'])}/{len(b['effects'])}  camera {len(a['camera'])}/{len(b['camera'])}")
    return out


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--bg", type=Path, default=Path(r"D:\bhasmasur\bg"))
    ap.add_argument("--audio", type=Path, default=Path(r"D:\bhasmasur\audio_v3"))
    ap.add_argument("--out", type=Path, default=ROOT / "renders" / "bhasmasur_compiled_720p.mp4")
    ap.add_argument("--final", action="store_true", help="1920x1080 instead of the 720p preview")
    ap.add_argument("--no-render", action="store_true")
    a = ap.parse_args()
    work = ROOT / "renders" / "_compile_work"
    plan, roots = build(a.bg, a.audio, work)
    (ROOT / "renders").mkdir(exist_ok=True)
    (ROOT / "renders" / "bhasmasur_compiled.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
    from render_bhasmasur import load_plan
    hand = load_plan(Path(r"D:\bhasmasur\audio\lines.json"), a.audio)
    print("\n".join(compare(plan, hand)))
    from kv_worker.render.storybook.render import framing_report, prepare, render_plan
    from render_bhasmasur import grid
    size = (1920, 1080) if a.final else (1280, 720)
    prep = prepare(plan, roots, ffmpeg="ffmpeg", assets_dir=ROOT / "assets", work=work, out_size=size, log=lambda m: None)
    rep = framing_report(prep)
    print(f"framing: {len(rep['clips'])} clips, {len(rep['titles'])} titles over characters; total {prep['total']:.1f} s")
    for c in rep["clips"] + rep["titles"]:
        print("  ", c)
    for w in rep["warnings"]:
        print("  !", w)
    if a.no_render:
        return
    t0 = time.time()
    out = render_plan(plan, roots, a.out, assets_dir=ROOT / "assets", size=size, work=work,
                      progress=lambda p, m=None: print(f"[{p:5.1f}%] {m or ''}", flush=True))
    print(json.dumps({k: out[k] for k in ("seconds", "renderSec", "loudness")}))
    for p in grid(a.out, a.out.with_name(a.out.stem)):
        print("grid:", p)
    print(f"done in {time.time() - t0:.1f} s → {a.out}")


if __name__ == "__main__":
    main()
