"""Start with `python -m app.worker` from server."""

import asyncio
from uuid import uuid4

from app.core.database import close_db, init_db
from app.services.jobs import claim, execute


async def main():
    await init_db()
    owner = uuid4().hex
    try:
        while True:
            job = await claim(owner)
            if job:
                await execute(job, owner)
            else:
                await asyncio.sleep(2)
    finally:
        await close_db()


if __name__ == '__main__':
    asyncio.run(main())
