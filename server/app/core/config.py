"""
Kathavani Server — Core Configuration

Loads environment variables and provides typed settings
for the entire application via Pydantic Settings.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application-wide settings, loaded from .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- App ---
    app_name: str = "Kathavani"
    app_env: str = "development"
    debug: bool = True
    host: str = "0.0.0.0"
    port: int = 8000

    # --- MongoDB ---
    mongodb_uri: str = "mongodb://localhost:27017"
    mongodb_db_name: str = "kathavani"

    # --- Redis ---
    redis_url: str = "redis://localhost:6379/0"

    # --- Google Gemini (Story Analysis — LLM) ---
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    screenplay_model: str = "gemini-3.5-flash-lite"
    screenplay_fallback_model: str = "gemini-3.1-flash-lite"
    tts_model: str = 'gemini-3.8-flash-tts'
    cloudflare_account_id: str = ''
    cloudflare_api_token: str = ''
    cloudflare_image_model: str = '@cf/black-forest-labs/flux-2-klein-4b'
    ffmpeg_path: str = 'ffmpeg'
    ffprobe_path: str = 'ffprobe'

    # --- Google Cloud (Vision OCR + TTS) ---
    google_cloud_credentials_path: str = ""

    # --- Stability AI (Image Generation) ---
    stability_api_key: str = ""

    # --- ElevenLabs (TTS fallback) ---
    elevenlabs_api_key: str = ""

    # --- CORS ---
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"

    # --- File Storage ---
    media_dir: str = "./media"
    output_dir: str = "./output"

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",")]


# Singleton settings instance
settings = Settings()
