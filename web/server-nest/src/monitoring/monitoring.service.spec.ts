import { MonitoringService } from './monitoring.service';
import Decimal from 'decimal.js';

/** Creates a mock SupabaseService with chainable query builder. */
function createMockSupabase() {
  const mockResult = { data: null as unknown, error: null as unknown };

  const chainable = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockImplementation(() => Promise.resolve(mockResult)),
    then: undefined as unknown,
  };

  Object.defineProperty(chainable, 'then', {
    get: () => (resolve: (v: unknown) => void) => resolve(mockResult),
  });

  return {
    getClient: jest.fn().mockReturnValue({ from: jest.fn().mockReturnValue(chainable) }),
    chainable,
    mockResult,
    setResult(data: unknown, error: unknown = null) {
      mockResult.data = data;
      mockResult.error = error;
    },
  };
}

function createMockCredentials() {
  return {
    findAll: jest.fn().mockResolvedValue([]),
    decrypt: jest.fn().mockResolvedValue({
      api_key: 'test-key',
      api_secret: 'test-secret',
      passphrase: null,
    }),
  };
}

describe('MonitoringService', () => {
  let service: MonitoringService;
  let mockSupabase: ReturnType<typeof createMockSupabase>;
  let mockCreds: ReturnType<typeof createMockCredentials>;

  beforeEach(() => {
    mockSupabase = createMockSupabase();
    mockCreds = createMockCredentials();
    service = new MonitoringService(mockCreds as never, mockSupabase as never);
  });

  describe('getBalances', () => {
    it('should return empty array when no credentials', async () => {
      const result = await service.getBalances('user1', 'pass');
      expect(result).toEqual([]);
    });

    it('should return exchange balance with assets on error gracefully', async () => {
      mockCreds.findAll.mockResolvedValue([
        { id: 1, exchange: 'binance', label: 'main', created_at: '' },
      ]);
      mockCreds.decrypt.mockRejectedValue(new Error('Wrong password'));

      const result = await service.getBalances('user1', 'wrong');
      expect(result).toHaveLength(1);
      expect(result[0].exchange).toBe('binance');
      expect(result[0].assets).toEqual([]);
    });
  });

  describe('getOrderHistory', () => {
    it('should return empty array on supabase error', async () => {
      mockSupabase.setResult(null, { message: 'table not found' });
      const result = await service.getOrderHistory('user1', 'bot1');
      expect(result).toEqual([]);
    });

    it('should map order rows correctly', async () => {
      mockSupabase.setResult([{
        created_at: '2026-01-01T00:00:00Z',
        exchange: 'binance',
        symbol: 'BTC/USDT',
        side: 'buy',
        order_type: 'limit',
        price: '50000',
        amount: '0.1',
        filled: '0.1',
        status: 'closed',
        fees: '5',
      }]);
      const result = await service.getOrderHistory('user1', 'bot1');
      expect(result).toHaveLength(1);
      expect(result[0].symbol).toBe('BTC/USDT');
      expect(result[0].price).toBe('50000');
    });
  });

  describe('getPnl', () => {
    it('should compute net from realized + funding - fees', async () => {
      // Order history mock
      mockSupabase.setResult([{
        created_at: '2026-01-01T00:00:00Z',
        exchange: 'binance',
        symbol: 'BTC/USDT',
        side: 'buy',
        order_type: 'limit',
        price: '100',
        amount: '1',
        filled: '1',
        status: 'closed',
        fees: '2',
      }]);

      const result = await service.getPnl('user1', 'bot1');
      expect(new Decimal(result.realized).toString()).toBe('100');
      expect(new Decimal(result.fees).toString()).toBe('2');
      expect(new Decimal(result.net).toNumber()).toBe(98);
    });
  });
});
