"""Job type → task(payload, ctx). Node job types are registered in server/src/jobs/handlers/index.js."""

from .dev_echo import dev_echo

TASKS = {
    "dev.echo": dev_echo,
}
