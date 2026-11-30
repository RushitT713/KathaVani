"""Rebuild Bhasmasura (bhasmasur_v3.mp4) with the storybook renderer from data: worker/fixtures/bhasmasur/plan.json.

    worker\\.venv\\Scripts\\python worker\\scripts\\render_bhasmasur.py
        [--bg D:\\bhasmasur\\bg] [--audio D:\\bhasmasur\\audio_v3] [--texts D:\\bhasmasur\\audio\\lines.json]
        [--out renders\\bhasmasur_storybook.mp4] [--preview] [--scenes tapovan,chase] [--procs 10] [--compare D:\\bhasmasur\\bhasmasur_v3.mp4]

Voices: audio_v3 holds the final per-line re-cut used for v3 (the L*.wav in D:\\bhasmasur\\audio are an older, wrong
split; only its lines.json is read, for the texts). Writes the MP4, <out>_grid.jpg (4×4 frames) and, when the v3
video exists, <out>_vs_v3.jpg (same timestamps, v3 left / storybook right).
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve()
WORKER = HERE.parents[1]
ROOT = WORKER.parent
sys.path.insert(0, str(WORKER))

from PIL import Image  # noqa: E402

from kv_worker.render.storybook.plan import parse_plan  # noqa: E402
from kv_worker.render.storybook.render import render_plan  # noqa: E402

PLAN = WORKER / "fixtures" / "bhasmasur" / "plan.json"


def load_plan(texts: Path, audio: Path) -> dict:
    raw = json.loads(PLAN.read_text(encoding="utf-8"))
    rows = {r["id"]: r for r in json.loads(texts.read_text(encoding="utf-8"))}
    missing = []
    for lid, ln in raw["lines"].items():
        if lid not in rows:
            raise SystemExit(f"{texts} has no line {lid}")
        ln["text"] = rows[lid]["text"]
        if not (audio / Path(ln["audio"]).name).is_file():
            missing.append(Path(ln["audio"]).name)
    if missing:
        raise SystemExit(f"missing voices in {audio}: {', '.join(missing)}")
    return parse_plan(raw)


def grab(video: Path, t: float, w: int) -> Image.Image:
    out = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1", "-vf", f"scale={w}:-2",
                          "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True, check=True).stdout
    from io import BytesIO
    return Image.open(BytesIO(out)).convert("RGB")


def duration(video: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)], capture_output=True, text=True)
    return float(out.stdout.strip())


def grid(video: Path, out: Path, n: int = 16, cols: int = 4, w: int = 480) -> list[float]:
    d = duration(video)
    ts = [d * (i + 0.5) / n for i in range(n)]
    ims = [grab(video, t, w) for t in ts]
    h = ims[0].height
    sheet = Image.new("RGB", (cols * w, (n // cols) * h), (20, 10, 8))
    for i, im in enumerate(ims):
        sheet.paste(im, ((i % cols) * w, (i // cols) * h))
    sheet.save(out, quality=88)
    return ts


def compare(a: Path, b: Path, out: Path, ts: list[float], w: int = 640) -> None:
    rows = [(grab(a, t, w), grab(b, t, w)) for t in ts]
    h = rows[0][0].height
    sheet = Image.new("RGB", (2 * w + 8, len(rows) * (h + 8)), (20, 10, 8))
    for i, (x, y) in enumerate(rows):
        sheet.paste(x, (0, i * (h + 8)))
        sheet.paste(y, (w + 8, i * (h + 8)))
    sheet.save(out, quality=85)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--bg", type=Path, default=Path(r"D:\bhasmasur\bg"))
    ap.add_argument("--audio", type=Path, default=Path(r"D:\bhasmasur\audio_v3"))
    ap.add_argument("--texts", type=Path, default=Path(r"D:\bhasmasur\audio\lines.json"))
    ap.add_argument("--out", type=Path, default=ROOT / "renders" / "bhasmasur_storybook.mp4")
    ap.add_argument("--compare", type=Path, default=Path(r"D:\bhasmasur\bhasmasur_v3.mp4"))
    ap.add_argument("--preview", action="store_true", help="1280x720")
    ap.add_argument("--scenes", default="", help="comma-separated scene ids (excerpt)")
    ap.add_argument("--procs", type=int, default=None)
    ap.add_argument("--no-grid", action="store_true")
    a = ap.parse_args()
    plan = load_plan(a.texts, a.audio)
    roots = {"images": a.bg, "voices": a.audio, "": PLAN.parent}
    size = (1280, 720) if a.preview else (1920, 1080)
    t0 = time.time()
    rep = render_plan(plan, roots, a.out, assets_dir=ROOT / "assets", size=size, procs=a.procs,
                      scenes=[s for s in a.scenes.split(",") if s] or None, work=ROOT / "renders" / "_storybook_work",
                      progress=lambda p, m=None: print(f"[{p:5.1f}%] {m or ''}", flush=True))
    print(json.dumps({k: rep[k] for k in ("seconds", "renderSec", "prepSec", "frameSec", "procs", "frames", "loudness", "warnings")}, ensure_ascii=False, indent=1))
    print("scenes:", ", ".join(f"{s['id']} {s['start']:.1f}+{s['dur']:.1f}" for s in rep["scenes"]))
    if not a.no_grid:
        ts = grid(a.out, a.out.with_name(a.out.stem + "_grid.jpg"))
        if a.compare.is_file() and not a.scenes:
            compare(a.compare, a.out, a.out.with_name(a.out.stem + "_vs_v3.jpg"), ts[1::2])
    print(f"done in {time.time() - t0:.1f} s → {a.out}")


if __name__ == "__main__":
    main()
