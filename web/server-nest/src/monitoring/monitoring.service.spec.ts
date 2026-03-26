import { MonitoringService } from './monitoring.service';
import Decimal from 'decimal.js';

/**
 * Creates a mock SupabaseService with chainable query builder.
 * Supports per-table result overrides via setTableResult(table, data, error).
 */
function createMockSupabase() {
  const defaultResult = { data: null as unknown, error: null as unknown };
  const tableResults = new Map<string, { data: unknown; error: unknown }>();

  function buildChainable(result: { data: unknown; error: unknown }) {
    const chainable: Record<string, unknown> = {
      select: jest.fn().mockImplementation(() => chainable),
      eq: jest.fn().mockImplementation(() => chainable),
      order: jest.fn().mockImplementation(() => chainable),
      limit: jest.fn().mockImplementation(() => Promise.resolve(result)),
    };
    Object.defineProperty(chainable, 'then', {
      get: () => (resolve: (v: unknown) => void) => resolve(result),
    });
    return chainable;
  }

  const fromFn = jest.fn().mockImplementation((table: string) => {
    const tableResult = tableResults.get(table);
    return buildChainable(tableResult ?? defaultResult);
  });

  return {
    getClient: jest.fn().mockReturnValue({ from: fromFn }),
    fromFn,
    setResult(data: unknown, error: unknown = null) {
      defaultResult.data = data;
      defaultResult.error = error;
    },
    setTableResult(table: string, data: unknown, error: unknown = null) {
      tableResults.set(table, { data, error });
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

    it('should extract order data from details JSONB', async () => {
      mockSupabase.setResult([{
        id: 1,
        bot_id: 'bot1',
        timestamp: '2026-01-01T00:00:00Z',
        level: 'info',
        message: 'order placed',
        details: {
          exchange: 'binance',
          symbol: 'BTC/USDT',
          side: 'buy',
          order_type: 'limit',
          price: '50000',
          amount: '0.1',
          filled: '0.1',
          status: 'closed',
          fees: '5',
        },
      }]);
      const result = await service.getOrderHistory('user1', 'bot1');
      expect(result).toHaveLength(1);
      expect(result[0].symbol).toBe('BTC/USDT');
      expect(result[0].price).toBe('50000');
      expect(result[0].type).toBe('limit');
    });

    it('should skip rows without order data in details', async () => {
      mockSupabase.setResult([{
        id: 2,
        bot_id: 'bot1',
        timestamp: '2026-01-01T00:00:00Z',
        level: 'info',
        message: 'bot started',
        details: { event: 'start' },
      }]);
      const result = await service.getOrderHistory('user1', 'bot1');
      expect(result).toHaveLength(0);
    });
  });

  describe('getPnl', () => {
    it('should compute net = (sell - buy) + funding - fees', async () => {
      // Spy on getOrderHistory to return controlled order data
      // without relying on the shared Supabase mock for both queries.
      jest.spyOn(service, 'getOrderHistory').mockResolvedValue([
        {
          timestamp: '2026-01-01T00:00:00Z',
          exchange: 'binance',
          symbol: 'BTC/USDT',
          side: 'buy',
          type: 'limit',
          price: '100',
          amount: '1',
          filled: '1',
          status: 'closed',
          fees: '1',
        },
        {
          timestamp: '2026-01-02T00:00:00Z',
          exchange: 'binance',
          symbol: 'BTC/USDT',
          side: 'sell',
          type: 'limit',
          price: '200',
          amount: '1',
          filled: '1',
          status: 'closed',
          fees: '1',
        },
      ]);

      // Supabase call for funding rows returns empty
      mockSupabase.setResult([]);

      const result = await service.getPnl('user1', 'bot1');
      // realized = sell_volume(200) - buy_volume(100) = 100
      expect(new Decimal(result.realized).toString()).toBe('100');
      // fees = 1 + 1 = 2
      expect(new Decimal(result.fees).toString()).toBe('2');
      // net = 100 + 0(funding) - 2(fees) + 0(unrealized) = 98
      expect(new Decimal(result.net).toNumber()).toBe(98);
    });
  });
});
