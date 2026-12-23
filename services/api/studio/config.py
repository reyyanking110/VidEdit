from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Works in the monorepo, an installed wheel and the shallow /app Docker layout.
# Production containers set STUDIO_DATA_DIR explicitly; native source checkouts
# retain their repository-root .env/.data convention.
ROOT = next(
    (
        parent
        for parent in Path(__file__).resolve().parents
        if (parent / "services/api/pyproject.toml").is_file()
    ),
    Path.cwd(),
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore", env_prefix="STUDIO_")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://studio:studio@127.0.0.1:54329/studio"
    redis_url: str = "redis://127.0.0.1:56379/0"
    signing_secret: str = "development-only-do-not-deploy-this-signing-secret"
    allowed_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    secure_cookies: bool = False
    allow_registration: bool = True
    session_hours: int = Field(default=168, ge=1, le=720)
    storage_backend: Literal["local", "s3"] = "local"
    data_dir: Path = ROOT / ".data"
    s3_endpoint: str = ""
    s3_public_endpoint: str = ""
    s3_region: str = "us-east-1"
    s3_bucket: str = "ai-video-studio"
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_proxy_uploads: bool = False
    upload_part_bytes: int = Field(default=8 * 1024 * 1024, ge=5 * 1024 * 1024, le=64 * 1024 * 1024)
    max_file_bytes: int = 10 * 1024**3
    max_project_bytes: int = 100 * 1024**3
    max_assets: int = 50
    max_duration_seconds: int = 7200
    retention_days: int = Field(default=7, ge=1, le=90)
    download_ttl_seconds: int = Field(default=900, ge=30, le=3600)
    ffmpeg_path: str = ""
    ffmpeg_threads: int = Field(default=2, ge=1, le=8)
    sample_interval_seconds: float = Field(default=1.0, ge=0.25, le=10)
    max_analysis_samples: int = Field(default=300, ge=8, le=2000)
    face_model: bool = True
    qwen_model_path: str = ""
    qwen_revision: str = "cc594898137f460bfe9f0759e9844b3ce807cfb5"
    qwen_device: str = "cuda"
    whisper_model_path: str = ""
    whisper_revision: str = "d90ca5fe260221311c53c58e660288d3deb8d356"
    whisper_device: str = "cpu"
    job_lease_seconds: int = Field(default=120, ge=5, le=600)
    worker_queue: Literal["cpu", "gpu", "maintenance"] = "cpu"
    max_job_retries: int = 3
    task_time_limit: int = 21600

    @model_validator(mode="after")
    def production_guard(self):
        if self.environment == "production":
            if len(self.signing_secret) < 48 or self.signing_secret.lower().startswith(
                ("development-", "replace", "change")
            ):
                raise ValueError(
                    "Set STUDIO_SIGNING_SECRET to a generated secret of at least 48 characters."
                )
            if self.storage_backend != "s3" or not self.s3_access_key or not self.s3_secret_key:
                raise ValueError("Production requires a configured private S3-compatible bucket.")
            if not self.database_url.startswith("postgresql"):
                raise ValueError("Production requires PostgreSQL.")
            if not self.allowed_origins or any(
                not x.startswith("https://") for x in self.allowed_origins
            ):
                raise ValueError("Production requires explicit HTTPS frontend origins.")
            from urllib.parse import urlparse

            parsed_database = urlparse(self.database_url)
            if (
                not parsed_database.password
                or parsed_database.password.lower().startswith(("replace", "change"))
                or parsed_database.password in ("studio", "password")
            ):
                raise ValueError(
                    "Set a dedicated, non-placeholder PostgreSQL password for production."
                )
            endpoint = self.s3_public_endpoint or self.s3_endpoint
            if endpoint and not endpoint.startswith("https://"):
                raise ValueError(
                    "Production browser-facing storage requires an explicit HTTPS S3 public endpoint."
                )
            if "allow_registration" not in self.model_fields_set:
                self.allow_registration = False
            self.secure_cookies = True
        self.data_dir = self.data_dir.resolve()
        if self.environment != "production" and self.signing_secret.startswith("development-"):
            import os
            import secrets

            self.data_dir.mkdir(parents=True, exist_ok=True)
            secret_file = self.data_dir / ".development-signing-secret"
            import tempfile

            descriptor, temporary = tempfile.mkstemp(dir=self.data_dir, prefix=".secret-")
            try:
                with os.fdopen(descriptor, "w") as target:
                    target.write(secrets.token_urlsafe(64))
                try:
                    os.link(temporary, secret_file)
                except FileExistsError:
                    pass
            finally:
                os.unlink(temporary)
            self.signing_secret = secret_file.read_text().strip()
        return self


@lru_cache
def settings() -> Settings:
    return Settings()
