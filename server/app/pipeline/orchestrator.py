"""
Kathavani Pipeline — Orchestrator

Runs all 6 stages sequentially for a given Story document.
Called by Celery background tasks or directly in dev mode.
"""

import logging

from app.models.story import Story
from app.pipeline.stages.extract import ExtractStage
from app.pipeline.stages.understand import UnderstandStage
from app.pipeline.stages.cast import CastStage
from app.pipeline.stages.frames import FramesStage
from app.pipeline.stages.voices import VoicesStage
from app.pipeline.stages.video import VideoStage

logger = logging.getLogger(__name__)

# Pipeline stages in execution order
STAGES = [
    ExtractStage(),
    UnderstandStage(),
    CastStage(),
    FramesStage(),
    VoicesStage(),
    VideoStage(),
]


async def run_pipeline(story_id: str, start_from: str | None = None) -> Story:
    """
    Run the full pipeline (or resume from a specific stage).

    Args:
        story_id: MongoDB document ID of the Story
        start_from: Optional stage name to resume from (skips prior stages)

    Returns:
        The completed Story document
    """
    story = await Story.get(story_id)
    if not story:
        raise ValueError(f"Story not found: {story_id}")

    story.status = "processing"
    await story.save()

    # Determine which stages to run
    stages_to_run = STAGES
    if start_from:
        stage_names = [s.stage_name for s in STAGES]
        if start_from in stage_names:
            start_idx = stage_names.index(start_from)
            stages_to_run = STAGES[start_idx:]
            logger.info("Resuming pipeline from stage: %s", start_from)

    logger.info(
        "Starting pipeline for story '%s' — %d stages",
        story_id,
        len(stages_to_run),
    )

    for stage in stages_to_run:
        logger.info("▸ Running stage: %s", stage.stage_name)
        try:
            story = await stage.run(story)
        except Exception as e:
            logger.error("Pipeline failed at stage '%s': %s", stage.stage_name, e)
            story.status = "failed"
            story.error_message = f"Failed at {stage.stage_name}: {str(e)}"
            await story.save()
            raise

    story.status = "completed"
    await story.save()

    logger.info("✓ Pipeline completed for story '%s'", story_id)
    return story
