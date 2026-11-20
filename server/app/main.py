"""
Kathavani Server — FastAPI Application Entry Point
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.core.database import init_db, close_db
from app.api.routes.stories import router as stories_router
from app.api.routes.production import router as production_router
from app.api.routes.studio import router as studio_router

# ── Logging ───────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.DEBUG if settings.debug else logging.INFO,
    format="%(asctime)s │ %(levelname)-7s │ %(name)s │ %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("kathavani")


# ── App Lifecycle ─────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown events."""
    logger.info("🎬 Kathavani server starting...")
    await init_db()
    logger.info("✓ Connected to MongoDB: %s", settings.mongodb_db_name)
    yield
    await close_db()
    logger.info("👋 Kathavani server shutting down")


# ── FastAPI App ───────────────────────────────────────────────────────

app = FastAPI(
    title="Kathavani API",
    description="કથાવાણી — Gujarati Story to Video Pipeline API",
    version="0.1.0",
    lifespan=lifespan,
)

# CORS — allow React dev server
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Static files for media serving
from pathlib import Path
media_path = Path(settings.media_dir)
media_path.mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=str(media_path)), name="media")

output_path = Path(settings.output_dir)
output_path.mkdir(parents=True, exist_ok=True)
app.mount("/output", StaticFiles(directory=str(output_path)), name="output")

# ── Routes ────────────────────────────────────────────────────────────

app.include_router(stories_router, prefix="/api/v1")
app.include_router(production_router, prefix="/api/v1")
app.include_router(studio_router, prefix="/api/v1")


@app.get("/")
async def root():
    return {
        "name": "Kathavani API",
        "version": "0.1.0",
        "description": "કથાવાણી — Gujarati Story to Video Pipeline",
        "status": "running",
    }


@app.get("/health")
async def health():
    return {"status": "healthy"}
