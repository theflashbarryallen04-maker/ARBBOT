from __future__ import annotations

import json
from pathlib import Path

from src.storage.encryption import encrypt, decrypt


class KeyStore:
    """Encrypted API key persistence backed by a single file."""

    def __init__(self, file_path: Path, password: str) -> None:
        self._file_path = file_path
        self._password = password

    def _load(self) -> dict:
        """Read and decrypt the key file. Returns empty dict if the file doesn't exist."""
        if not self._file_path.exists():
            return {}
        raw = self._file_path.read_bytes()
        plaintext = decrypt(raw, self._password)
        return json.loads(plaintext)

    def _save(self, data: dict) -> None:
        """Encrypt and write the key data to file."""
        plaintext = json.dumps(data)
        encrypted = encrypt(plaintext, self._password)
        self._file_path.parent.mkdir(parents=True, exist_ok=True)
        self._file_path.write_bytes(encrypted)

    def set_keys(self, exchange: str, api_key: str, secret: str) -> None:
        """Store API credentials for an exchange."""
        data = self._load()
        data[exchange] = {"api_key": api_key, "secret": secret}
        self._save(data)

    def get_keys(self, exchange: str) -> tuple[str, str] | None:
        """Return (api_key, secret) for an exchange, or None if not stored."""
        data = self._load()
        entry = data.get(exchange)
        if entry is None:
            return None
        return entry["api_key"], entry["secret"]

    def has_keys(self, exchange: str) -> bool:
        """Check whether credentials exist for an exchange."""
        data = self._load()
        return exchange in data
