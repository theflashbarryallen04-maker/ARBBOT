import { Test, TestingModule } from '@nestjs/testing';
import { ExchangesService } from '../../src/exchanges/exchanges.service';
import { ExchangeAdapter, MarketType, PriceUpdate, FundingUpdate, FundingPoint } from '../../src/exchanges/exchange.interface';

/** Minimal mock adapter for testing registration. */
function createMockAdapter(name: string): ExchangeAdapter {
  return {
    name,
    supportedTypes: ['spot', 'futures'] as MarketType[],
    checkSymbol: async (_coin: string) => ({ spot: true, futures: true }),
    subscribePrice: (_sym: string, _type: MarketType, _cb: (u: PriceUpdate) => void) => () => {},
    subscribeFunding: (_sym: string, _cb: (u: FundingUpdate) => void) => () => {},
    getFundingHistory: async (_sym: string, _since: number): Promise<FundingPoint[]> => [],
  };
}

describe('ExchangesService', () => {
  let service: ExchangesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ExchangesService],
    }).compile();

    service = module.get<ExchangesService>(ExchangesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register and retrieve an exchange adapter', () => {
    const adapter = createMockAdapter('TestExchange');
    service.registerExchange('testexchange', adapter);

    expect(service.getExchange('testexchange')).toBe(adapter);
  });

  it('should be case-insensitive for getExchange', () => {
    const adapter = createMockAdapter('Binance');
    service.registerExchange('Binance', adapter);

    expect(service.getExchange('binance')).toBe(adapter);
    expect(service.getExchange('BINANCE')).toBe(adapter);
  });

  it('should return undefined for unregistered exchange', () => {
    expect(service.getExchange('nonexistent')).toBeUndefined();
  });

  it('should list all registered exchange names', () => {
    service.registerExchange('binance', createMockAdapter('Binance'));
    service.registerExchange('bybit', createMockAdapter('Bybit'));
    service.registerExchange('okx', createMockAdapter('OKX'));

    const names = service.getAllExchanges();
    expect(names).toContain('binance');
    expect(names).toContain('bybit');
    expect(names).toContain('okx');
    expect(names).toHaveLength(3);
  });

  it('should return all adapters via getAllAdapters', () => {
    const a1 = createMockAdapter('A');
    const a2 = createMockAdapter('B');
    service.registerExchange('a', a1);
    service.registerExchange('b', a2);

    const adapters = service.getAllAdapters();
    expect(adapters).toHaveLength(2);
    expect(adapters).toContain(a1);
    expect(adapters).toContain(a2);
  });

  it('should register all 10 exchange adapters', () => {
    const exchangeNames = [
      'binance', 'bybit', 'phemex', 'okx', 'mexc',
      'gate', 'bingx', 'bitget', 'kucoin', 'aster',
    ];

    for (const name of exchangeNames) {
      service.registerExchange(name, createMockAdapter(name));
    }

    expect(service.getAllExchanges()).toHaveLength(10);

    for (const name of exchangeNames) {
      expect(service.getExchange(name)).toBeDefined();
    }
  });
});
