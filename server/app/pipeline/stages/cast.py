"""
Kathavani Pipeline — Stage 3: Cast (Character Sheet Generation)

Generates consistent character reference images based on the
Story Blueprint's character descriptions.

Primary:  Stability AI API (free tier: 25 credits/day)
Fallback: Hugging Face Inference API (free, slower)
"""

import logging
from pathlib import Path

import httpx

from app.core.config import settings
from app.models.story import Story
from app.pipeline.base import PipelineStage

logger = logging.getLogger(__name__)


class CastStage(PipelineStage):
    """Stage 3: Generate character reference sheets for visual consistency."""

    stage_name = "cast"

    async def execute(self, story: Story) -> Story:
        if not story.blueprint or not story.blueprint.characters:
            raise ValueError("No blueprint or characters available — run Understand stage first")

        media_dir = Path(settings.media_dir) / str(story.id) / "characters"
        media_dir.mkdir(parents=True, exist_ok=True)

        for i, character in enumerate(story.blueprint.characters):
            prompt = self._build_character_prompt(character, story.blueprint)
            image_path = media_dir / f"character_{i}_{character.english_name.replace(' ', '_')}.png"

            success = False
            if settings.stability_api_key and settings.stability_api_key != "your_stability_api_key_here":
                success = await self._generate_stability(prompt, image_path)

            if not success:
                logger.info("Stability AI skipped or failed for '%s', trying HuggingFace", character.english_name)
                success = await self._generate_huggingface(prompt, image_path)

            if not success:
                logger.info("Trying Pollinations.ai fallback for '%s'", character.english_name)
                success = await self._generate_pollinations(prompt, image_path, width=768, height=768)

            if success:
                character.character_sheet_url = str(image_path)
                logger.info("Character sheet generated: %s", character.english_name)
            else:
                logger.error("Failed to generate character sheet for: %s", character.english_name)

        return story

    def _build_character_prompt(self, character, blueprint) -> str:
        """Build an image generation prompt for a character sheet in KTB folk art style."""
        style = (
            "Indian folk art illustration, Krish Trish Baltiboy animation aesthetic, "
            "bold graphic black outlines, flat vibrant earthy gouache colors, terracotta, deep indigo, mustard yellow, "
            "traditional Indian folk painting motifs, clean stylized character design"
        )

        return (
            f"Character reference sheet, {style}, "
            f"{character.description}, "
            f"{character.visual_traits}, "
            f"role: {character.role}, "
            f"set in {blueprint.setting}, "
            f"clean minimal background, "
            f"character concept design layout, "
            f"expressive folk animation art"
        )

    async def _generate_stability(self, prompt: str, output_path: Path) -> bool:
        """Generate an image using Stability AI API."""
        if not settings.stability_api_key:
            return False

        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                response = await client.post(
                    "https://api.stability.ai/v2beta/stable-image/generate/core",
                    headers={
                        "Authorization": f"Bearer {settings.stability_api_key}",
                        "Accept": "image/*",
                    },
                    files={"none": ""},
                    data={
                        "prompt": prompt,
                        "output_format": "png",
                        "aspect_ratio": "1:1",
                    },
                )

                if response.status_code == 200:
                    output_path.write_bytes(response.content)
                    return True
                else:
                    logger.warning("Stability AI returned %d: %s", response.status_code, response.text)
                    return False

        except Exception as e:
            logger.error("Stability AI error: %s", e)
            return False

    async def _generate_huggingface(self, prompt: str, output_path: Path) -> bool:
        """Fallback: Generate using Hugging Face Inference API (free, slower)."""
        try:
            async with httpx.AsyncClient(timeout=180.0) as client:
                response = await client.post(
                    "https://api-inference.huggingface.co/models/stabilityai/stable-diffusion-xl-base-1.0",
                    headers={"Content-Type": "application/json"},
                    json={"inputs": prompt},
                )

                if response.status_code == 200:
                    output_path.write_bytes(response.content)
                    return True
                else:
                    logger.warning("HuggingFace returned %d: %s", response.status_code, response.text[:200])
                    return False

        except Exception as e:
            logger.error("HuggingFace error: %s", e)
            return False

    async def _generate_pollinations(
        self, prompt: str, output_path: Path, width: int = 768, height: int = 768
    ) -> bool:
        """Fallback: Generate using Pollinations.ai (free, no API key required)."""
        import urllib.parse
        import asyncio

        # Small pause to avoid rate limits
        await asyncio.sleep(1.0)

        try:
            encoded_prompt = urllib.parse.quote(prompt)
            url = f"https://image.pollinations.ai/prompt/{encoded_prompt}?width={width}&height={height}&nologo=true"
            async with httpx.AsyncClient(timeout=60.0) as client:
                response = await client.get(url)
                if response.status_code == 200 and len(response.content) > 1000:
                    output_path.write_bytes(response.content)
                    return True
                logger.warning("Pollinations returned status %d, using folk card fallback", response.status_code)
                return self._create_fallback_card(prompt, output_path, width, height)
        except Exception as e:
            logger.warning("Pollinations image generation failed: %s, using folk card fallback", e)
            return self._create_fallback_card(prompt, output_path, width, height)

    def _create_fallback_card(
        self, text: str, output_path: Path, width: int = 768, height: int = 768
    ) -> bool:
        """Generate an elegant folk illustration card when external image APIs are busy."""
        try:
            from PIL import Image, ImageDraw

            img = Image.new("RGB", (width, height), color=(244, 237, 226))
            draw = ImageDraw.Draw(img)
            # Ornate Indian folk borders (madder red & haldi gold)
            draw.rectangle([14, 14, width - 14, height - 14], outline=(169, 52, 43), width=4)
            draw.rectangle([22, 22, width - 22, height - 22], outline=(217, 155, 38), width=2)
            draw.text((width // 2, height // 2 - 20), "કથાવાણી Folk Art", fill=(169, 52, 43), anchor="mm")
            draw.text((width // 2, height // 2 + 20), output_path.stem[:30], fill=(30, 27, 24), anchor="mm")
            img.save(str(output_path), format="PNG")
            return True
        except Exception as e:
            logger.warning("Fallback card error: %s", e)
            return False
