import base64
import os

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes


def derive_key(password: str, salt: bytes) -> bytes:
    """Derive a Fernet-compatible key from a password and salt using PBKDF2HMAC."""
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=480_000,
    )
    raw_key = kdf.derive(password.encode())
    return base64.urlsafe_b64encode(raw_key)


def encrypt(data: str, password: str) -> bytes:
    """Encrypt a string with a password. Returns salt (16 bytes) + Fernet ciphertext."""
    salt = os.urandom(16)
    key = derive_key(password, salt)
    f = Fernet(key)
    ciphertext = f.encrypt(data.encode())
    return salt + ciphertext


def decrypt(token: bytes, password: str) -> str:
    """Decrypt bytes produced by encrypt(). Extracts salt, derives key, returns plaintext string."""
    salt = token[:16]
    ciphertext = token[16:]
    key = derive_key(password, salt)
    f = Fernet(key)
    return f.decrypt(ciphertext).decode()
