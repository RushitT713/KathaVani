"""
Kathavani — Project Data Model

A Project groups multiple story runs together and stores user preferences.
"""

from datetime import datetime
from typing import Optional

from beanie import Document
from pydantic import Field


class Project(Document):
    """
    A user project that can contain multiple story-to-video runs.
    """

    name: str = Field("Untitled Project", description="Project name")
    description: str = Field("", description="Project description")

    # User preferences
    art_style: str = Field("auto", description="Art style preference (auto, folk, miniature, modern)")
    video_format: str = Field("16:9", description="Output format: 16:9, 9:16, 1:1")
    video_quality: str = Field("1080p", description="Output quality: 720p, 1080p, 4k")

    # Associated stories
    story_ids: list[str] = Field(default_factory=list)

    # Metadata
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

    class Settings:
        name = "projects"
