import os
from pathlib import Path

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

BASE_DIR = Path(__file__).resolve().parent
if load_dotenv is not None:
    load_dotenv(BASE_DIR / ".env")


class Config:
    """Environment-driven application configuration with safe defaults."""

    FLASK_ENV: str = os.getenv("FLASK_ENV", "production")
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "5000"))

    DATABASE_PATH: str = os.getenv(
        "DATABASE_PATH", str(BASE_DIR / "instance" / "health_checker.db")
    )
    REPORTS_DIR: str = os.getenv("REPORTS_DIR", str(BASE_DIR / "reports"))

    DEFAULT_TIMEOUT_SECONDS: int = max(
        1, min(60, int(os.getenv("REQUEST_TIMEOUT_SECONDS", "10")))
    )
    DEFAULT_INTERVAL_SECONDS: int = max(
        10, min(86400, int(os.getenv("DEFAULT_INTERVAL_SECONDS", "300")))
    )

    CORS_ORIGINS: list[str] = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
        ).split(",")
        if origin.strip()
    ]

    ALLOW_PRIVATE_NETWORKS: bool = (
        os.getenv("ALLOW_PRIVATE_NETWORKS", "false").lower() == "true"
    )
    LOG_LEVEL: str = os.getenv("LOG_LEVEL", "INFO").upper()
