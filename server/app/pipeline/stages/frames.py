"""
Kathavani Pipeline — Stage 4: Frames (Scene Generation)

Generates scene/frame images by composing characters with
appropriate backgrounds based on the Story Blueprint.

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


class FramesStage(PipelineStage):
    """Stage 4: Generate scene frames with characters and backgrounds."""

    stage_name = "frames"

    async def execute(self, story: Story) -> Story:
        if not story.blueprint or not story.blueprint.scenes:
            raise ValueError("No blueprint or scenes available — run Understand stage first")

        media_dir = Path(settings.media_dir) / str(story.id) / "scenes"
        media_dir.mkdir(parents=True, exist_ok=True)

        for scene in story.blueprint.scenes:
            # Step 1: Generate background
            bg_prompt = self._build_background_prompt(scene, story.blueprint)
            bg_path = media_dir / f"scene_{scene.scene_number:02d}_bg.png"

            success = await self._generate_image(bg_prompt, bg_path)
            if success:
                scene.background_url = str(bg_path)

            # Step 2: Generate full scene composite (characters in scene)
            scene_prompt = self._build_scene_prompt(scene, story.blueprint)
            scene_path = media_dir / f"scene_{scene.scene_number:02d}_composite.png"

            success = await self._generate_image(scene_prompt, scene_path)
            if success:
                scene.composite_frame_url = str(scene_path)
                logger.info("Scene %d frame generated", scene.scene_number)
            else:
                logger.error("Failed to generate frame for scene %d", scene.scene_number)

        return story

    def _build_background_prompt(self, scene, blueprint) -> str:
        """Build prompt for scene background generation in KTB folk art style."""
        style = (
            "Indian folk art illustration, Krish Trish Baltiboy animation aesthetic, "
            "bold graphic black outlines, flat vibrant earthy gouache colors, terracotta, deep indigo, mustard yellow, "
            "ornate folk patterns and textures, clean background scenery"
        )

        return (
            f"{style}, "
            f"{scene.background_description}, "
            f"mood: {scene.mood}, "
            f"setting: {blueprint.setting}, "
            f"scenery illustration with no characters, "
            f"cinematic 16:9 folk art composition"
        )

    def _build_scene_prompt(self, scene, blueprint) -> str:
        """Build prompt for full scene with characters in KTB folk art style."""
        style = (
            "Indian folk art illustration, Krish Trish Baltiboy animation aesthetic, "
            "bold graphic black outlines, flat vibrant earthy gouache colors, terracotta, mustard yellow, deep indigo, "
            "traditional Indian storybook illustration"
        )

        # Gather character descriptions for characters in this scene
        char_descriptions = []
        for char_name in scene.characters_present:
            for char in blueprint.characters:
                if char.name == char_name:
                    char_descriptions.append(f"{char.english_name}: {char.visual_traits}")
                    break

        chars_text = ", ".join(char_descriptions) if char_descriptions else "village characters"

        return (
            f"{style}, "
            f"scene action: {scene.description}, "
            f"characters: {chars_text}, "
            f"environment: {scene.background_description}, "
            f"action: {scene.action}, "
            f"mood: {scene.mood}, "
            f"cinematic 16:9 storybook frame"
        )

    async def _generate_image(self, prompt: str, output_path: Path) -> bool:
        """Generate image using Stability AI, with HuggingFace and Pollinations fallbacks."""
        if settings.stability_api_key and settings.stability_api_key != "your_stability_api_key_here":
            success = await self._generate_stability(prompt, output_path)
            if success:
                return True

        success = await self._generate_huggingface(prompt, output_path)
        if success:
            return True

        logger.info("Using Pollinations fallback for frame image...")
        return await self._generate_pollinations(prompt, output_path, width=1024, height=576)

    async def _generate_stability(self, prompt: str, output_path: Path) -> bool:
        """Generate via Stability AI API."""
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
                        "aspect_ratio": "16:9",
                    },
                )

                if response.status_code == 200:
                    output_path.write_bytes(response.content)
                    return True

                logger.warning("Stability AI returned %d", response.status_code)
                return False

        except Exception as e:
            logger.error("Stability AI error: %s", e)
            return False

    async def _generate_huggingface(self, prompt: str, output_path: Path) -> bool:
        """Fallback: HuggingFace Inference API."""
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

                logger.warning("HuggingFace returned %d", response.status_code)
                return False

        except Exception as e:
            logger.error("HuggingFace error: %s", e)
            return False

    async def _generate_pollinations(
        self, prompt: str, output_path: Path, width: int = 1024, height: int = 576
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
        self, text: str, output_path: Path, width: int = 1024, height: int = 576
    ) -> bool:
        """Generate an elegant 16:9 folk illustration frame when external image APIs are busy."""
        try:
            from PIL import Image, ImageDraw

            img = Image.new("RGB", (width, height), color=(244, 237, 226))
            draw = ImageDraw.Draw(img)
            # Ornate Indian folk borders
            draw.rectangle([16, 16, width - 16, height - 16], outline=(169, 52, 43), width=5)
            draw.rectangle([26, 26, width - 26, height - 26], outline=(217, 155, 38), width=2)
            draw.text((width // 2, height // 2 - 25), "કથાવાણી Folk Scene", fill=(169, 52, 43), anchor="mm")
            draw.text((width // 2, height // 2 + 25), output_path.stem[:40], fill=(30, 27, 24), anchor="mm")
            img.save(str(output_path), format="PNG")
            return True
        except Exception as e:
            logger.warning("Fallback frame error: %s", e)
            return False
