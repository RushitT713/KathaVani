"""S2i spike — composite the deAPI i2v clips back into the film's look and render the two shots as one test clip:
upscale to 1080p (cover-scale + centre crop to 16:9), trim to the shot's timeline length, overlay the Warli border,
burn the subtitles exactly as the renderer does (bottom strip, measured box), and lay the shot's line audio at its
timeline offset. Output: storage/spikes/s2i/s2i-test.mp4 (+ .ass, .json).

Run from the repo root (after deapi.mjs gen s16 / s27):
  worker\\.venv\\Scripts\\python scripts/spikes/s2i/composite.py s16 s27
"""

from __future__ import annotations

import dataclasses
import json
import subprocess
import sys
from pathlib import Path

from bson import ObjectId
from PIL import Image
from pymongo import MongoClient

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "worker"))
from kv_worker.config import load_config  # noqa: E402
from kv_worker.render import subs  # noqa: E402
from kv_worker.render.cards import filter_path  # noqa: E402
from kv_worker.render.motion import FPS  # noqa: E402
from kv_worker.render.render import _border_strips  # noqa: E402
from kv_worker.render.timeline import load_timeline  # noqa: E402

PROJECT = ObjectId("6b02c9a9dc69f902481a73b7")
W, H = 1920, 1080


def main(shot_ids: list[str]) -> None:
    cfg = load_config()
    db = MongoClient(cfg.mongo_uri).get_default_database()
    out = Path(cfg.storage_dir) / "spikes" / "s2i"
    tl = load_timeline(db, PROJECT)
    spans = {s.shot.get("shotId"): s for s in tl.shots}
    clip_lines, t0, ins, vf, durs = [], 0.0, [], [], []
    for i, sid in enumerate(shot_ids):
        s = spans[sid]
        mp4 = out / f"{sid}-i2v.mp4"
        if not mp4.is_file():
            raise SystemExit(f"{mp4} missing: run deapi.mjs gen {sid} --confirm first")
        ins += ["-i", mp4.name]
        vf.append(f"[{i}:v]scale={W}:{H}:force_original_aspect_ratio=increase:flags=lanczos,crop={W}:{H},fps={FPS},"
                  f"trim=duration={s.dur:.3f},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1,trim=duration={s.dur:.3f}[v{i}]")
        for ln in s.lines:
            clip_lines.append(dataclasses.replace(ln, start=t0 + (ln.start - s.start)))
        durs.append(s.dur)
        t0 += s.dur
    total = t0
    n = len(shot_ids)
    border = cfg.assets_dir / "style" / "warli-border.png"
    ins += ["-loop", "1", "-i", str(border)]
    graph = vf + ["".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[cat]", f"[cat][{n}:v]overlay=0:0:shortest=1[bd]"]

    # subtitles: the renderer's layout (bottom strip, libass-measured box)
    evts = subs.events(clip_lines)
    blocks = _border_strips(Image.open(border).convert("RGBA"), (W, H))
    strip = (blocks[-1][0], blocks[-1][1])
    widths = subs.measure_widths(cfg.ffmpeg, cfg.assets_dir / "fonts", [t for _, _, t in evts], (W, H), out / "work")
    (out / "s2i-test.ass").write_text(subs.ass_doc(evts, (W, H), strip, widths), encoding="utf-8")
    graph.append(f"[bd]ass=s2i-test.ass:fontsdir={filter_path(cfg.assets_dir / 'fonts', out)}[v]")

    # audio: each line's processed WAV at its offset in the clip
    a_in = []
    for k, ln in enumerate([ln for ln in clip_lines if ln.audio]):
        idx = n + 1 + k
        ins += ["-i", str(Path(cfg.storage_dir) / ln.audio)]
        ms = int(round(ln.start * 1000))
        graph.append(f"[{idx}:a]aresample=48000,adelay={ms}|{ms}[a{k}]")
        a_in.append(f"[a{k}]")
    if a_in:
        graph.append("".join(a_in) + f"amix=inputs={len(a_in)}:normalize=0,apad,atrim=duration={total:.3f}[a]")
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={total:.3f}[a]")

    cmd = [cfg.ffmpeg, "-v", "error", "-y", *ins, "-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]", "-t", f"{total:.3f}",
           "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(FPS), "-c:a", "aac", "-b:a", "192k",
           "-movflags", "+faststart", "s2i-test.mp4"]
    subprocess.run(cmd, cwd=out, check=True)
    meta = {"shots": shot_ids, "durations": durs, "seconds": round(total, 3), "subtitles": len(evts),
            "lines": [{"id": ln.id, "start": round(ln.start, 3), "dur": ln.dur} for ln in clip_lines],
            "sources": {sid: json.loads((out / f"{sid}-i2v.json").read_text(encoding="utf-8")) for sid in shot_ids if (out / f"{sid}-i2v.json").is_file()}}
    (out / "s2i-test.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(out / "s2i-test.mp4", f"{total:.2f}s")


if __name__ == "__main__":
    main(sys.argv[1:] or ["s16", "s27"])
