"""EcoTrack configuration loader (zero external dependencies)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv(BASE_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    db_path: Path
    upload_dir: Path
    gemini_api_key: str
    gemini_model: str
    session_ttl_seconds: int = 60 * 60 * 24 * 7  # 7 days
    max_upload_bytes: int = 5 * 1024 * 1024  # 5 MB


def get_settings() -> Settings:
    db_raw = os.environ.get("ECOTRACK_DB_PATH", "data/ecotrack.db")
    upload_raw = os.environ.get("ECOTRACK_UPLOAD_DIR", "data/uploads")
    db_path = Path(db_raw) if Path(db_raw).is_absolute() else BASE_DIR / db_raw
    upload_dir = Path(upload_raw) if Path(upload_raw).is_absolute() else BASE_DIR / upload_raw
    cloud_port = os.environ.get("PORT", "").strip()
    default_host = "0.0.0.0" if cloud_port else "127.0.0.1"
    return Settings(
        host=os.environ.get("ECOTRACK_HOST", default_host),
        port=int(os.environ.get("ECOTRACK_PORT", cloud_port or "8000")),
        db_path=db_path,
        upload_dir=upload_dir,
        gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip(),
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash",
    )
