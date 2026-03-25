import { Test, TestingModule } from '@nestjs/testing';
import { ExchangesModule } from '../../src/exchanges/exchanges.module';
import { ExchangesService } from '../../src/exchanges/exchanges.service';

/**
 * Integration test for ExchangesModule.
 * Verifies that all 10 adapters self-register via OnModuleInit.
 *
 * Note: This test creates real WebSocket connections to exchanges.
 * In CI, consider mocking the WebSocket layer or using --forceExit.
 */
describe('ExchangesModule (integration)', () => {
  let service: ExchangesService;
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ExchangesModule],
    }).compile();

    // Initialize module to trigger OnModuleInit on all adapters
    await module.init();
    service = module.get<ExchangesService>(ExchangesService);
  }, 30000);

  afterAll(async () => {
    await module?.close();
  }, 10000);

  it('should register all 10 exchanges', () => {
    const exchanges = service.getAllExchanges();
    expect(exchanges.length).toBe(10);
  });

  it('should have binance adapter registered', () => {
    const adapter = service.getExchange('binance');
    expect(adapter).toBeDefined();
    expect(adapter!.name).toBe('Binance');
  });

  it('should have bybit adapter registered', () => {
    const adapter = service.getExchange('bybit');
    expect(adapter).toBeDefined();
    expect(adapter!.name).toBe('Bybit');
  });

  it('should have all expected exchange names', () => {
    const expected = ['binance', 'bybit', 'phemex', 'okx', 'mexc', 'gate', 'bingx', 'bitget', 'kucoin', 'aster'];
    const registered = service.getAllExchanges();
    for (const name of expected) {
      expect(registered).toContain(name);
    }
  });

  it('getAllAdapters should return adapter instances with correct interface', () => {
    const adapters = service.getAllAdapters();
    for (const adapter of adapters) {
      expect(adapter.name).toBeDefined();
      expect(adapter.supportedTypes).toBeDefined();
      expect(typeof adapter.checkSymbol).toBe('function');
      expect(typeof adapter.subscribePrice).toBe('function');
      expect(typeof adapter.subscribeFunding).toBe('function');
      expect(typeof adapter.getFundingHistory).toBe('function');
    }
  });
});
