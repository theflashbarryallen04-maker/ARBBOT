import { Test, TestingModule } from '@nestjs/testing';
import { RadarService } from '../../src/radar/radar.service';
import { SupabaseService } from '../../src/config/supabase.service';
import { ExchangesService } from '../../src/exchanges/exchanges.service';
import { RadarFilters } from '../../src/radar/radar.types';

/** Override EXCHANGE_FETCHERS to provide mock data without network calls. */
jest.mock('../../src/radar/exchange-fetchers', () => ({
  EXCHANGE_FETCHERS: {
    binance: async () => [
      { coin: 'BTC', rate: 0.0003, nextFundingTime: 1700000000, intervalHours: 8 },
      { coin: 'ETH', rate: 0.0005, nextFundingTime: 1700000000, intervalHours: 8 },
      { coin: 'SOL', rate: -0.0001, nextFundingTime: 1700000000, intervalHours: 8 },
    ],
    bybit: async () => [
      { coin: 'BTC', rate: 0.0001, nextFundingTime: 1700000000, intervalHours: 8 },
      { coin: 'ETH', rate: 0.0008, nextFundingTime: 1700000000, intervalHours: 8 },
      { coin: 'DOGE', rate: 0.0002, nextFundingTime: 1700000000, intervalHours: 8 },
    ],
    okx: async () => [
      { coin: 'BTC', rate: 0.0002, nextFundingTime: 1700000000, intervalHours: 8 },
      { coin: 'SOL', rate: 0.0004, nextFundingTime: 1700000000, intervalHours: 8 },
    ],
  },
}));

describe('RadarService', () => {
  let service: RadarService;
  let exchangesService: ExchangesService;

  const mockSupabase = {
    isInitialized: jest.fn().mockReturnValue(false),
    getClient: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RadarService,
        ExchangesService,
        { provide: SupabaseService, useValue: mockSupabase },
      ],
    }).compile();

    service = module.get<RadarService>(RadarService);
    exchangesService = module.get<ExchangesService>(ExchangesService);

    exchangesService.registerExchange('binance', {} as never);
    exchangesService.registerExchange('bybit', {} as never);
    exchangesService.registerExchange('okx', {} as never);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return exchange names', () => {
    const names = service.getExchangeNames();
    expect(names).toContain('binance');
    expect(names).toContain('bybit');
    expect(names).toContain('okx');
  });

  it('should scan pairs and return sorted by spread descending', async () => {
    const pairs = await service.scanPairs({});
    expect(pairs.length).toBeGreaterThan(0);

    for (let i = 1; i < pairs.length; i++) {
      expect(pairs[i - 1].spread).toBeGreaterThanOrEqual(pairs[i].spread);
    }
  });

  it('should only include coins on 2+ exchanges', async () => {
    const pairs = await service.scanPairs({});
    const coins = new Set(pairs.map((p) => p.coin));
    // DOGE is only on bybit, should NOT appear
    expect(coins.has('DOGE')).toBe(false);
    // BTC is on all three
    expect(coins.has('BTC')).toBe(true);
  });

  it('should calculate spread correctly', async () => {
    const pairs = await service.scanPairs({});
    const btcBinBybit = pairs.find(
      (p) => p.coin === 'BTC' && p.exchangeA === 'binance' && p.exchangeB === 'bybit',
    );
    expect(btcBinBybit).toBeDefined();
    // |0.0003 - 0.0001| = 0.0002
    expect(btcBinBybit!.spread).toBeCloseTo(0.0002, 6);
  });

  it('should calculate spreadApr correctly', async () => {
    const pairs = await service.scanPairs({});
    const btcPair = pairs.find(
      (p) => p.coin === 'BTC' && p.exchangeA === 'binance' && p.exchangeB === 'bybit',
    );
    expect(btcPair).toBeDefined();
    // spread=0.0002, periodsPerDay=3, APR = 0.0002 * 3 * 365 = 0.219
    expect(btcPair!.spreadApr).toBeCloseTo(0.219, 3);
  });

  it('should filter by minSpread', async () => {
    const filters: RadarFilters = { minSpread: 0.0004 };
    const pairs = await service.scanPairs(filters);
    for (const p of pairs) {
      expect(p.spread).toBeGreaterThanOrEqual(0.0004);
    }
  });

  it('should filter by maxSpread', async () => {
    const filters: RadarFilters = { maxSpread: 0.0001 };
    const pairs = await service.scanPairs(filters);
    for (const p of pairs) {
      expect(p.spread).toBeLessThanOrEqual(0.0001);
    }
  });

  it('should filter by exchanges', async () => {
    const filters: RadarFilters = { exchanges: ['okx'] };
    const pairs = await service.scanPairs(filters);
    for (const p of pairs) {
      expect(
        p.exchangeA.toLowerCase() === 'okx' || p.exchangeB.toLowerCase() === 'okx',
      ).toBe(true);
    }
  });

  it('should sort by apr when requested', async () => {
    const pairs = await service.scanPairs({ sortBy: 'apr' });
    for (let i = 1; i < pairs.length; i++) {
      expect(pairs[i - 1].spreadApr).toBeGreaterThanOrEqual(pairs[i].spreadApr);
    }
  });

  it('should respect limit', async () => {
    const pairs = await service.scanPairs({ limit: 2 });
    expect(pairs.length).toBeLessThanOrEqual(2);
  });

  it('should cache results for 30 seconds', async () => {
    const first = await service.scanPairs({});
    const second = await service.scanPairs({});
    // Same reference from cache
    expect(first).toEqual(second);
  });

  it('should include trend fields defaulting to flat', async () => {
    const pairs = await service.scanPairs({});
    for (const p of pairs) {
      expect(p.trendDay).toBe('flat');
      expect(p.trendWeek).toBe('flat');
    }
  });

  it('should generate all combinations for BTC (3 exchanges = 3 pairs)', async () => {
    const pairs = await service.scanPairs({});
    const btcPairs = pairs.filter((p) => p.coin === 'BTC');
    // C(3,2) = 3 pairs
    expect(btcPairs.length).toBe(3);
  });
});
