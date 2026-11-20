"""
Kathavani — Story Data Models

The Story Blueprint is the single source of truth for the entire pipeline.
Every downstream stage (character gen, scene gen, TTS, video) reads from this.
"""

from datetime import datetime
from typing import Optional

from beanie import Document
from pydantic import BaseModel, Field

from app.models.production import Production


# ── Sub-models (embedded in Story Blueprint) ──────────────────────────


class Character(BaseModel):
    """A single character extracted from the story."""

    name: str = Field(..., description="Character name in Gujarati")
    english_name: str = Field("", description="English translation of name")
    description: str = Field("", description="Physical & personality description")
    personality: str = Field("", description="Core personality traits")
    role: str = Field("", description="Role in the story (protagonist, antagonist, etc.)")
    visual_traits: str = Field("", description="Key visual traits for image generation")
    voice_traits: str = Field("", description="Voice characteristics (pitch, speed, tone)")
    scenes_present: list[int] = Field(default_factory=list, description="Scene numbers this character appears in")

    # Generated assets (populated by pipeline stages)
    character_sheet_url: Optional[str] = None
    voice_id: Optional[str] = None


class DialogueLine(BaseModel):
    """A single line of dialogue within a scene."""

    character: str = Field(..., description="Character name (Gujarati)")
    text: str = Field(..., description="Dialogue text in Gujarati")
    emotion: str = Field("neutral", description="Emotion: happy, sad, angry, etc.")
    audio_url: Optional[str] = None


class Scene(BaseModel):
    """A single scene/frame in the story."""

    scene_number: int
    description: str = Field("", description="What happens in this scene")
    background_description: str = Field("", description="Visual description of the setting")
    characters_present: list[str] = Field(default_factory=list, description="Characters in this scene")
    narration: str = Field("", description="Narrator text for this scene (Gujarati)")
    dialogue: list[DialogueLine] = Field(default_factory=list)
    action: str = Field("", description="Physical actions happening")
    mood: str = Field("", description="Emotional mood of the scene")

    # Generated assets (populated by pipeline stages)
    background_url: Optional[str] = None
    composite_frame_url: Optional[str] = None
    narration_audio_url: Optional[str] = None
    scene_duration_seconds: Optional[float] = None


class StoryBlueprint(BaseModel):
    """
    The complete structured analysis of a story.
    This is the central data structure the entire pipeline operates on.
    """

    title: str = Field("", description="Story title in Gujarati")
    title_english: str = Field("", description="English translation of title")
    summary: str = Field("", description="Brief story summary")
    moral: str = Field("", description="Moral of the story (Gujarati)")
    moral_english: str = Field("", description="English translation of moral")
    setting: str = Field("", description="Overall setting/world description")
    tone: str = Field("neutral", description="Overall story tone")
    target_audience: str = Field("children", description="Target audience")
    estimated_duration_seconds: int = Field(60, description="Estimated video duration")

    characters: list[Character] = Field(default_factory=list)
    scenes: list[Scene] = Field(default_factory=list)
    production: Optional[Production] = None


# ── MongoDB Document Model ────────────────────────────────────────────


class Story(Document):
    """
    Top-level MongoDB document representing a story through the pipeline.
    """

    # Input
    raw_text: str = Field("", description="Original story text (Gujarati)")
    source_type: str = Field("text", description="'text' or 'image'")
    source_image_url: Optional[str] = Field(None, description="URL of uploaded image, if source_type='image'")

    # Extracted text (from OCR if source was an image)
    extracted_text: str = Field("", description="Cleaned text after OCR extraction")

    # The Blueprint (populated by Stage 2: Story Analysis)
    blueprint: Optional[StoryBlueprint] = None

    # Pipeline status tracking
    status: str = Field("pending", description="Overall status: pending, processing, completed, failed")
    current_stage: str = Field("input", description="Current pipeline stage")
    stage_status: dict[str, str] = Field(
        default_factory=lambda: {
            "extract": "pending",
            "understand": "pending",
            "cast": "pending",
            "frames": "pending",
            "voices": "pending",
            "video": "pending",
        }
    )
    error_message: Optional[str] = None

    # Output
    final_video_url: Optional[str] = None

    # Metadata
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

    class Settings:
        name = "stories"
        use_state_management = True

    def mark_stage(self, stage: str, status: str, error: str | None = None):
        """Update a specific pipeline stage status."""
        self.stage_status[stage] = status
        self.current_stage = stage
        self.updated_at = datetime.utcnow()
        if error:
            self.error_message = error
        if status == "failed":
            self.status = "failed"
