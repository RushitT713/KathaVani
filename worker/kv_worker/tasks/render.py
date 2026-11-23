"""Render + export tasks (runner "py", M4):

media.render {projectId, mode: preview|final}     the whole storyboard → MP4 (+ mix, ASS, SRT) → Asset role render-<mode>
media.export {projectId, renderAssetId, youtube}  export/: video.mp4, subtitles.gu.srt, thumbnail.jpg, youtube.txt
"""

from __future__ import annotations

import shutil
from datetime import datetime, timezone

from bson import ObjectId

from ..errors import TaskError
from ..store import abs_path, project_dir, rel_path, save_file_asset


def media_render(payload: dict, ctx) -> dict:
    db, cfg = ctx.jobs.database, ctx.config
    from ..render.render import render  # lazy: render.scene imports tasks.storyboard (no import cycle)

    mode = payload.get("mode") or "preview"
    if mode not in ("preview", "final"):
        raise TaskError("bad_mode", f"Unknown render mode {mode}.", retryable=False)
    try:
        return render(db, cfg, payload["projectId"], mode, progress=ctx.progress, check=ctx.check_cancelled, log=ctx.log)
    except ValueError as exc:
        raise TaskError("not_ready", str(exc), hint="Voice every line and composite every key frame in the Storyboard.", retryable=False) from exc


def media_export(payload: dict, ctx) -> dict:
    from ..render import cards

    db, cfg = ctx.jobs.database, ctx.config
    pid = payload["projectId"]
    asset = db["assets"].find_one({"_id": ObjectId(str(payload["renderAssetId"]))})
    if not asset:
        raise TaskError("no_render", "The render to export was not found.", hint="Render the final video first.", retryable=False)
    project = db["projects"].find_one({"_id": ObjectId(str(pid))}) or {}
    out = project_dir(cfg.storage_dir, pid, "export")
    ctx.progress(10, "Copying the video and subtitles")
    shutil.copyfile(abs_path(cfg.storage_dir, asset["path"]), out / "video.mp4")
    srt = (asset.get("meta") or {}).get("srt")
    if srt:
        shutil.copyfile(abs_path(cfg.storage_dir, srt), out / "subtitles.gu.srt")
    ctx.progress(40, "Drawing the thumbnail")
    title = (project.get("title") or {}).get("gu") or (project.get("title") or {}).get("en") or ""
    cards.thumbnail(cfg.ffmpeg, cfg.assets_dir, title, out / "thumbnail.jpg")
    (out / "youtube.txt").write_text(payload.get("youtube") or "", encoding="utf-8")
    files = {}
    for name, kind, mime in (("video.mp4", "video", "video/mp4"), ("subtitles.gu.srt", "text", "application/x-subrip"),
                             ("thumbnail.jpg", "image", "image/jpeg"), ("youtube.txt", "text", "text/plain")):
        p = out / name
        if p.is_file():
            aid = save_file_asset(db, cfg.storage_dir, pid, p, kind=kind, role=f"export-{name.split('.')[0]}", mime=mime, slot=f"export:{name}",
                                  meta={"renderAssetId": str(asset["_id"]), "bytes": p.stat().st_size, "exportedAt": datetime.now(timezone.utc).isoformat()})
            files[name] = {"assetId": str(aid), "path": rel_path(cfg.storage_dir, p), "bytes": p.stat().st_size}
    ctx.progress(100, "Exported")
    return {"dir": rel_path(cfg.storage_dir, out), "files": files, "renderAssetId": str(asset["_id"])}
