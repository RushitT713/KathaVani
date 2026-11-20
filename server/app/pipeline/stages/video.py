"""
Kathavani Pipeline — Stage 6: Video Assembly

Combines scene frames, audio tracks, subtitles, and effects
into a final upload-ready video using MoviePy + FFmpeg.

Always free — runs locally on CPU.
"""

import logging
from pathlib import Path

from app.core.config import settings
from app.models.story import Story
from app.pipeline.base import PipelineStage

logger = logging.getLogger(__name__)


class VideoStage(PipelineStage):
    """Stage 6: Assemble the final video from frames, audio, and subtitles."""

    stage_name = "video"

    async def execute(self, story: Story) -> Story:
        if not story.blueprint or not story.blueprint.scenes:
            raise ValueError("No blueprint or scenes available")

        output_dir = Path(settings.output_dir) / str(story.id)
        output_dir.mkdir(parents=True, exist_ok=True)

        output_path = output_dir / f"{story.blueprint.title_english.replace(' ', '_')}.mp4"

        await self._assemble_video(story, output_path)

        story.final_video_url = str(output_path)
        story.status = "completed"
        logger.info("Video assembled: %s", output_path)
        return story

    async def _assemble_video(self, story: Story, output_path: Path):
        """
        Assemble the final video.

        Structure:
        1. Title card (3 seconds)
        2. Scene sequence (each scene = frame + audio)
        3. Moral card (4 seconds)
        4. Credits (3 seconds)
        """
        from moviepy import (
            ImageClip,
            AudioFileClip,
            ColorClip,
            TextClip,
            CompositeVideoClip,
            CompositeAudioClip,
            concatenate_videoclips,
        )

        fps = 24
        resolution = (1920, 1080)  # 16:9 Full HD
        scene_clips = []

        for scene in story.blueprint.scenes:
            # Resolve scene frame image path
            frame_path = scene.composite_frame_url or scene.background_url
            actual_frame_file = None
            if frame_path:
                p = Path(frame_path)
                if p.exists():
                    actual_frame_file = str(p)
                else:
                    alt = Path(".") / frame_path.lstrip("/\\")
                    if alt.exists():
                        actual_frame_file = str(alt)

            # Collect all audio files for this scene
            audio_clips = []
            total_audio_duration = 0

            # Narration audio
            narration_file = None
            if scene.narration_audio_url:
                np = Path(scene.narration_audio_url)
                if np.exists():
                    narration_file = str(np)
                else:
                    alt_n = Path(".") / scene.narration_audio_url.lstrip("/\\")
                    if alt_n.exists():
                        narration_file = str(alt_n)

            if narration_file:
                narration_audio = AudioFileClip(narration_file)
                audio_clips.append(narration_audio)
                total_audio_duration += narration_audio.duration

            # Dialogue audio (played sequentially after narration)
            for line in scene.dialogue:
                if line.audio_url:
                    lp = Path(line.audio_url)
                    dlg_file = str(lp) if lp.exists() else None
                    if not dlg_file:
                        alt_d = Path(".") / line.audio_url.lstrip("/\\")
                        if alt_d.exists():
                            dlg_file = str(alt_d)
                    if dlg_file:
                        dialogue_audio = AudioFileClip(dlg_file)
                        audio_clips.append(dialogue_audio)
                        total_audio_duration += dialogue_audio.duration

            # Scene duration = audio duration + 1.5s buffer for visual breathing room
            scene_duration = max(total_audio_duration + 1.5, 4.0)

            # Create the visual clip
            if actual_frame_file:
                img_clip = (
                    ImageClip(actual_frame_file)
                    .resized(resolution)
                    .with_duration(scene_duration)
                )
            else:
                # Warm parchment folk background card fallback (#f4ede2 -> 244, 237, 226)
                img_clip = ColorClip(size=resolution, color=(244, 237, 226), duration=scene_duration)

            # Add Gujarati subtitle overlay
            subtitle_texts = []
            if scene.narration:
                subtitle_texts.append(scene.narration)
            for line in scene.dialogue:
                subtitle_texts.append(f"{line.character}: {line.text}")

            if subtitle_texts:
                subtitle_text = "\n".join(subtitle_texts[:2])  # Max 2 lines at a time
                try:
                    subtitle = (
                        TextClip(
                            text=subtitle_text,
                            font_size=36,
                            color="white",
                            bg_color="rgba(0,0,0,0.6)",
                            font="Noto-Serif-Gujarati",
                            text_align="center",
                            size=(resolution[0] * 0.8, None),
                        )
                        .with_duration(scene_duration)
                        .with_position(("center", resolution[1] - 120))
                    )
                    img_clip = CompositeVideoClip([img_clip, subtitle])
                except Exception as e:
                    logger.warning("Subtitle rendering failed for scene %d: %s", scene.scene_number, e)

            # Combine audio clips sequentially
            if audio_clips:
                combined_audio = concatenate_audioclips(audio_clips)
                img_clip = img_clip.with_audio(combined_audio)

            scene_clips.append(img_clip)
            scene.scene_duration_seconds = scene_duration

        if not scene_clips:
            raise ValueError("No scene clips were generated")

        # Concatenate all scenes with crossfade transitions
        final = concatenate_videoclips(scene_clips, method="compose")

        # Export final video non-blockingly so the server event loop remains responsive
        import asyncio

        temp_audio = output_path.parent / f"temp_{story.id}_audio.m4a"
        try:
            await asyncio.to_thread(
                final.write_videofile,
                str(output_path),
                fps=fps,
                codec="libx264",
                audio_codec="aac",
                temp_audiofile=str(temp_audio),
                remove_temp=False,  # Avoid MoviePy immediate unlinking on Windows
                preset="medium",
                bitrate="5000k",
                threads=4,
                logger=None,  # Suppress moviepy's verbose output
            )
        except Exception as e:
            # If output video file was written successfully and is valid, ignore temp file lock warning
            if output_path.exists() and output_path.stat().st_size > 10000:
                logger.warning("MoviePy finished video with temp file notice: %s", e)
            else:
                raise
        finally:
            # Safe cleanup of clips and temp files
            try:
                final.close()
                for clip in scene_clips:
                    clip.close()
                if temp_audio.exists():
                    import time
                    time.sleep(0.5)
                    try:
                        temp_audio.unlink(missing_ok=True)
                    except Exception:
                        pass
            except Exception:
                pass


def concatenate_audioclips(clips):
    """Concatenate audio clips sequentially."""
    from moviepy import concatenate_audioclips as _concat
    return _concat(clips)
