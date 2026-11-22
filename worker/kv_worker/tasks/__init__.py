"""Job type → task(payload, ctx). Node job types are registered in server/src/jobs/handlers/index.js."""

from .cast import media_cutout, media_plate
from .dev_echo import dev_echo

TASKS = {
    "dev.echo": dev_echo,
    "media.cutout": media_cutout,
    "media.plate": media_plate,
}
