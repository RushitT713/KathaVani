"""
Kathavani Pipeline — Stage 2: Understand

The most critical stage. Sends the extracted Gujarati text to an LLM
and receives a structured Story Blueprint (characters, scenes, moral, etc.)

Primary:  Gemini 2.5 Flash (free tier: 1500 req/day)
Fallback: Gemini 2.5 Pro (paid, better quality)
"""

import json
import logging

from google import genai
from google.genai import types

from app.core.config import settings
from app.models.story import Story, StoryBlueprint
from app.pipeline.base import PipelineStage

logger = logging.getLogger(__name__)

# ── System prompt for story analysis ──────────────────────────────────

SYSTEM_PROMPT = """You are Kathavani's Story Analyst — an expert in Gujarati literature, 
folklore, and storytelling. Your job is to read a Gujarati story and produce a 
detailed, structured Story Blueprint that will be used to generate an animated video.

IMPORTANT RULES:
1. All Gujarati text fields MUST remain in Gujarati (do NOT translate them)
2. English fields are for internal pipeline use only
3. Be thorough with visual descriptions — they drive image generation
4. Each scene should be a clear, distinct visual moment
5. Voice traits should describe HOW the character speaks (pitch, speed, emotion)
6. Estimate realistic scene durations based on dialogue and action
7. The moral should be clearly stated in Gujarati as it appears in the story
8. For longer stories (multiple paragraphs or pages), group and synthesize the narrative into 5 to 10 cohesive, dramatic story beats / scenes. Consolidate related sentences into a single scene with rich narration or dialogue to maintain cinematic pacing and prevent video bloat.

Think like a film director breaking down a script for production."""

ANALYSIS_PROMPT = """Analyze the following Gujarati story and produce a complete Story Blueprint.

STORY TEXT:
---
{story_text}
---

Return a JSON object with this exact structure:
{{
  "title": "story title in Gujarati",
  "title_english": "English translation of title",
  "summary": "2-3 sentence summary in Gujarati",
  "moral": "moral of the story in Gujarati",
  "moral_english": "English translation of the moral",
  "setting": "describe the world/environment in English for image generation",
  "tone": "one of: whimsical, dramatic, gentle, adventurous, humorous, moral",
  "target_audience": "children / family / all ages",
  "estimated_duration_seconds": estimated total video length in seconds,
  "characters": [
    {{
      "name": "character name in Gujarati",
      "english_name": "English name/translation",
      "description": "detailed physical and personality description in English",
      "personality": "core personality traits in English",
      "role": "protagonist / antagonist / supporting / narrator",
      "visual_traits": "specific visual details for image generation: clothing, colors, accessories, body type",
      "voice_traits": "how they speak: pitch (high/medium/low), speed (fast/medium/slow), tone (warm/sharp/playful/etc)",
      "scenes_present": [list of scene numbers where this character appears]
    }}
  ],
  "scenes": [
    {{
      "scene_number": 1,
      "description": "what happens in this scene (English, for pipeline)",
      "background_description": "detailed visual background description for image generation (English)",
      "characters_present": ["character names in Gujarati"],
      "narration": "narrator text for this scene in Gujarati",
      "dialogue": [
        {{
          "character": "character name in Gujarati",
          "text": "dialogue line in Gujarati",
          "emotion": "happy / sad / angry / scared / surprised / neutral / proud / calm"
        }}
      ],
      "action": "physical actions happening in the scene (English)",
      "mood": "emotional mood: tense, joyful, mysterious, peaceful, exciting"
    }}
  ]
}}

Be thorough — this blueprint drives the entire video generation pipeline.
Return ONLY the JSON, no other text."""


class UnderstandStage(PipelineStage):
    """Stage 2: Analyze the story with an LLM and produce a Story Blueprint."""

    stage_name = "understand"

    def __init__(self):
        self._client = None

    @property
    def client(self):
        if self._client is None:
            if not settings.gemini_api_key or settings.gemini_api_key == "your_gemini_api_key_here":
                raise ValueError("GEMINI_API_KEY is not configured in server/.env")
            self._client = genai.Client(api_key=settings.gemini_api_key)
        return self._client

    async def execute(self, story: Story) -> Story:
        text = story.extracted_text or story.raw_text
        if not text.strip():
            raise ValueError("No story text available for analysis")

        blueprint_data = await self._analyze_with_gemini(text)
        story.blueprint = StoryBlueprint(**blueprint_data)

        logger.info(
            "Story analyzed: '%s' — %d characters, %d scenes",
            story.blueprint.title_english,
            len(story.blueprint.characters),
            len(story.blueprint.scenes),
        )
        return story

    async def _analyze_with_gemini(self, story_text: str) -> dict:
        """Send the story to Gemini and get back a structured blueprint."""
        prompt = ANALYSIS_PROMPT.format(story_text=story_text)

        import asyncio

        try:
            # Try Gemini Flash first (free tier) in worker thread
            response = await asyncio.to_thread(
                self.client.models.generate_content,
                model=f"models/{settings.gemini_model}",
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    temperature=0.3,
                    response_mime_type="application/json",
                ),
            )

            result = json.loads(response.text)
            logger.info("Story analysis completed with %s", settings.gemini_model)
            return result

        except Exception as e:
            logger.warning("Gemini Flash failed (%s), trying Pro...", e)

            # Fallback to Pro in worker thread
            response = await asyncio.to_thread(
                self.client.models.generate_content,
                model="models/gemini-2.5-pro",
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    temperature=0.3,
                    response_mime_type="application/json",
                ),
            )

            result = json.loads(response.text)
            logger.info("Story analysis completed with gemini-2.5-pro (fallback)")
            return result
