"""
Kathavani Server — Database Connection

Async MongoDB connection using Motor + Beanie ODM.
"""

from motor.motor_asyncio import AsyncIOMotorClient
from beanie import init_beanie

from app.core.config import settings
from app.models.story import Story
from app.models.project import Project

client = None
db = None


async def init_db():
    """Initialize the MongoDB connection and register document models."""
    global client, db
    client = AsyncIOMotorClient(settings.mongodb_uri, tz_aware=True)
    db = client[settings.mongodb_db_name]
    await init_beanie(
        database=client[settings.mongodb_db_name],
        document_models=[Story, Project],
    )
    await db.jobs.create_index('dedupe', unique=True, sparse=True)
    await db.jobs.create_index([('status', 1), ('available_at', 1)])
    await db.assets.create_index([('story_id', 1), ('kind', 1), ('target', 1), ('created_at', -1)])
    await db.assets.create_index('id', unique=True)


async def close_db():
    """Gracefully close the MongoDB connection."""
    if client:
        client.close()
