"""
Kathavani Pipeline — Stage 5: Voices (TTS Generation)

Generates Gujarati speech for narration and dialogue, with
distinct voice profiles per character.

Primary:  Google Cloud TTS (free tier: 1M WaveNet chars/month)
Fallback: ElevenLabs (paid, better quality + voice cloning)
"""

import logging
from pathlib import Path

from app.core.config import settings
from app.models.story import Story
from app.pipeline.base import PipelineStage

logger = logging.getLogger(__name__)

# Voice mappings for character variety using Google Cloud TTS
# Gujarati voices available in Google Cloud TTS
GOOGLE_GUJARATI_VOICES = [
    {"name": "gu-IN-Wavenet-A", "gender": "FEMALE", "description": "warm female"},
    {"name": "gu-IN-Wavenet-B", "gender": "MALE", "description": "deep male"},
    {"name": "gu-IN-Wavenet-C", "gender": "FEMALE", "description": "bright female"},
    {"name": "gu-IN-Wavenet-D", "gender": "MALE", "description": "young male"},
]

# Default narrator voice
NARRATOR_VOICE = "gu-IN-Wavenet-A"


class VoicesStage(PipelineStage):
    """Stage 5: Generate Gujarati audio for narration and dialogue."""

    stage_name = "voices"

    async def execute(self, story: Story) -> Story:
        if not story.blueprint or not story.blueprint.scenes:
            raise ValueError("No blueprint or scenes available")

        media_dir = Path(settings.media_dir) / str(story.id) / "audio"
        media_dir.mkdir(parents=True, exist_ok=True)

        # Assign voices to characters
        voice_map = self._assign_voices(story.blueprint.characters)

        for scene in story.blueprint.scenes:
            # Generate narration audio
            if scene.narration:
                narration_path = media_dir / f"scene_{scene.scene_number:02d}_narration.mp3"
                success = await self._synthesize(
                    text=scene.narration,
                    voice_name=NARRATOR_VOICE,
                    output_path=narration_path,
                    speaking_rate=0.9,  # Slightly slower for narration
                )
                if success:
                    scene.narration_audio_url = str(narration_path)

            # Generate dialogue audio
            for j, line in enumerate(scene.dialogue):
                dialogue_path = media_dir / f"scene_{scene.scene_number:02d}_dialogue_{j:02d}.mp3"
                voice = voice_map.get(line.character, NARRATOR_VOICE)

                # Adjust speaking rate based on emotion
                rate = self._emotion_to_rate(line.emotion)

                success = await self._synthesize(
                    text=line.text,
                    voice_name=voice,
                    output_path=dialogue_path,
                    speaking_rate=rate,
                )
                if success:
                    line.audio_url = str(dialogue_path)

            logger.info("Audio generated for scene %d", scene.scene_number)

        return story

    def _assign_voices(self, characters) -> dict[str, str]:
        """Assign distinct Google TTS voices to each character."""
        voice_map = {}
        for i, char in enumerate(characters):
            voice = GOOGLE_GUJARATI_VOICES[i % len(GOOGLE_GUJARATI_VOICES)]
            voice_map[char.name] = voice["name"]
            logger.info("Assigned voice '%s' to %s", voice["description"], char.english_name)
        return voice_map

    def _emotion_to_rate(self, emotion: str) -> float:
        """Map emotion to speaking rate adjustment."""
        rates = {
            "happy": 1.1,
            "excited": 1.15,
            "angry": 1.1,
            "sad": 0.85,
            "scared": 1.2,
            "calm": 0.9,
            "proud": 0.95,
            "surprised": 1.1,
            "neutral": 1.0,
        }
        return rates.get(emotion, 1.0)

    async def _synthesize(
        self,
        text: str,
        voice_name: str,
        output_path: Path,
        speaking_rate: float = 1.0,
    ) -> bool:
        """Synthesize speech using Google Cloud TTS, Edge TTS, or ElevenLabs."""
        success = False

        # Try Google Cloud TTS first if credentials file exists
        if Path(settings.google_cloud_credentials_path).exists():
            success = await self._synthesize_google(text, voice_name, output_path, speaking_rate)

        # Fallback to Edge-TTS (free, high quality neural Gujarati voices)
        if not success:
            success = await self._synthesize_edge_tts(text, voice_name, output_path, speaking_rate)

        # Fallback to ElevenLabs if configured
        if not success and settings.elevenlabs_api_key and settings.elevenlabs_api_key != "your_elevenlabs_api_key_here":
            logger.info("Trying ElevenLabs TTS fallback")
            success = await self._synthesize_elevenlabs(text, output_path)

        return success

    async def _synthesize_edge_tts(
        self,
        text: str,
        voice_name: str,
        output_path: Path,
        speaking_rate: float = 1.0,
    ) -> bool:
        """Generate speech using Microsoft Edge Neural TTS (free, no API key required)."""
        try:
            import edge_tts

            # Pick male/female voice based on voice_name
            edge_voice = "gu-IN-DhwaniNeural"
            if "male" in voice_name.lower() or voice_name.endswith(("-B", "-D")):
                edge_voice = "gu-IN-NiranjanNeural"

            rate_pct = int((speaking_rate - 1.0) * 100)
            rate_str = f"{rate_pct:+d}%"

            communicate = edge_tts.Communicate(text=text, voice=edge_voice, rate=rate_str)
            await communicate.save(str(output_path))
            logger.info("Edge-TTS generated audio: %s (%s)", output_path.name, edge_voice)
            return True
        except Exception as e:
            logger.warning("Edge-TTS error: %s", e)
            return False

    async def _synthesize_google(
        self,
        text: str,
        voice_name: str,
        output_path: Path,
        speaking_rate: float,
    ) -> bool:
        """Generate speech using Google Cloud TTS."""
        try:
            from google.cloud import texttospeech

            client = texttospeech.TextToSpeechClient()

            synthesis_input = texttospeech.SynthesisInput(text=text)
            voice = texttospeech.VoiceSelectionParams(
                language_code="gu-IN",
                name=voice_name,
            )
            audio_config = texttospeech.AudioConfig(
                audio_encoding=texttospeech.AudioEncoding.MP3,
                speaking_rate=speaking_rate,
            )

            response = client.synthesize_speech(
                input=synthesis_input,
                voice=voice,
                audio_config=audio_config,
            )

            output_path.write_bytes(response.audio_content)
            return True

        except Exception as e:
            logger.error("Google TTS error: %s", e)
            return False

    async def _synthesize_elevenlabs(self, text: str, output_path: Path) -> bool:
        """Fallback: Generate speech using ElevenLabs API."""
        try:
            import httpx

            async with httpx.AsyncClient(timeout=60.0) as client:
                response = await client.post(
                    "https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM",  # Default voice
                    headers={
                        "xi-api-key": settings.elevenlabs_api_key,
                        "Content-Type": "application/json",
                    },
                    json={
                        "text": text,
                        "model_id": "eleven_multilingual_v2",
                        "voice_settings": {
                            "stability": 0.5,
                            "similarity_boost": 0.75,
                        },
                    },
                )

                if response.status_code == 200:
                    output_path.write_bytes(response.content)
                    return True

                logger.warning("ElevenLabs returned %d", response.status_code)
                return False

        except Exception as e:
            logger.error("ElevenLabs error: %s", e)
            return False
