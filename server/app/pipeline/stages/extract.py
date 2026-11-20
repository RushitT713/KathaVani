"""
Kathavani Pipeline — Stage 1: Extract

Extracts Gujarati text from scanned images/photos using OCR,
or passes through direct text input.

Primary:  Tesseract OCR (free, local)
Fallback: Google Cloud Vision API (1000 free/month)
"""

import logging
from pathlib import Path

from app.models.story import Story
from app.pipeline.base import PipelineStage

logger = logging.getLogger(__name__)


class ExtractStage(PipelineStage):
    """Stage 1: Extract clean Gujarati text from image or pass-through text."""

    stage_name = "extract"

    async def execute(self, story: Story) -> Story:
        if story.source_type == "text":
            # Direct text input — no OCR needed
            story.extracted_text = story.raw_text.strip()
            logger.info("Text input passed through directly (%d chars)", len(story.extracted_text))
            return story

        if story.source_type == "image" and story.source_image_url:
            paths = [p.strip() for p in story.source_image_url.split("||")] if "||" in story.source_image_url else [story.source_image_url]
            extracted_pages = []
            for path in paths:
                text = await self._ocr_gemini(path)
                if not text or len(text.strip()) < 10:
                    logger.info("Gemini Vision produced insufficient output for %s, trying Tesseract", path)
                    text = await self._ocr_tesseract(path)
                if not text or len(text.strip()) < 10:
                    logger.info("Tesseract produced insufficient output for %s, trying Google Vision", path)
                    text = await self._ocr_google_vision(path)
                if text and text.strip():
                    extracted_pages.append(text.strip())

            story.extracted_text = "\n\n".join(extracted_pages)
            logger.info("OCR extracted %d characters across %d page(s)", len(story.extracted_text), len(paths))
            return story

        raise ValueError(f"Invalid source_type '{story.source_type}' or missing image URL")

    async def _ocr_gemini(self, image_path: str) -> str:
        """Extract Gujarati text using Gemini Vision (multimodal)."""
        try:
            from app.core.config import settings
            from google import genai
            from PIL import Image

            if not settings.gemini_api_key or settings.gemini_api_key == "your_gemini_api_key_here":
                return ""

            import asyncio
            client = genai.Client(api_key=settings.gemini_api_key)
            img = Image.open(image_path)
            response = await asyncio.to_thread(
                client.models.generate_content,
                model=f"models/{settings.gemini_model}",
                contents=[
                    img,
                    "Transcribe the Gujarati story text from this image exactly as written. Return only the Gujarati text without any conversational preamble or notes.",
                ],
            )
            text = response.text.strip() if response.text else ""
            if text:
                logger.info("Gemini Vision OCR succeeded (%d chars)", len(text))
            return text
        except Exception as e:
            logger.warning("Gemini Vision OCR failed: %s", e)
            return ""

    async def _ocr_tesseract(self, image_path: str) -> str:
        """Extract text using Tesseract with Gujarati language pack."""
        try:
            import pytesseract
            from PIL import Image

            img = Image.open(image_path)

            # Use Gujarati + English for mixed content
            text = pytesseract.image_to_string(img, lang="guj+eng")
            logger.info("Tesseract OCR completed")
            return text

        except Exception as e:
            logger.warning("Tesseract OCR failed: %s", e)
            return ""

    async def _ocr_google_vision(self, image_path: str) -> str:
        """Fallback: Extract text using Google Cloud Vision API."""
        try:
            from google.cloud import vision

            client = vision.ImageAnnotatorClient()

            with open(image_path, "rb") as f:
                content = f.read()

            image = vision.Image(content=content)
            response = client.text_detection(
                image=image,
                image_context=vision.ImageContext(
                    language_hints=["gu"]  # Gujarati
                ),
            )

            texts = response.text_annotations
            if texts:
                logger.info("Google Vision OCR completed")
                return texts[0].description

            logger.warning("Google Vision returned no text")
            return ""

        except Exception as e:
            logger.error("Google Vision OCR failed: %s", e)
            return ""
