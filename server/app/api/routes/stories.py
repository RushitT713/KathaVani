"""
Kathavani — Story API Routes

REST endpoints for creating stories, triggering the pipeline,
and checking progress.
"""

import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, UploadFile, File, Form, BackgroundTasks
from pydantic import BaseModel

from app.models.story import Story
from app.pipeline.orchestrator import run_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/stories", tags=["Stories"])


def _to_web_url(path_str: Optional[str]) -> Optional[str]:
    """Convert absolute filesystem path to relative web URL."""
    if not path_str:
        return None
    normalized = path_str.replace("\\", "/")
    if normalized.startswith("http://") or normalized.startswith("https://"):
        return normalized
    if "/media/" in normalized:
        return "/media/" + normalized.split("/media/", 1)[1]
    if "/output/" in normalized:
        return "/output/" + normalized.split("/output/", 1)[1]
    if not normalized.startswith("/"):
        return "/" + normalized
    return normalized


# ── Request / Response Schemas ────────────────────────────────────────


class StoryCreateText(BaseModel):
    """Create a story from direct text input."""
    raw_text: str
    title: str = ""


class StoryResponse(BaseModel):
    """Story response for the frontend."""
    id: str
    status: str
    current_stage: str
    stage_status: dict[str, str]
    title: str = ""
    error_message: Optional[str] = None
    final_video_url: Optional[str] = None
    blueprint: Optional[dict] = None
    extracted_text: Optional[str] = None
    raw_text: str = ""

    @classmethod
    def from_story(cls, story: Story) -> "StoryResponse":
        title = ""
        blueprint_data = None
        if story.blueprint:
            title = story.blueprint.title or story.blueprint.title_english
            if story.blueprint.production:
                production = story.blueprint.production
                script = production.approved_script or production.draft
                title = production.title or (script.title if script else '') or title
            blueprint_data = story.blueprint.model_dump()
            # Normalize asset paths in blueprint for browser rendering
            if "characters" in blueprint_data:
                for c in blueprint_data["characters"]:
                    if c.get("character_sheet_url"):
                        c["character_sheet_url"] = _to_web_url(c["character_sheet_url"])
            if "scenes" in blueprint_data:
                for s in blueprint_data["scenes"]:
                    if s.get("background_url"):
                        s["background_url"] = _to_web_url(s["background_url"])
                    if s.get("composite_frame_url"):
                        s["composite_frame_url"] = _to_web_url(s["composite_frame_url"])
                    if s.get("narration_audio_url"):
                        s["narration_audio_url"] = _to_web_url(s["narration_audio_url"])
                    for d in s.get("dialogue", []):
                        if d.get("audio_url"):
                            d["audio_url"] = _to_web_url(d["audio_url"])

        return cls(
            id=str(story.id),
            status=story.status,
            current_stage=story.current_stage,
            stage_status=story.stage_status,
            title=title,
            error_message=story.error_message,
            final_video_url=_to_web_url(story.final_video_url),
            blueprint=blueprint_data,
            extracted_text=story.extracted_text,
            raw_text=story.raw_text,
        )


# ── Endpoints ─────────────────────────────────────────────────────────


@router.post("/from-text", response_model=StoryResponse)
async def create_story_from_text(body: StoryCreateText):
    """Create a new story from direct Gujarati text input."""
    story = Story(
        raw_text=body.raw_text,
        source_type="text",
    )
    await story.insert()
    logger.info("Story created from text: %s", story.id)
    return StoryResponse.from_story(story)


@router.post("/from-image", response_model=StoryResponse)
async def create_story_from_image(
    file: Optional[UploadFile] = File(None),
    files: Optional[list[UploadFile]] = File(None),
    title: str = Form(""),
):
    """Create a new story from one or more scanned page images and run OCR."""
    from pathlib import Path
    from app.core.config import settings
    from app.pipeline.stages.extract import ExtractStage

    # Collect all uploaded files
    target_files = []
    if files:
        target_files = [f for f in files if f.filename]
    elif file and file.filename:
        target_files = [file]

    if not target_files:
        raise HTTPException(status_code=400, detail="No image file provided")

    # Save uploaded images
    from uuid import uuid4
    from PIL import Image
    import io
    upload_dir = Path(settings.media_dir) / "uploads" / uuid4().hex
    upload_dir.mkdir(parents=True, exist_ok=True)

    saved_paths = []
    for f in target_files:
        file_path = upload_dir / f"{uuid4().hex}.png"
        content = await f.read(20 * 1024 * 1024 + 1)
        if not content or len(content) > 20 * 1024 * 1024:
            raise HTTPException(422, 'Each page image must be smaller than 20 MB.')
        try:
            with Image.open(io.BytesIO(content)) as image:
                image.convert('RGB').save(file_path, format='PNG')
        except Exception as exc:
            raise HTTPException(422, 'Could not read this page image.') from exc
        saved_paths.append(str(file_path))

    story = Story(
        source_type="image",
        source_image_url="||".join(saved_paths),
    )
    await story.insert()
    logger.info("Story created from %d image(s): %s", len(saved_paths), story.id)

    # Immediately perform Vision OCR extraction so frontend receives transcribed text
    try:
        extract_stage = ExtractStage()
        story = await extract_stage.run(story)
        logger.info("OCR completed for story %s (%d chars)", story.id, len(story.extracted_text or ""))
    except Exception as e:
        logger.error("OCR execution error for story %s: %s", story.id, e)

    return StoryResponse.from_story(story)


@router.post("/{story_id}/run", response_model=StoryResponse)
async def run_story_pipeline(
    story_id: str,
    background_tasks: BackgroundTasks,
    start_from: Optional[str] = None,
):
    """
    Trigger the pipeline for a story asynchronously.
    Returns immediately with status='processing', allowing the UI to poll progress.
    """
    story = await Story.get(story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story not found")

    result = await Story.get_motor_collection().update_one(
        {"_id": story.id, "blueprint.production": None, "status": {"$ne": "processing"}},
        {"$set": {"status": "processing", "error_message": None}},
    )
    if not result.matched_count:
        raise HTTPException(409, "The legacy renderer is unavailable for screenplay projects or active runs.")
    story.status = "processing"
    story.error_message = None

    background_tasks.add_task(run_pipeline, story_id, start_from)
    logger.info("Pipeline dispatched to background for story %s", story_id)
    return StoryResponse.from_story(story)


@router.get("/{story_id}", response_model=StoryResponse)
async def get_story(story_id: str):
    """Get a story's current status and data."""
    story = await Story.get(story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story not found")
    return StoryResponse.from_story(story)


@router.get("/{story_id}/blueprint")
async def get_story_blueprint(story_id: str):
    """Get the full Story Blueprint (after analysis is complete)."""
    story = await Story.get(story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story not found")
    if not story.blueprint:
        raise HTTPException(status_code=400, detail="Blueprint not yet generated — run the pipeline first")
    return story.blueprint.model_dump()


@router.get("/", response_model=list[StoryResponse])
async def list_stories():
    """List all stories."""
    stories = await Story.find_all().to_list()
    return [StoryResponse.from_story(s) for s in stories]


@router.delete("/{story_id}")
async def delete_story(story_id: str):
    """Delete a story and its associated media."""
    story = await Story.get(story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story not found")

    # TODO: Clean up media files from disk
    await story.delete()
    return {"message": "Story deleted", "id": story_id}
