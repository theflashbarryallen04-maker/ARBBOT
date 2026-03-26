import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  let service: CryptoService;

  beforeEach(() => {
    service = new CryptoService();
  });

  describe('deriveKey', () => {
    it('should produce a 32-byte key', () => {
      const key = service.deriveKey('mypassword', 'user-123');
      expect(key).toBeInstanceOf(Buffer);
      expect(key.length).toBe(32);
    });

    it('should produce the same key for the same inputs', () => {
      const key1 = service.deriveKey('password', 'salt');
      const key2 = service.deriveKey('password', 'salt');
      expect(key1.equals(key2)).toBe(true);
    });

    it('should produce different keys for different passwords', () => {
      const key1 = service.deriveKey('password1', 'salt');
      const key2 = service.deriveKey('password2', 'salt');
      expect(key1.equals(key2)).toBe(false);
    });

    it('should produce different keys for different salts', () => {
      const key1 = service.deriveKey('password', 'user-1');
      const key2 = service.deriveKey('password', 'user-2');
      expect(key1.equals(key2)).toBe(false);
    });
  });

  describe('encrypt + decrypt', () => {
    it('should roundtrip a plaintext string', () => {
      const key = service.deriveKey('secret', 'user-id');
      const plaintext = 'my-api-key-12345';

      const { encrypted, iv } = service.encrypt(plaintext, key);
      const decrypted = service.decrypt(encrypted, iv, key);

      expect(decrypted).toBe(plaintext);
    });

    it('should produce different ciphertext each time (random IV)', () => {
      const key = service.deriveKey('secret', 'user-id');
      const plaintext = 'same-plaintext';

      const result1 = service.encrypt(plaintext, key);
      const result2 = service.encrypt(plaintext, key);

      expect(result1.iv.equals(result2.iv)).toBe(false);
      expect(result1.encrypted.equals(result2.encrypted)).toBe(false);
    });

    it('should fail decryption with wrong key', () => {
      const key1 = service.deriveKey('correct-password', 'user-id');
      const key2 = service.deriveKey('wrong-password', 'user-id');
      const plaintext = 'sensitive-data';

      const { encrypted, iv } = service.encrypt(plaintext, key1);

      expect(() => service.decrypt(encrypted, iv, key2)).toThrow();
    });

    it('should fail decryption with tampered ciphertext', () => {
      const key = service.deriveKey('password', 'user-id');
      const { encrypted, iv } = service.encrypt('data', key);

      // Tamper with the ciphertext
      encrypted[0] = encrypted[0] ^ 0xff;

      expect(() => service.decrypt(encrypted, iv, key)).toThrow();
    });

    it('should handle empty string', () => {
      const key = service.deriveKey('password', 'user-id');
      const { encrypted, iv } = service.encrypt('', key);
      const decrypted = service.decrypt(encrypted, iv, key);
      expect(decrypted).toBe('');
    });

    it('should handle unicode strings', () => {
      const key = service.deriveKey('password', 'user-id');
      const plaintext = 'API-ключ-тест-123';
      const { encrypted, iv } = service.encrypt(plaintext, key);
      const decrypted = service.decrypt(encrypted, iv, key);
      expect(decrypted).toBe(plaintext);
    });
  });
});
