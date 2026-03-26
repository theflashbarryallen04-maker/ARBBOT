import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WatchlistService } from './watchlist.service';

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

describe('WatchlistService', () => {
  let service: WatchlistService;
  let mockSupabase: ReturnType<typeof createMockSupabase>;

  beforeEach(() => {
    mockSupabase = createMockSupabase();
    service = new WatchlistService(mockSupabase as never);
  });

  describe('getAll', () => {
    it('should return all watchlist items for a user', async () => {
      const rows = [
        { id: 1, coin: 'BTC', exchange_a: 'binance', exchange_b: 'bybit', created_at: '2026-03-25T00:00:00Z' },
        { id: 2, coin: 'ETH', exchange_a: 'binance', exchange_b: 'phemex', created_at: '2026-03-25T01:00:00Z' },
      ];

      mockSupabase.mockResult.data = rows;
      mockSupabase.mockResult.error = null;

      const result = await service.getAll('user-1');

      expect(result).toHaveLength(2);
      expect(result[0].coin).toBe('BTC');
      expect(result[1].coin).toBe('ETH');
      expect(mockSupabase.client.from).toHaveBeenCalledWith('watchlist');
      expect(mockSupabase.chainable.eq).toHaveBeenCalledWith('user_id', 'user-1');
    });

    it('should return empty array when no items exist', async () => {
      mockSupabase.mockResult.data = [];
      mockSupabase.mockResult.error = null;

      const result = await service.getAll('user-1');
      expect(result).toHaveLength(0);
    });

    it('should throw BadRequestException on Supabase error', async () => {
      mockSupabase.mockResult.data = null;
      mockSupabase.mockResult.error = { message: 'connection failed' };

      await expect(service.getAll('user-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('add', () => {
    it('should insert a watchlist item and return it', async () => {
      const inserted = {
        id: 1,
        coin: 'BTC',
        exchange_a: 'binance',
        exchange_b: 'bybit',
        created_at: '2026-03-25T00:00:00Z',
      };

      mockSupabase.setResult(inserted);

      const result = await service.add('user-1', 'BTC', 'binance', 'bybit');

      expect(result.id).toBe(1);
      expect(result.coin).toBe('BTC');
      expect(mockSupabase.chainable.insert).toHaveBeenCalledWith({
        user_id: 'user-1',
        coin: 'BTC',
        exchange_a: 'binance',
        exchange_b: 'bybit',
      });
    });

    it('should throw BadRequestException on duplicate pair', async () => {
      mockSupabase.setResult(null, { message: 'duplicate key value', code: '23505' });

      await expect(
        service.add('user-1', 'BTC', 'binance', 'bybit'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException on generic Supabase error', async () => {
      mockSupabase.setResult(null, { message: 'something went wrong' });

      await expect(
        service.add('user-1', 'ETH', 'binance', 'phemex'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('remove', () => {
    it('should delete a watchlist item with ownership check', async () => {
      mockSupabase.setResult({ id: 5 });

      await service.remove('user-1', 5);

      expect(mockSupabase.chainable.delete).toHaveBeenCalled();
      expect(mockSupabase.chainable.eq).toHaveBeenCalledWith('id', 5);
      expect(mockSupabase.chainable.eq).toHaveBeenCalledWith('user_id', 'user-1');
    });

    it('should throw NotFoundException when item not found', async () => {
      mockSupabase.setResult(null, { message: 'not found' });

      await expect(service.remove('user-1', 999)).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException when item belongs to another user', async () => {
      mockSupabase.setResult(null, { message: 'not found' });

      await expect(service.remove('user-2', 1)).rejects.toThrow(NotFoundException);
    });
  });
});
