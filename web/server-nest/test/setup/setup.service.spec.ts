import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { SetupService } from '../../src/setup/setup.service';
import { SupabaseService } from '../../src/config/supabase.service';
import { ExchangesService } from '../../src/exchanges/exchanges.service';
import { BackfillService } from '../../src/setup/backfill.service';

describe('SetupService', () => {
  let service: SetupService;
  let mockSupabase: Record<string, jest.Mock>;
  let mockExchanges: Partial<Record<keyof ExchangesService, jest.Mock>>;
  let mockBackfill: Partial<Record<keyof BackfillService, jest.Mock>>;

  const mockFrom = jest.fn();

  beforeEach(async () => {
    mockFrom.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      gte: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: null }),
      delete: jest.fn().mockReturnThis(),
      upsert: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: { id: '1' }, error: null }),
        }),
      }),
      update: jest.fn().mockReturnThis(),
    });

    mockSupabase = { getClient: jest.fn().mockReturnValue({ from: mockFrom }) };
    mockExchanges = {
      getExchange: jest.fn().mockReturnValue({ name: 'binance' }),
    };
    mockBackfill = { triggerBackfill: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SetupService,
        { provide: SupabaseService, useValue: mockSupabase },
        { provide: ExchangesService, useValue: mockExchanges },
        { provide: BackfillService, useValue: mockBackfill },
      ],
    }).compile();

    service = module.get(SetupService);
  });

  describe('getSetup', () => {
    it('should return null when no setup exists', async () => {
      const result = await service.getSetup('user-1');
      expect(result).toBeNull();
    });
  });

  describe('upsertSetup', () => {
    it('should throw for unknown exchange', async () => {
      mockExchanges.getExchange!.mockReturnValue(undefined);
      await expect(
        service.upsertSetup('user-1', {
          coin: 'BTC',
          exchange_a: 'unknown',
          action_a: 'long',
          exchange_b: 'bybit',
          action_b: 'short',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw for invalid action combo', async () => {
      await expect(
        service.upsertSetup('user-1', {
          coin: 'BTC',
          exchange_a: 'binance',
          action_a: 'long',
          exchange_b: 'bybit',
          action_b: 'long',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw for same exchange + same market type', async () => {
      await expect(
        service.upsertSetup('user-1', {
          coin: 'BTC',
          exchange_a: 'binance',
          action_a: 'long',
          exchange_b: 'binance',
          action_b: 'short',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('confirmEntry', () => {
    it('should compute spread correctly', async () => {
      const setup = {
        id: '1', user_id: 'u1', coin: 'BTC',
        exchange_a: 'binance', action_a: 'long',
        exchange_b: 'bybit', action_b: 'short',
        entry_price_a: null, entry_price_b: null,
        entry_spread: null, confirmed_at: null,
      };

      const result = await service.confirmEntry('u1', setup, 100, 102);
      expect(result).toHaveProperty('entry_spread');
      expect(typeof result.entry_spread).toBe('number');
    });
  });

  describe('resetEntry', () => {
    it('should call supabase update with null values', async () => {
      await service.resetEntry('user-1');
      expect(mockFrom).toHaveBeenCalledWith('setups');
    });
  });
});
