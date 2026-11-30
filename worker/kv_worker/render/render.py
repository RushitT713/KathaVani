"""Render (PRD FR-27–FR-34): the whole storyboard → one MP4 (preview 1280x720 or final 1920x1080, 24 fps).

Frames are composed in Python (scene.ShotRenderer) and piped as rawvideo rgb24 into FFmpeg, which burns the ASS
subtitles (libass) and muxes the mastered mix. Sequence: title card (3 s) → shots → end card (3 s).
Transitions: cut; dissolve 12 f; dip to black 8 f out + 8 f in; mood wall crossfade 0.5 s across a cut at one location.
Motion style (project.motionStyle): "classic" (scene.ShotRenderer, the default), "living_tableau" (tableau.py) or
"storybook" (storybook/: the imported scene plan, not the storyboard; docs/STORYBOOK.md).
"""

from __future__ import annotations

import json
import subprocess
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

from ..media.plate import MOODS
from ..store import abs_path, project_dir, rel_path, save_file_asset
from . import cards, mix, subs
from .clip import ClipShot
from .cards import filter_path
from .motion import FPS, ease
from .scene import ShotRenderer, load_sky
from .tableau import TableauShotRenderer
from .tableau_plan import plan_shots
from .timeline import DIP_FRAMES, DISSOLVE_FRAMES, load_timeline

SIZES = {"preview": (1280, 720), "final": (1920, 1080)}
CRF, PRESET = "18", "veryfast"
RENDERER_VERSION = 4
MOTION_STYLES = ("classic", "living_tableau", "storybook")
MOOD_XFADE = 0.5


def _border_strips(border: Image.Image, size: tuple[int, int]):
    """Rows of the border image with paint, as (y0, y1, rgb float, alpha float) blocks: only those rows are blended."""
    b = np.asarray(border.convert("RGBA").resize(size, Image.LANCZOS), np.float32)
    rows = np.nonzero(b[..., 3].max(axis=1) > 0)[0]
    blocks, start = [], None
    for i, r in enumerate(rows):
        if start is None:
            start = r
        if i == len(rows) - 1 or rows[i + 1] != r + 1:
            blocks.append((int(start), int(r) + 1))
            start = None
    return [(y0, y1, b[y0:y1, :, :3], b[y0:y1, :, 3:] / 255) for y0, y1 in blocks]


def _apply_border(arr: np.ndarray, strips) -> np.ndarray:
    for y0, y1, rgb, a in strips:
        arr[y0:y1] = (arr[y0:y1] * (1 - a) + rgb * a).astype(np.uint8)
    return arr


def _fade(arr: np.ndarray, v: float) -> np.ndarray:
    return arr if v >= 0.999 else (arr.astype(np.float32) * max(0.0, v)).astype(np.uint8)


class Frames:
    """Global frame n → RGB uint8 array (H, W, 3)."""

    def __init__(self, db, cfg, tl, size, border, sky, title_img, end_img, motion_style: str = "classic"):
        self.db, self.cfg, self.tl, self.size = db, cfg, tl, size
        self.motion_style = motion_style if motion_style in MOTION_STYLES else "classic"
        self.border_1080 = border
        self.strips = _border_strips(border, size) if border is not None else []
        self.sky = sky
        self.title = np.asarray(title_img.convert("RGB"))
        self.end = np.asarray(end_img.convert("RGB"))
        self.spans = tl.shots
        self.bounds = [(int(round(s.start * FPS)), int(round(s.end * FPS))) for s in self.spans]
        self.title_n = self.bounds[0][0] if self.bounds else int(tl.total * FPS)
        self.end_n = self.bounds[-1][1] if self.bounds else self.title_n
        self.renderers: dict[int, ShotRenderer] = {}
        self.warnings: list[str] = []
        self.plans = plan_shots(self.spans) if self.motion_style == "living_tableau" else None

    def _procedural(self, i: int):
        if self.plans is None:
            return ShotRenderer(self.db, self.cfg, self.spans[i], self.size, border_1080=self.border_1080, sky=self.sky)
        prev = None
        if not self.plans[i].scene_start and i > 0:
            p = self.renderer(i - 1)
            prev = p.end_poses() if hasattr(p, "end_poses") else None
        return TableauShotRenderer(self.db, self.cfg, self.spans[i], self.size, border_1080=self.border_1080, sky=self.sky,
                                   plan=self.plans[i], prev_poses=prev)

    def clip_for(self, i: int) -> ClipShot | None:
        """The uploaded motion clip of shot i, or None (procedural). A missing/unreadable clip falls back with a warning."""
        sp = self.spans[i]
        aid = (sp.shot.get("motionClip") or {}).get("assetId")
        if not aid:
            return None
        sid = sp.shot.get("shotId")
        asset = self.db["assets"].find_one({"_id": aid})
        path = abs_path(self.cfg.storage_dir, asset["path"]) if asset else None
        if path is None or not path.is_file():
            self.warnings.append(f"{sid}: motion clip file is missing; procedural animation used")
            return None
        try:
            return ClipShot(self.cfg.ffmpeg, path, self.size, sp.dur, shot_id=sid)
        except Exception as exc:  # unreadable video: never fail the whole render
            self.warnings.append(f"{sid}: motion clip unreadable ({exc}); procedural animation used")
            return None

    def renderer(self, i: int):
        if i not in self.renderers:
            r = self.clip_for(i) or self._procedural(i)
            self.warnings += [f"{self.spans[i].shot['shotId']}: {w}" for w in r.warnings]
            self.renderers[i] = r
            for k in [k for k in self.renderers if k < i - 1]:
                old = self.renderers.pop(k)
                if hasattr(old, "close"):
                    old.close()
        return self.renderers[i]

    def close(self) -> None:
        for r in self.renderers.values():
            if hasattr(r, "close"):
                r.close()

    def wall_for(self, i: int, t: float):
        """Mood wall colour of shot i at shot time t: crossfades across a cut to the same location in another mood."""
        s = self.spans[i]
        own = np.array(MOODS.get(s.shot.get("mood") or "day", MOODS["day"]), np.float32)
        h = MOOD_XFADE / 2
        if i > 0 and t < h:
            p = self.spans[i - 1]
            if p.trans_out == "cut" and p.shot.get("locationKey") == s.shot.get("locationKey") and p.shot.get("mood") != s.shot.get("mood"):
                prev = np.array(MOODS.get(p.shot.get("mood") or "day", MOODS["day"]), np.float32)
                w = ease(0.5 + t / MOOD_XFADE)
                return tuple(prev * (1 - w) + own * w)
        if i + 1 < len(self.spans) and s.dur - t < h:
            nx = self.spans[i + 1]
            if s.trans_out == "cut" and nx.shot.get("locationKey") == s.shot.get("locationKey") and nx.shot.get("mood") != s.shot.get("mood"):
                nxt = np.array(MOODS.get(nx.shot.get("mood") or "day", MOODS["day"]), np.float32)
                w = ease(0.5 - (s.dur - t) / MOOD_XFADE)
                return tuple(own * (1 - w) + nxt * w)
        return None

    def shot_frame(self, i: int, gt: float) -> np.ndarray:
        s = self.spans[i]
        t = gt - s.start
        img = self.renderer(i).frame(max(-1.0, t), gt, self.wall_for(i, t))
        return np.asarray(img)

    def get(self, n: int) -> np.ndarray:
        gt = n / FPS
        if n < self.title_n:  # title card: fade in from black, dip into the first shot
            v = min(1.0, (n + 0.5) / 12, (self.title_n - n - 0.5) / (DIP_FRAMES / 2))
            return _fade(self.title, v)
        if n >= self.end_n:  # end card: from black, fade out at the very end
            total = int(round(self.tl.total * FPS))
            v = min(1.0, (n - self.end_n + 0.5) / (DIP_FRAMES / 2), (total - n - 0.5) / 12)
            return _fade(self.end, v)
        i = next(k for k, (a, b) in enumerate(self.bounds) if a <= n < b)
        a, b = self.bounds[i]
        s = self.spans[i]
        arr = self.shot_frame(i, gt)
        half = DISSOLVE_FRAMES // 2
        if i > 0 and self.spans[i - 1].trans_out == "dissolve" and n < a + half:
            w = (n - (a - half) + 0.5) / DISSOLVE_FRAMES
            arr = (self.shot_frame(i - 1, gt).astype(np.float32) * (1 - w) + arr.astype(np.float32) * w).astype(np.uint8)
        elif s.trans_out == "dissolve" and i + 1 < len(self.spans) and n >= b - half:
            w = (n - (b - half) + 0.5) / DISSOLVE_FRAMES
            arr = (arr.astype(np.float32) * (1 - w) + self.shot_frame(i + 1, gt).astype(np.float32) * w).astype(np.uint8)
        dip = DIP_FRAMES // 2
        v = 1.0
        if i == 0 or self.spans[i - 1].trans_out == "dip":
            v = min(v, (n - a + 0.5) / dip)
        if s.trans_out == "dip":
            v = min(v, (b - n - 0.5) / dip)
        arr = np.ascontiguousarray(arr)
        arr = _apply_border(arr.copy() if not arr.flags.writeable else arr, self.strips)
        return _fade(arr, v)


def chapters(tl) -> list[dict]:
    out, seen = [], set()
    for s in tl.shots:
        b = s.shot.get("beatId")
        if b and b not in seen:
            seen.add(b)
            out.append({"beatId": b, "at": round(s.start, 2), "shotId": s.shot.get("shotId")})
    return out


def render(db, cfg, project_id, mode: str = "preview", *, progress=lambda pct, msg=None: None, check=lambda: None, log=lambda m, lvl="info": None,
           motion_style: str | None = None, shot_ids: list[str] | None = None, out_dir: Path | None = None, save_asset: bool = True,
           title_sec: float | None = None, end_sec: float | None = None) -> dict:
    """motion_style None = the project's `motionStyle` (default "classic"). shot_ids / out_dir / save_asset=False /
    title_sec / end_sec make a test excerpt that is written to out_dir only (no Asset, the project is not touched)."""
    t_start = time.time()
    size = SIZES.get(mode, SIZES["preview"])
    W, H = size
    if motion_style is None:
        from bson import ObjectId
        motion_style = (db["projects"].find_one({"_id": ObjectId(str(project_id))}, {"motionStyle": 1}) or {}).get("motionStyle") or "classic"
    if motion_style not in MOTION_STYLES:
        raise ValueError(f"Unknown motion style {motion_style}.")
    if motion_style == "storybook":
        from .storybook.render import render_project
        return render_project(db, cfg, project_id, mode, progress=progress, check=check, log=log)
    tl_opts = {k: v for k, v in (("title_sec", title_sec), ("end_sec", end_sec)) if v is not None}
    tl = load_timeline(db, project_id, shot_ids=shot_ids, **tl_opts)
    if not tl.shots:
        raise ValueError("The project has no shots.")
    missing = [ln.id for ln in tl.lines() if not ln.audio]
    if missing:
        raise ValueError(f"Lines without audio: {', '.join(missing)}")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = Path(out_dir) if out_dir is not None else project_dir(cfg.storage_dir, project_id, "render", f"{mode}-{stamp}")
    work = out_dir / "work"
    work.mkdir(parents=True, exist_ok=True)
    assets = cfg.assets_dir

    # 1. audio
    progress(1, "Mixing the audio")
    x, mix_rep = mix.build_mix(cfg.ffmpeg, cfg.storage_dir, assets, tl)
    mix_wav = out_dir / "mix.wav"
    loud = mix.master(cfg.ffmpeg, x, work, mix_wav)
    progress(4, f"Mix at {loud['after']['I']:.1f} LUFS / {loud['after']['TP']:.1f} dBTP")

    # 2. subtitles + cards
    evts = subs.events(tl.lines())
    border_p = assets / "style" / "warli-border.png"
    border = Image.open(border_p).convert("RGBA") if border_p.is_file() else None
    blocks = _border_strips(border, size) if border is not None else []
    strip = (blocks[-1][0], blocks[-1][1]) if blocks and blocks[-1][1] >= H - 1 else None  # the bottom border strip
    widths = subs.measure_widths(cfg.ffmpeg, assets / "fonts", [t for _, _, t in evts], size, work)
    (out_dir / "subs.ass").write_text(subs.ass_doc(evts, size, strip, widths), encoding="utf-8")
    (out_dir / "subtitles.gu.srt").write_text(subs.srt_doc(evts), encoding="utf-8")
    title_gu = (tl.title or {}).get("gu") or (tl.title or {}).get("en") or ""
    title_png = cards.title_card(cfg.ffmpeg, assets, title_gu, work / "title.png", size)
    end_png = cards.end_card(cfg.ffmpeg, assets, work / "end.png", size)

    # 3. frames → FFmpeg
    frames = Frames(db, cfg, tl, size, border, load_sky(assets), Image.open(title_png), Image.open(end_png), motion_style=motion_style)
    N = tl.frames
    video = out_dir / "video.mp4"
    exe = shutil.which(cfg.ffmpeg) or cfg.ffmpeg
    cmd = [exe, "-hide_banner", "-loglevel", "error", "-y",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-i", mix_wav.name,
           "-filter_complex", f"[0:v]ass=subs.ass:fontsdir={filter_path(assets / 'fonts', out_dir)}[v]",
           "-map", "[v]", "-map", "1:a", "-t", f"{tl.total:.3f}",
           "-c:v", "libx264", "-preset", PRESET, "-crf", CRF, "-pix_fmt", "yuv420p", "-r", str(FPS),
           "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", video.name]
    proc = subprocess.Popen(cmd, cwd=out_dir, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    t_frames = time.time()
    try:
        for n in range(N):
            arr = frames.get(n)
            proc.stdin.write(arr.tobytes())
            if n % (FPS * 4) == 0 and n:
                check()
                el = time.time() - t_frames
                eta = el / n * (N - n)
                progress(5 + 90 * n / N, f"Frame {n}/{N} · {n / el:.1f} fps · ETA {int(eta // 60)}:{int(eta % 60):02d}")
        proc.stdin.close()
    except BaseException:
        proc.kill()
        frames.close()
        raise
    frames.close()
    err = proc.stderr.read().decode("utf-8", "replace") if proc.stderr else ""
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg encode failed: {err[-800:]}")
    frame_sec = time.time() - t_frames

    # 4. measure what was delivered
    progress(97, "Measuring the loudness of the video")
    delivered = mix._measure(cfg.ffmpeg, video)
    shutil.rmtree(work, ignore_errors=True)
    report = {
        "mode": mode, "size": [W, H], "fps": FPS, "frames": N, "seconds": tl.total, "renderSec": round(time.time() - t_start, 1),
        "frameSec": round(frame_sec, 1), "loudness": {**loud, "delivered": {"I": float(delivered["input_i"]), "TP": float(delivered["input_tp"]), "LRA": float(delivered["input_lra"])}},
        "mix": mix_rep, "subtitles": len(evts), "chapters": chapters(tl), "warnings": frames.warnings, "rendererVersion": RENDERER_VERSION,
        "motionStyle": motion_style, **({"cameras": [p.move for p in frames.plans]} if frames.plans else {}),
        "shots": [{"shotId": s.shot.get("shotId"), "start": round(s.start, 3), "dur": round(s.dur, 3), "transOut": s.trans_out, "keyMoment": s.key_moment,
                  **({"motionClip": True} if (s.shot.get("motionClip") or {}).get("assetId") else {})} for s in tl.shots],
        "lines": [{"id": ln.id, "start": ln.start, "dur": ln.dur} for ln in tl.lines()],
    }
    (out_dir / "render.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    if not save_asset:
        progress(100, f"Rendered {N} frames in {report['renderSec']} s")
        return {"assetId": None, "video": str(video), **{k: report[k] for k in ("mode", "seconds", "renderSec", "loudness", "warnings", "frames", "motionStyle")}}
    aid = save_file_asset(db, cfg.storage_dir, project_id, video, kind="video", role=f"render-{mode}", mime="video/mp4", slot=f"render:{mode}",
                          meta={**{k: v for k, v in report.items() if k not in ("lines", "shots")}, "dir": rel_path(cfg.storage_dir, out_dir),
                                "srt": rel_path(cfg.storage_dir, out_dir / "subtitles.gu.srt")})
    progress(100, f"Rendered {N} frames in {report['renderSec']} s")
    return {"assetId": str(aid), "video": rel_path(cfg.storage_dir, video), **{k: report[k] for k in ("mode", "seconds", "renderSec", "loudness", "warnings", "frames")}}
