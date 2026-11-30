"""Storybook render: plan → MP4 (reference movie.shoot + assemble.py, parallel).

1. voices prepared (cached) → line durations → scene times, scene offsets (xfade), total
2. cutout.diff for every {cut} ref (cached)
3. subtitles measured with libass → wrapped lines → ASS (lines + titles) and per-scene gradient-band windows
4. frames: every scene split into ~8 s chunks, rendered in a spawn pool, each chunk its own x264 segment (crf 16)
5. audio: one FFmpeg graph (voices, ambience, sfx, music) → −14 LUFS
6. final pass: per-scene concat → xfade chain → ASS burn-in (libass) + mix → mp4 (crf 18)
"""

from __future__ import annotations

import json
import multiprocessing as mp
import os
import shutil
import subprocess
import time
from pathlib import Path

import numpy as np

from ..cards import filter_path
from . import audio, subtitles
from .layers import cut_cached
from .plan import image_refs, locate
from .scene import SceneRenderer, SceneSpec, cut_key
from .timeline import resolve, scene_offsets, scene_times

CHUNK_SEC = 8.0
SEG_CRF, FINAL_CRF, PRESET = "16", "18", "veryfast"
RENDERER_VERSION = 1


def default_procs() -> int:
    env = os.environ.get("STORYBOOK_PROCS")
    if env and env.isdigit() and int(env) > 0:
        return int(env)
    return max(1, min((os.cpu_count() or 2) - 2, 10))


def _exe(ffmpeg: str) -> str:
    return shutil.which(ffmpeg) or ffmpeg


def prepare(plan: dict, roots: dict, *, ffmpeg: str, assets_dir: Path, work: Path, out_size: tuple[int, int], log=print) -> dict:
    roots = {"assets": str(assets_dir), **{k: str(v) for k, v in roots.items()}}
    work.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []
    # 1. voices
    vcfg = plan["voice"]
    voice_files, durs = {}, {}
    used = [lid for s in plan["scenes"] for lid in s["lines"]]
    for lid in used:
        ln = plan["lines"][lid]
        if not ln.get("audio"):
            raise ValueError(f"line {lid} has no audio")
        src = locate(ln["audio"], roots)
        if not src.is_file():
            raise FileNotFoundError(f"line {lid}: audio not found: {src}")
        if vcfg["prepare"]:
            tempo = vcfg["tempo"].get(ln["speaker"], vcfg["tempo"].get("*", 1.0))
            p = audio.prep_voice(ffmpeg, src, work / "voices", tempo=tempo, max_gap=vcfg["maxGap"], lufs=vcfg["lufs"])
        else:
            p = src
        voice_files[lid] = p
        durs[lid] = audio.wav_seconds(p) if p.suffix.lower() == ".wav" else _probe_seconds(ffmpeg, p)
    log(f"voices: {len(used)} lines, {sum(durs.values()):.1f} s")
    # 2. cutouts
    cuts = {}
    for full, empty in sorted(image_refs(plan)):
        cuts[cut_key(full, empty)] = cut_cached(locate(full, roots), locate(empty, roots), work / "cuts")
    # 3. timing
    times = [scene_times(s["lines"], durs, lead=s["lead"], gap=s["gap"], tail=s["tail"], extra=s["extra"]) for s in plan["scenes"]]
    offs, total = scene_offsets([t.duration for t in times], plan["xfade"])
    # 4. subtitles
    sub_lines = [(si, lid) for si, s in enumerate(plan["scenes"]) for lid in s["lines"] if plan["lines"][lid]["subtitle"]]
    texts = [plan["lines"][lid]["text"] for _, lid in sub_lines]
    title_list = [(si, t) for si, s in enumerate(plan["scenes"]) for t in s["titles"]]
    widths = subtitles.measure(ffmpeg, Path(assets_dir) / "fonts", texts + [t["text"] for _, t in title_list], work)
    widths, title_widths = widths[:len(texts)], widths[len(texts):]
    title_boxes: list[list] = [[] for _ in plan["scenes"]]
    for (si, t), w in zip(title_list, title_widths):
        title_boxes[si].append({"text": t["text"], "from": resolve(t["from"], times[si]), "to": resolve(t["to"], times[si]),
                                "box": subtitles.title_box(t, w)})
    scene_subs: list[list] = [[] for _ in plan["scenes"]]
    items = []
    for (si, lid), text, w in zip(sub_lines, texts, widths):
        a, b = times[si].lines[lid]
        lines = subtitles.wrap(text, w)
        ev = subtitles.events([{"start": a, "end": b, "lines": lines}])[0]
        scene_subs[si].append((ev["start"], ev["end"], len(lines)))
        items.append({"start": offs[si] + a, "end": offs[si] + b, "lines": lines})
    titles = []
    for si, s in enumerate(plan["scenes"]):
        for t in s["titles"]:
            a, b = resolve(t["from"], times[si]), resolve(t["to"], times[si])
            titles.append({**t, "start": offs[si] + a, "end": offs[si] + b})
    (work / "subs.ass").write_text(subtitles.ass_doc(subtitles.events(items), titles), encoding="utf-8")
    from ..subs import srt_time
    srt = [f"{i}\n{srt_time(it['start'])} --> {srt_time(it['end'] + 0.15)}\n" + "\n".join(it["lines"]) + "\n\n" for i, it in enumerate(items, 1)]
    (work / "subtitles.gu.srt").write_text("".join(srt), encoding="utf-8")
    specs = [SceneSpec(plan=plan, index=si, times=times[si], roots=roots, cuts=cuts, out=out_size,
                       sky_dir=str(Path(assets_dir) / "sky"), subs=scene_subs[si]) for si in range(len(plan["scenes"]))]
    # audio cues (global seconds)
    loops, sfx = [], []
    for si, s in enumerate(plan["scenes"]):
        R = lambda ref, _t=times[si]: resolve(ref, _t)  # noqa: E731
        for c in s["ambience"]:
            a, b = R(c["from"]), R(c["to"])
            loops.append((_cue_file(c, "ambience", roots), offs[si] + a, b - a, c["gainDb"], c["fade"]))
        for c in s["sfx"]:
            sfx.append((_cue_file(c, "sfx", roots), offs[si] + R(c["at"]), c["gainDb"]))
    voices = [(voice_files[lid], offs[si] + times[si].lines[lid][0]) for si, s in enumerate(plan["scenes"]) for lid in s["lines"]]
    mu = plan.get("music")
    music = (locate(mu["file"], roots), mu["gainDb"], mu["fade"]) if mu else None
    for p in [x[0] for x in loops + sfx] + ([music[0]] if music else []):
        if not Path(p).is_file():
            raise FileNotFoundError(f"audio file not found: {p}")
    return {"specs": specs, "times": times, "offsets": offs, "total": total, "durs": durs, "voices": voices, "loops": loops,
            "sfx": sfx, "music": music, "warnings": warnings, "subtitles": len(items), "titleBoxes": title_boxes}


def _cue_file(c: dict, kind: str, roots: dict) -> Path:
    if c.get("file"):
        return locate(c["file"], roots)
    return Path(roots["assets"]) / "audio" / kind / f"{c['name']}.mp3"


def _probe_seconds(ffmpeg: str, p: Path) -> float:
    probe = _exe(ffmpeg).replace("ffmpeg", "ffprobe")
    out = subprocess.run([probe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


def framing_report(prep: dict) -> dict:
    """Characters clipped by the frame during camera holds, and characters under a title (both in global seconds),
    + the camera warnings."""
    clips, under, warns = [], [], []
    for spec, off in zip(prep["specs"], prep["offsets"]):
        r = SceneRenderer(spec)
        sid = spec.plan["scenes"][spec.index]["id"]
        clips += [{**c, "scene": sid, "from": round(off + c["from"], 2), "to": round(off + c["to"], 2)} for c in r.clips]
        for c in title_overlaps(r, prep.get("titleBoxes", [[]] * len(prep["specs"]))[spec.index]):
            under.append({**c, "scene": sid, "from": round(off + c["from"], 2), "to": round(off + c["to"], 2)})
        warns += r.warnings
    return {"clips": clips, "titles": under, "warnings": warns}


def title_overlaps(r: SceneRenderer, titles: list[dict], step: float = 0.1) -> list[dict]:
    """[{character, title, from, to}] while a character's bbox (as framed) touches a title's ink box (@1920×1080)."""
    from .camera import crop
    PW, PH = subtitles.PLAY
    out = []
    for tt in titles:
        tb = tt["box"]
        cur: dict[str, dict] = {}
        n = max(1, int((tt["to"] - tt["from"]) / step))
        for i in range(n + 1):
            t = min(tt["from"] + i * step, r.D - 1e-3)
            x0, y0, cw, ch = crop(r.W, r.H, *r.cam.at(t), PW / PH)
            for name, f in r.figures.items():
                b = f.box(t)
                if not b:
                    continue
                fb = ((b[0] - x0) * PW / cw, (b[1] - y0) * PH / ch, (b[2] - x0) * PW / cw, (b[3] - y0) * PH / ch)
                if fb[0] < tb[2] and fb[2] > tb[0] and fb[1] < tb[3] and fb[3] > tb[1]:
                    c = cur.setdefault(name, {"character": name, "title": tt["text"], "from": t, "to": t})
                    c["to"] = t
        out += cur.values()
    return out


# ---- frames (runs in pool processes) ----
_RENDERERS: dict = {}


def _renderer(spec: SceneSpec) -> SceneRenderer:
    key = (spec.index, spec.out, spec.times.duration, spec.plan["scenes"][spec.index]["id"])
    r = _RENDERERS.get(key)
    if r is None:
        _RENDERERS.clear()
        r = _RENDERERS[key] = SceneRenderer(spec)
    return r


def render_chunk(args) -> dict:
    spec, f0, f1, fps, out, ffmpeg = args
    t0 = time.time()
    r = _renderer(spec)
    OW, OH = spec.out
    cmd = [_exe(ffmpeg), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{OW}x{OH}", "-r", str(fps), "-i", "-",
           "-c:v", "libx264", "-preset", PRESET, "-crf", SEG_CRF, "-pix_fmt", "yuv420p", "-r", str(fps), str(out)]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        for n in range(f0, f1):
            p.stdin.write(r.frame(n / fps).tobytes())
        p.stdin.close()
    except BaseException:
        p.kill()
        raise
    err = p.stderr.read().decode("utf-8", "replace")
    if p.wait() != 0:
        raise RuntimeError(f"segment encode failed: {err[-500:]}")
    return {"scene": spec.index, "frames": f1 - f0, "sec": time.time() - t0, "warnings": r.warnings}


def render_frame(spec: SceneSpec, t: float) -> np.ndarray:
    """One frame, for tests and previews."""
    return SceneRenderer(spec).frame(t)


def render_plan(plan: dict, roots: dict, out: Path, *, ffmpeg: str = "ffmpeg", assets_dir: Path, size: tuple[int, int] = (1920, 1080),
                work: Path | None = None, procs: int | None = None, scenes: list[str] | None = None,
                progress=lambda pct, msg=None: None, check=lambda: None, log=print) -> dict:
    """Render the plan to `out`. `scenes` = a subset of scene ids (a test excerpt). Returns a report dict."""
    t_start = time.time()
    out = Path(out)
    work = Path(work) if work else out.parent / f"{out.stem}_work"
    if scenes:
        keep = [s for s in plan["scenes"] if s["id"] in scenes]
        if not keep:
            raise ValueError(f"no scene matches {scenes}")
        plan = {**plan, "scenes": keep}
    progress(1, "Preparing voices, cut-outs and subtitles")
    prep = prepare(plan, roots, ffmpeg=ffmpeg, assets_dir=assets_dir, work=work, out_size=size, log=log)
    fps = int(plan["fps"])
    framing = framing_report(prep)
    for c in framing["clips"]:
        log(f"framing: {c['character']} clipped ({'/'.join(c['edges'])}) in {c['scene']} {c['from']:.1f}-{c['to']:.1f} s")
    log(f"framing: {len(framing['clips'])} clipped characters during camera holds")
    for c in framing["titles"]:
        log(f"framing: title \"{c['title']}\" overlaps {c['character']} in {c['scene']} {c['from']:.1f}-{c['to']:.1f} s")
    t_prep = time.time() - t_start
    log(f"prepared in {t_prep:.1f} s; total {prep['total']:.2f} s")
    # frames
    seg_dir = work / "segments"
    if seg_dir.exists():
        shutil.rmtree(seg_dir)
    seg_dir.mkdir(parents=True)
    jobs, lists = [], []
    step = int(CHUNK_SEC * fps)
    for spec in prep["specs"]:
        n = int(round(spec.times.duration * fps))
        segs = []
        for k, f0 in enumerate(range(0, n, step)):
            seg = seg_dir / f"s{spec.index:02d}_{k:03d}.mp4"
            segs.append(seg)
            jobs.append((spec, f0, min(n, f0 + step), fps, seg, ffmpeg))
        lst = seg_dir / f"scene{spec.index:02d}.txt"
        lst.write_text("".join(f"file '{s.name}'\n" for s in segs), encoding="utf-8")
        lists.append(lst)
    # chunks of one scene are queued together, so a pool process usually reuses its loaded scene
    procs = procs or default_procs()
    total_frames = sum(j[2] - j[1] for j in jobs)
    done, warns = 0, set()
    t_frames = time.time()
    log(f"frames: {total_frames} in {len(jobs)} chunks on {procs} processes")
    if procs == 1:
        results = map(render_chunk, jobs)
        for res in results:
            done += res["frames"]
            warns.update(res["warnings"])
            check()
            progress(5 + 80 * done / total_frames, f"Frames {done}/{total_frames}")
    else:
        with mp.get_context("spawn").Pool(procs) as pool:
            for res in pool.imap_unordered(render_chunk, jobs):
                done += res["frames"]
                warns.update(res["warnings"])
                check()
                el = time.time() - t_frames
                progress(5 + 80 * done / total_frames, f"Frames {done}/{total_frames} · {done / el:.1f} fps")
    frame_sec = time.time() - t_frames
    log(f"frames rendered in {frame_sec:.1f} s ({total_frames / frame_sec:.1f} fps)")
    # audio
    progress(86, "Mixing the audio")
    mix_wav = work / "mix.wav"
    audio.mix(ffmpeg, mix_wav, prep["total"], voices=prep["voices"], loops=prep["loops"], sfx=prep["sfx"], music=prep["music"])
    # final pass
    progress(90, "Joining scenes, burning subtitles")
    n = len(lists)
    cmd = [_exe(ffmpeg), "-v", "error", "-y"]
    for lst in lists:
        cmd += ["-f", "concat", "-safe", "0", "-i", str(lst.relative_to(work).as_posix())]
    cmd += ["-i", mix_wav.name]
    vf = [f"[{i}:v]settb=AVTB,setpts=PTS-STARTPTS,fps={fps}[s{i}]" for i in range(n)]
    prev = "s0"
    for i in range(1, n):
        off = prep["offsets"][i]
        vf.append(f"[{prev}][s{i}]xfade=transition=fade:duration={plan['xfade']}:offset={off:.3f}[x{i}]")
        prev = f"x{i}"
    vf.append(f"[{prev}]ass=subs.ass:fontsdir={filter_path(Path(assets_dir) / 'fonts', work)}[vout]")
    script = work / "final.filter.txt"
    script.write_text(";\n".join(vf), encoding="utf-8")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = work / "final.mp4"
    cmd += ["-/filter_complex", script.name, "-map", "[vout]", "-map", f"{n}:a", "-t", f"{prep['total']:.3f}",
            "-c:v", "libx264", "-preset", PRESET, "-crf", FINAL_CRF, "-pix_fmt", "yuv420p", "-r", str(fps),
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp_out.name]
    r = subprocess.run(cmd, cwd=work, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"final pass failed: {r.stderr.decode('utf-8', 'replace')[-800:]}")
    shutil.move(str(tmp_out), out)
    progress(97, "Measuring loudness")
    from ..mix import _measure
    m = _measure(ffmpeg, out)
    report = {
        "size": list(size), "fps": fps, "frames": total_frames, "seconds": round(prep["total"], 3), "renderSec": round(time.time() - t_start, 1),
        "prepSec": round(t_prep, 1), "frameSec": round(frame_sec, 1), "procs": procs, "rendererVersion": RENDERER_VERSION,
        "loudness": {"I": float(m["input_i"]), "TP": float(m["input_tp"]), "LRA": float(m["input_lra"])},
        "subtitles": prep["subtitles"], "warnings": sorted(warns | set(prep["warnings"])), "framing": framing["clips"], "titleOverlaps": framing["titles"],
        "scenes": [{"id": s.plan["scenes"][s.index]["id"], "start": round(o, 3), "dur": round(s.times.duration, 3),
                    "lines": {k: [round(a, 3), round(b, 3)] for k, (a, b) in s.times.lines.items()}}
                   for s, o in zip(prep["specs"], prep["offsets"])],
    }
    (work / "render.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    progress(100, f"Rendered {total_frames} frames in {report['renderSec']} s")
    return report


SIZES = {"preview": (1280, 720), "final": (1920, 1080)}


def render_project(db, cfg, project_id, mode: str = "preview", *, progress=lambda pct, msg=None: None, check=lambda: None,
                   log=lambda m, lvl="info": None) -> dict:
    """media.render for a project in the storybook motion style: its imported plan → render-<mode> Asset."""
    from datetime import datetime, timezone

    from ...store import project_dir, rel_path, save_file_asset
    from ...tasks.storybook import load_project_plan, work_dir

    plan, roots = load_project_plan(db, cfg.storage_dir, project_id)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = project_dir(cfg.storage_dir, project_id, "render", f"{mode}-{stamp}")
    work = work_dir(cfg.storage_dir, project_id)
    video = out_dir / "video.mp4"
    rep = render_plan(plan, roots, video, ffmpeg=cfg.ffmpeg, assets_dir=cfg.assets_dir, size=SIZES.get(mode, SIZES["preview"]),
                      work=work, progress=progress, check=check, log=lambda m: log(m))
    shutil.copyfile(work / "subtitles.gu.srt", out_dir / "subtitles.gu.srt")
    (out_dir / "render.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding="utf-8")
    chapters = [{"beatId": s["id"], "at": s["start"], "shotId": None} for s in rep["scenes"]]
    meta = {**{k: v for k, v in rep.items() if k != "scenes"}, "mode": mode, "motionStyle": "storybook", "chapters": chapters,
            "loudness": {"delivered": rep["loudness"]}, "dir": rel_path(cfg.storage_dir, out_dir),
            "srt": rel_path(cfg.storage_dir, out_dir / "subtitles.gu.srt")}
    aid = save_file_asset(db, cfg.storage_dir, project_id, video, kind="video", role=f"render-{mode}", mime="video/mp4", slot=f"render:{mode}", meta=meta)
    return {"assetId": str(aid), "video": rel_path(cfg.storage_dir, video), "mode": mode, "seconds": rep["seconds"], "renderSec": rep["renderSec"],
            "loudness": rep["loudness"], "warnings": rep["warnings"], "frames": rep["frames"], "motionStyle": "storybook"}
