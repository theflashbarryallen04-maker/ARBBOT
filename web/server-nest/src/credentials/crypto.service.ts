import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'crypto';

const PBKDF2_ITERATIONS = 100_000;
const KEY_LENGTH = 32;
const DIGEST = 'sha256';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

interface EncryptResult {
  encrypted: Buffer;
  iv: Buffer;
}

/** Provides PBKDF2 key derivation and AES-256-GCM encryption/decryption. */
@Injectable()
export class CryptoService {
  /** Derives a 256-bit encryption key from password + salt using PBKDF2. */
  deriveKey(password: string, salt: string): Buffer {
    return pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, DIGEST);
  }

  /** Encrypts plaintext with AES-256-GCM using the provided key. */
  encrypt(plaintext: string, key: Buffer): EncryptResult {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });

    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ]);

    return { encrypted, iv };
  }

  /** Decrypts AES-256-GCM ciphertext (with appended auth tag) using the provided key. */
  decrypt(encrypted: Buffer, iv: Buffer, key: Buffer): string {
    const authTag = encrypted.subarray(encrypted.length - AUTH_TAG_LENGTH);
    const ciphertext = encrypted.subarray(0, encrypted.length - AUTH_TAG_LENGTH);

    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(authTag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  }
}
