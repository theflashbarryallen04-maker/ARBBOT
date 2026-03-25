import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CredentialsService } from './credentials.service';
import { CryptoService } from './crypto.service';

/** Creates a mock SupabaseService with chainable query builder. */
function createMockSupabase() {
  const mockResult = { data: null as unknown, error: null as unknown };

  const chainable = {
    insert: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    single: jest.fn().mockImplementation(() => Promise.resolve(mockResult)),
    then: undefined as unknown,
  };

  // Make the chainable itself thenable for queries without .single()
  Object.defineProperty(chainable, 'then', {
    get: () => (resolve: (v: unknown) => void) => resolve(mockResult),
  });

  const client = {
    from: jest.fn().mockReturnValue(chainable),
  };

  return {
    getClient: jest.fn().mockReturnValue(client),
    isInitialized: jest.fn().mockReturnValue(true),
    client,
    chainable,
    mockResult,
    setResult(data: unknown, error: unknown = null) {
      mockResult.data = data;
      mockResult.error = error;
    },
  };
}

describe('CredentialsService', () => {
  let service: CredentialsService;
  let crypto: CryptoService;
  let mockSupabase: ReturnType<typeof createMockSupabase>;

  beforeEach(() => {
    crypto = new CryptoService();
    mockSupabase = createMockSupabase();
    service = new CredentialsService(
      mockSupabase as never,
      crypto,
    );
  });

  describe('create', () => {
    it('should encrypt and store credentials', async () => {
      const userId = 'user-uuid-123';
      const input = {
        exchange: 'binance',
        api_key: 'my-api-key',
        api_secret: 'my-api-secret',
        password: 'mypassword',
      };

      mockSupabase.setResult({
        id: 1,
        exchange: 'binance',
        label: 'main',
        created_at: '2026-03-25T00:00:00Z',
      });

      const result = await service.create(userId, input);

      expect(result.id).toBe(1);
      expect(result.exchange).toBe('binance');
      expect(result.label).toBe('main');

      // Verify insert was called with encrypted data (not plaintext)
      const insertCall = mockSupabase.chainable.insert.mock.calls[0][0];
      expect(insertCall.user_id).toBe(userId);
      expect(insertCall.exchange).toBe('binance');
      expect(insertCall.api_key_enc).not.toContain('my-api-key');
      expect(insertCall.api_secret_enc).not.toContain('my-api-secret');
    });

    it('should throw on duplicate key', async () => {
      mockSupabase.setResult(null, { message: 'duplicate key', code: '23505' });

      await expect(
        service.create('user-1', {
          exchange: 'binance',
          api_key: 'k',
          api_secret: 's',
          password: 'p',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('findAll', () => {
    it('should return credentials list without secrets', async () => {
      const rows = [
        { id: 1, exchange: 'binance', label: 'main', created_at: '2026-01-01' },
        { id: 2, exchange: 'bybit', label: 'main', created_at: '2026-01-02' },
      ];

      // Override the thenable for list queries
      mockSupabase.mockResult.data = rows;
      mockSupabase.mockResult.error = null;

      const result = await service.findAll('user-1');
      expect(result).toHaveLength(2);
      expect(result[0]).not.toHaveProperty('api_key_enc');
    });
  });

  describe('remove', () => {
    it('should delete credential with ownership check', async () => {
      mockSupabase.setResult({ id: 1 });
      await service.remove('user-1', 1);
      expect(mockSupabase.chainable.eq).toHaveBeenCalledWith('id', 1);
      expect(mockSupabase.chainable.eq).toHaveBeenCalledWith('user_id', 'user-1');
    });

    it('should throw NotFoundException when credential not found', async () => {
      mockSupabase.setResult(null, { message: 'not found' });
      await expect(service.remove('user-1', 999)).rejects.toThrow(NotFoundException);
    });
  });

  describe('decrypt', () => {
    it('should decrypt stored credentials with correct password', async () => {
      const userId = 'user-uuid-456';
      const password = 'correct-password';
      const key = crypto.deriveKey(password, userId);

      const { encrypted: apiKeyEnc, iv: iv1 } = crypto.encrypt('real-api-key', key);
      const { encrypted: apiSecretEnc, iv: iv2 } = crypto.encrypt('real-secret', key);
      const combinedIv = Buffer.concat([iv1, iv2]);

      mockSupabase.setResult({
        exchange: 'binance',
        api_key_enc: '\\x' + apiKeyEnc.toString('hex'),
        api_secret_enc: '\\x' + apiSecretEnc.toString('hex'),
        passphrase_enc: null,
        iv: '\\x' + combinedIv.toString('hex'),
      });

      const result = await service.decrypt(userId, 1, password);
      expect(result.api_key).toBe('real-api-key');
      expect(result.api_secret).toBe('real-secret');
      expect(result.passphrase).toBeNull();
    });

    it('should throw UnauthorizedException with wrong password', async () => {
      const userId = 'user-uuid-789';
      const correctKey = crypto.deriveKey('correct', userId);

      const { encrypted: apiKeyEnc, iv: iv1 } = crypto.encrypt('key', correctKey);
      const { encrypted: apiSecretEnc, iv: iv2 } = crypto.encrypt('secret', correctKey);
      const combinedIv = Buffer.concat([iv1, iv2]);

      mockSupabase.setResult({
        exchange: 'binance',
        api_key_enc: '\\x' + apiKeyEnc.toString('hex'),
        api_secret_enc: '\\x' + apiSecretEnc.toString('hex'),
        passphrase_enc: null,
        iv: '\\x' + combinedIv.toString('hex'),
      });

      await expect(service.decrypt(userId, 1, 'wrong-password')).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });
});
