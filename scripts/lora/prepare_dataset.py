"""Build the Warli LoRA dataset folder from Rushit's ChatGPT images (docs/LORA.md).

    worker\\.venv\\Scripts\\python scripts\\lora\\prepare_dataset.py [--src E:\\warli-refs-folder] [--out datasets\\warli-v1]
                                                                 [--no-caption] [--recaption] [--caption-models a,b]

- copies every image as is, except: the bordered scenes (BORDERED) get their triangle bands cropped off, and
  animal-grid-N.png is cut into one square image per animal (animal-gN-01.png, ...) on the same wall. The grid animals
  go to <out>-extra/, NOT the training folder: they are upscaled ~2-4x from ~300 px (soft) and would make animals half
  the set (Rushit, 2026-11-24); full-res single animals come from DATASET-PROMPTS section E instead
- skips outputs that already exist, so it can be re-run as images are added
- captions new images with Gemini (scripts/lora/caption_dataset.mjs, content only, trigger "kthwarli")
- writes <out>-meta.json and <out>-report.md next to the folder (not inside it: the trainer reads the folder)
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dataset_ops import crop_bands, hamming, image_stats, split_grid  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}
BORDERED = {"shiva-parvati-asur", "grandparents-grandkids-scene", "man-women-at-tea-stall-in-rain", "yudhisthir-dog"}
GRID = re.compile(r"^animal-grid-(\d+)$")
PREFIX_CATEGORY = {"human": "human", "pair": "pair", "scene": "scene", "set": "set", "animal": "animal", "prop": "prop",
                   "mood": "set", "group": "scene"}  # act-/epic- mix kinds: Gemini's category decides
WALL_DRIFT, OFF_PALETTE, DUP_BITS, MIN_EDGE = 10.0, 0.005, 6, 1024


def prepare(src: Path, out: Path, extra: Path, meta: dict) -> list[str]:
    """Copy/crop new source images into `out`, grid animals into `extra`. Returns log lines."""
    out.mkdir(parents=True, exist_ok=True)
    extra.mkdir(parents=True, exist_ok=True)
    log = []
    for f in sorted(p for p in src.iterdir() if p.suffix.lower() in IMAGE_EXT):
        stem = f.stem
        grid = GRID.match(stem)
        if grid:
            n = grid.group(1)
            if any(extra.glob(f"animal-g{n}-*.png")):
                continue
            crops = split_grid(Image.open(f))
            for i, c in enumerate(crops, 1):
                name = f"animal-g{n}-{i:02d}.png"
                c["image"].save(extra / name)
                meta[name] = {"source": f.name, "op": "grid-split", "box": c["box"], "upscale": c["upscale"]}
            log.append(f"split  {f.name} -> {len(crops)} animals (into {extra.name}, not trained)")
        elif stem in BORDERED:
            name = f"{stem}.png"
            if (out / name).exists():
                continue
            img, info = crop_bands(Image.open(f))
            img.save(out / name)
            meta[name] = {"source": f.name, "op": "band-crop", **info}
            log.append(f"crop   {f.name} rows {info['top']}..{info['bottom']} ({info['method']})")
        else:
            if (out / f.name).exists():
                continue
            shutil.copy2(f, out / f.name)
            meta[f.name] = {"source": f.name, "op": "copy"}
            log.append(f"copy   {f.name}")
    return log


def caption(folder: Path, recaption: bool, models: str) -> int:
    cmd = ["node", str(ROOT / "scripts" / "lora" / "caption_dataset.mjs"), str(folder)] + (["--recaption"] if recaption else [])
    if models:
        cmd += ["--models", models]
    return subprocess.run(cmd, cwd=ROOT).returncode


def category_of(name: str, gem: dict | None) -> str:
    prefix = name.split("-")[0]
    return PREFIX_CATEGORY.get(prefix) or (gem or {}).get("category") or "scene"


def report(out: Path, meta: dict, captions: dict, extra_count: int = 0) -> str:
    rows = []
    for f in sorted(p for p in out.iterdir() if p.suffix.lower() in IMAGE_EXT):
        m = meta.setdefault(f.name, {"source": "?", "op": "manual"})
        img = Image.open(f)
        m.update({"size": list(img.size), **image_stats(img)})
        gem = captions.get(f.name)
        rows.append((f.name, m, gem, category_of(f.name, gem)))

    by_cat = Counter(r[3] for r in rows)
    facing = defaultdict(Counter)
    for name, m, gem, cat in rows:
        facing[cat][(gem or {}).get("facing", "?")] += 1
    sizes = Counter(f"{m['size'][0]}x{m['size'][1]}" for _, m, _, _ in rows)

    dups = []
    for i in range(len(rows)):
        for j in range(i + 1, len(rows)):
            d = hamming(int(rows[i][1]["dhash"], 16), int(rows[j][1]["dhash"], 16))
            if d <= DUP_BITS:
                dups.append(f"- `{rows[i][0]}` ~ `{rows[j][0]}` (dHash distance {d})")

    flags = []
    for name, m, gem, cat in rows:
        f = []
        if m["bordered"] and m["op"] != "band-crop":
            f.append("border band detected")
        if gem and gem.get("has_border_or_frame"):
            f.append("Gemini: border/frame")
        if gem and gem.get("has_text"):
            f.append("Gemini: text")
        if gem and gem.get("non_white_paint"):
            f.append("Gemini: non-white paint")
        if m["offPalette"] > OFF_PALETTE:
            f.append(f"off-palette pixels {m['offPalette'] * 100:.1f} %")
        if m["wallDeltaE"] > WALL_DRIFT:
            f.append(f"wall {m['wall']} (ΔE {m['wallDeltaE']} from #9D1100)")
        if m.get("upscale", 1) > 1.01:
            f.append(f"upscaled ×{m['upscale']}")
        elif max(m["size"]) < MIN_EDGE:
            f.append(f"long edge {max(m['size'])} px < {MIN_EDGE}")
        if gem and gem.get("category") and gem["category"] != cat:
            f.append(f"Gemini category {gem['category']} (file name says {cat})")
        if gem and gem.get("notes"):
            f.append(f"note: {gem['notes']}")
        if not gem:
            f.append("NOT CAPTIONED")
        if f:
            flags.append(f"| `{name}` | {'; '.join(f)} |")

    walls = [m["wallDeltaE"] for _, m, _, _ in rows]
    by_prefix = defaultdict(list)
    for name, m, _, cat in rows:
        by_prefix[cat].append(m)

    L = [f"# Dataset report — {out.name}", "",
         f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC · {len(rows)} images · "
         f"{sum(1 for r in rows if r[2])} captioned · trigger `kthwarli` · "
         f"{extra_count} more in `{out.name}-extra/` (grid animals, not trained)", "",
         "## Counts by category", "", "| category | images | facing (Gemini) |", "|---|---|---|"]
    for cat in ["human", "pair", "scene", "set", "animal", "prop"] + sorted(set(by_cat) - {"human", "pair", "scene", "set", "animal", "prop"}):
        if by_cat[cat]:
            L.append(f"| {cat} | {by_cat[cat]} | {', '.join(f'{k} {v}' for k, v in facing[cat].most_common())} |")
    total = len(rows)
    biggest = by_cat.most_common(1)[0] if by_cat else ("-", 0)
    if total and biggest[1] / total > 0.35:
        L += ["", f"**Balance:** {biggest[0]} is {biggest[1] / total:.0%} of the set; the LoRA will lean towards it until sections C–F are added."]
    L += ["", "## Resolutions", "", ", ".join(f"{k} × {v}" for k, v in sizes.most_common()), "",
          "## Colour (median per category)", "", "| category | wall | ΔE from #9D1100 | paint | ΔE from #F3EDE2 |", "|---|---|---|---|---|"]
    for cat, ms in sorted(by_prefix.items()):
        mid = sorted(ms, key=lambda m: m["wallDeltaE"])[len(ms) // 2]
        pmid = sorted(ms, key=lambda m: m["paintDeltaE"])[len(ms) // 2]
        L.append(f"| {cat} | {mid['wall']} | {mid['wallDeltaE']} | {pmid['paint']} | {pmid['paintDeltaE']} |")
    L += ["", f"Wall ΔE across the set: min {min(walls)}, max {max(walls)}. The paint is a warm peach in every image "
          "(the cut-out re-paints it #F3EDE2 at render time).", "",
          "## Near-duplicates", "", *(dups or ["None (dHash distance ≤ 6)."]), "",
          "## Flags", "", "| file | flags |", "|---|---|", *(flags or ["| – | none |"]), ""]
    cands = [(name, gem) for name, _, gem, _ in rows if gem and gem.get("edited") and gem.get("candidate")]
    if cands:
        L += ["## Hand-edited captions vs the new Gemini caption", "",
              "The `.txt` keeps the hand edit. To take Gemini's instead, paste it into the `.txt`.", ""]
        for name, gem in cands:
            L += [f"**`{name}`**", f"- kept: {gem['caption']}", f"- new ({gem.get('candidateModel', '?')}): {gem['candidate']}", ""]
    return "\n".join(L)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=r"E:\warli-refs-folder")
    ap.add_argument("--out", default=str(ROOT / "datasets" / "warli-v1"))
    ap.add_argument("--no-caption", action="store_true")
    ap.add_argument("--recaption", action="store_true")
    ap.add_argument("--caption-models", default="gemini-3.8-flash,gemini-3.6-flash",
                    help="Gemini models in order, comma-separated; '' = the server's whole chain (incl. flash-lite)")
    a = ap.parse_args()
    src, out = Path(a.src), Path(a.out)
    extra = out.with_name(out.name + "-extra")
    meta_path, report_path = out.with_name(out.name + "-meta.json"), out.with_name(out.name + "-report.md")
    captions_path = out.with_name(out.name + "-captions.json")
    meta = json.loads(meta_path.read_text("utf-8")) if meta_path.exists() else {}

    log = prepare(src, out, extra, meta)
    print("\n".join(log) if log else "nothing new to copy")
    meta_path.write_text(json.dumps(meta, indent=2), "utf-8")

    if not a.no_caption:
        for folder in (out, extra):
            if caption(folder, a.recaption, a.caption_models) != 0:
                print(f"captioning incomplete in {folder.name}: re-run to retry", file=sys.stderr)

    captions = json.loads(captions_path.read_text("utf-8")) if captions_path.exists() else {}
    extra_count = sum(1 for p in extra.iterdir() if p.suffix.lower() in IMAGE_EXT)
    report_path.write_text(report(out, meta, captions, extra_count), "utf-8")
    meta_path.write_text(json.dumps(meta, indent=2), "utf-8")
    print(f"report: {report_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
