"""
Kathavani Pipeline — Base Stage

All pipeline stages inherit from this base class, ensuring
a consistent interface and error handling pattern.
"""

from abc import ABC, abstractmethod
from typing import Any

from app.models.story import Story


class PipelineStage(ABC):
    """
    Base class for all pipeline stages.

    Each stage:
    1. Reads from the Story document
    2. Performs its work (OCR, LLM analysis, image gen, etc.)
    3. Updates the Story document with results
    4. Returns the updated Story
    """

    stage_name: str = "base"

    async def run(self, story: Story) -> Story:
        """
        Execute this pipeline stage with error handling.

        Updates stage_status on the Story document before and after execution.
        """
        try:
            story.mark_stage(self.stage_name, "processing")
            await story.save()

            story = await self.execute(story)

            story.mark_stage(self.stage_name, "completed")
            await story.save()
            return story

        except Exception as e:
            story.mark_stage(self.stage_name, "failed", error=str(e))
            await story.save()
            raise

    @abstractmethod
    async def execute(self, story: Story) -> Story:
        """
        Implement the actual stage logic.

        Must return the updated Story document (do NOT call save() here,
        the run() wrapper handles persistence).
        """
        ...
