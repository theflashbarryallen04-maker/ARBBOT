from pathlib import Path

from dotenv import load_dotenv
import os

load_dotenv(Path(__file__).parent.parent.parent / ".env")

TELEGRAM_BOT_TOKEN: str = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_USER_ID: int = int(os.getenv("TELEGRAM_USER_ID", "0"))

DATA_DIR: Path = Path(__file__).parent.parent.parent / "data"
STATE_FILE: Path = DATA_DIR / "state.json"
SCHEDULE_FILE: Path = DATA_DIR / "scheduled_tasks.json"

# Exchange API keys from .env
EXCHANGE_KEYS: dict = {}

for exchange_id, env_prefix in [("binanceusdm", "BINANCE"), ("phemex", "PHEMEX"), ("bybit", "BYBIT")]:
    api_key = os.getenv(f"{env_prefix}_API_KEY", "")
    secret = os.getenv(f"{env_prefix}_SECRET", "")
    if api_key and secret:
        EXCHANGE_KEYS[exchange_id] = {"api_key": api_key, "secret": secret}

DATA_DIR.mkdir(parents=True, exist_ok=True)
