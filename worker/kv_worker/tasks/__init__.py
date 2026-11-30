"""Job type → task(payload, ctx). Node job types are registered in server/src/jobs/handlers/index.js."""

from .cast import media_contact_sheet, media_cutout, media_plate
from .dev_echo import dev_echo
from .audio import audio_post, audio_split
from .render import media_export, media_render
from .storybook import cutout_diff, storybook_import
from .plan import plan_cutout, storybook_compile
from .voices_v2 import audio_align
from .storyboard import media_clean_frame, media_keyframe, media_storyboard_sheet

TASKS = {
    "dev.echo": dev_echo,
    "media.cutout": media_cutout,
    "media.plate": media_plate,
    "media.contact_sheet": media_contact_sheet,
    "audio.post": audio_post,
    "audio.split": audio_split,
    "media.keyframe": media_keyframe,
    "media.clean_frame": media_clean_frame,
    "media.storyboard_sheet": media_storyboard_sheet,
    "media.render": media_render,
    "media.export": media_export,
    "cutout.diff": cutout_diff,
    "storybook.import": storybook_import,
    "plan.cutout": plan_cutout,
    "storybook.compile": storybook_compile,
    "audio.align": audio_align,
}
