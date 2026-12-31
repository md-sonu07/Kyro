from pathlib import Path
from typing import Optional
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ENV_FILE),
        extra="ignore",
    )

    app_name: str = "Kyro Backend"
    version: str = "0.1.0"
    env: str = Field(default="development", validation_alias=AliasChoices("KYRO_ENV", "ENV"))
    debug: bool = Field(default=True, validation_alias=AliasChoices("KYRO_DEBUG", "DEBUG"))
    host: str = Field(default="127.0.0.1", validation_alias=AliasChoices("KYRO_HOST", "HOST"))
    port: int = Field(default=8000, validation_alias=AliasChoices("KYRO_PORT", "PORT"))

    # AI Providers
    openai_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None
    anthropic_api_key: Optional[str] = None
    groq_api_key: Optional[str] = None
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3:8b"

    # Browser Automation
    playwright_headless: bool = False

    # Voice
    voice_engine_enabled: bool = False


settings = Settings()
