"""Screenplay and shot planning data stored alongside the legacy blueprint."""

from typing import Literal

from pydantic import BaseModel, Field


class SourceAnalysis(BaseModel):
    events: list[str]
    character_goals: list[str]
    causes_of_ending: list[str]
    ambiguities: list[str]
    preserve: list[str]


class Treatment(BaseModel):
    title: str
    opening: str
    pacing: str
    approach: str


class Treatments(BaseModel):
    options: list[Treatment]


class Speaker(BaseModel):
    id: str
    name: str
    direction: str
    visible: bool = True
    appearance: str = ''
    voice: str = ''


class Line(BaseModel):
    id: str
    speaker_id: str
    text: str
    direction: str


class Beat(BaseModel):
    id: str
    action: str
    lines: list[Line]


class Screenplay(BaseModel):
    title: str
    speakers: list[Speaker]
    beats: list[Beat]
    inventions: list[str]


class ReviewNote(BaseModel):
    priority: Literal['high', 'medium', 'low']
    note: str


class Critique(BaseModel):
    notes: list[ReviewNote]


class Shot(BaseModel):
    id: str
    beat_id: str
    purpose: str
    framing: str
    action: str
    location: str
    character_ids: list[str]
    line_ids: list[str]
    sound: str
    location_description: str = ''
    props: str = ''
    continuity: str = ''
    camera: Literal['hold', 'pan', 'push-in', 'pullback'] = 'push-in'
    pause_before: float = Field(default=0.35, ge=0, le=15)
    pause_after: float = Field(default=0.65, ge=0, le=15)
    hold_seconds: float = Field(default=3, ge=0.5, le=60)
    omit_sound: bool = False


class SoundPlacement(BaseModel):
    id: str
    shot_id: str
    library_id: str
    anchor: Literal['start', 'end', 'offset'] = 'start'
    offset: float = Field(default=0, ge=0, le=600)
    gain_db: float = Field(default=-18, ge=-60, le=6)
    fade_in: float = Field(default=0.2, ge=0, le=10)
    fade_out: float = Field(default=0.4, ge=0, le=10)
    loop: bool = False


class ShotList(BaseModel):
    shots: list[Shot]


class CastDesign(BaseModel):
    speaker_id: str
    appearance: str


class VisualPlan(ShotList):
    cast_designs: list[CastDesign]


class Production(BaseModel):
    artwork_version: Literal[3, 4, 5] = 3
    source: str
    analysis: SourceAnalysis | None = None
    treatments: list[Treatment] = Field(default_factory=list)
    selected: int | None = None
    draft: Screenplay | None = None
    critique: Critique | None = None
    revised: bool = False
    approved_script: Screenplay | None = None
    approval_stale: bool = False
    shots: list[Shot] = Field(default_factory=list)
    shots_stale: bool = False
    failed_pass: str | None = None
    pass_error: str | None = None
    retry_seconds: int | None = None
    revision: int = 0
    title: str = ''
    target_seconds: Literal[60, 90, 180] = 90
    sound_placements: list[SoundPlacement] = Field(default_factory=list)
