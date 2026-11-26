"""Test excerpt render for a motion style, written to renders/ only (no Asset doc, the project is never written).

  worker\\.venv\\Scripts\\python scripts\\render_tableau_test.py                       # Video #1 s3-s5, living_tableau
  worker\\.venv\\Scripts\\python scripts\\render_tableau_test.py --style classic --out renders\\test_classic.mp4
  worker\\.venv\\Scripts\\python scripts\\render_tableau_test.py --project <id> --shots s1 s2 s3

Default excerpt: the 3 s title card + s3-s5 of Video #1 (river bank: establishing, jackal speaks, crocodile
speaks) = 20.3 s at 1080p, no end card.
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "worker"))

from pymongo import MongoClient  # noqa: E402

from kv_worker.config import load_config  # noqa: E402
from kv_worker.render.render import render  # noqa: E402

VIDEO_1 = "6b02c9a9dc69f902481a73b7"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", default=VIDEO_1)
    ap.add_argument("--shots", nargs="+", default=["s3", "s4", "s5"])
    ap.add_argument("--style", default="living_tableau", choices=["classic", "living_tableau"])
    ap.add_argument("--mode", default="final", choices=["preview", "final"])
    ap.add_argument("--out", default=str(ROOT / "renders" / "test_living_tableau.mp4"))
    ap.add_argument("--title-sec", type=float, default=3.0)
    args = ap.parse_args()

    cfg = load_config()
    db = MongoClient(cfg.mongo_uri).get_default_database()
    out = Path(args.out).resolve()
    work = out.parent / (out.stem + "-work")
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)

    def progress(pct, msg=None):
        print(f"{pct:5.1f}%  {msg or ''}", flush=True)

    res = render(db, cfg, args.project, args.mode, progress=progress, motion_style=args.style, shot_ids=args.shots,
                 out_dir=work, save_asset=False, title_sec=args.title_sec, end_sec=0.0)
    shutil.copyfile(work / "video.mp4", out)
    for name in ("render.json", "subtitles.gu.srt"):
        if (work / name).is_file():
            shutil.copyfile(work / name, out.with_name(out.stem + ("." + name.split(".", 1)[1] if name != "render.json" else ".render.json")))
    shutil.rmtree(work, ignore_errors=True)
    print(f"{out}  {res['seconds']:.2f} s  rendered in {res['renderSec']} s  warnings: {res['warnings']}")


if __name__ == "__main__":
    main()
