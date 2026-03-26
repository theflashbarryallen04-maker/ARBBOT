import Decimal from 'decimal.js';
import { RiskManager } from './risk-manager';

function mockExchange(id: string, balance = '100', healthy = true) {
  return {
    id,
    fetchTicker: healthy
      ? jest.fn().mockResolvedValue({ last: '50000' })
      : jest.fn().mockRejectedValue(new Error('timeout')),
    fetchBalance: jest.fn().mockResolvedValue({
      USDT: { free: balance },
    }),
    setLeverage: jest.fn(),
    setMarginMode: jest.fn(),
    setPositionMode: jest.fn(),
    createOrder: jest.fn(),
    fetchOrder: jest.fn(),
    cancelOrder: jest.fn(),
    amountToPrecision: jest.fn(),
    priceToPrecision: jest.fn(),
  };
}

describe('RiskManager', () => {
  it('preTradeCheck passes when both exchanges healthy with margin', async () => {
    const long = mockExchange('binance');
    const short = mockExchange('bybit');
    const rm = new RiskManager(long, short, 'BTC/USDT:USDT');
    const [ok, reason] = await rm.preTradeCheck();
    expect(ok).toBe(true);
    expect(reason).toBeNull();
  });

  it('preTradeCheck fails when exchange unhealthy', async () => {
    const long = mockExchange('binance', '100', false);
    const short = mockExchange('bybit');
    const rm = new RiskManager(long, short, 'BTC/USDT:USDT');
    const [ok, reason] = await rm.preTradeCheck();
    expect(ok).toBe(false);
    expect(reason).toContain('health check failed');
  });

  it('preTradeCheck fails on insufficient margin', async () => {
    const long = mockExchange('binance', '5');
    const short = mockExchange('bybit');
    const rm = new RiskManager(long, short, 'BTC/USDT:USDT');
    const [ok, reason] = await rm.preTradeCheck();
    expect(ok).toBe(false);
    expect(reason).toContain('Insufficient margin');
  });

  it('recordFill resets zero counter on fill', async () => {
    const rm = new RiskManager(
      mockExchange('binance'), mockExchange('bybit'), 'BTC/USDT:USDT',
    );
    await rm.recordFill(new Decimal('0'), 'open');
    await rm.recordFill(new Decimal('0'), 'open');
    const [ok] = await rm.recordFill(new Decimal('1'), 'open');
    expect(ok).toBe(true);
    // After reset, another zero should not trigger breaker
    const [ok2] = await rm.recordFill(new Decimal('0'), 'open');
    expect(ok2).toBe(true);
  });

  it('circuit breaker triggers after consecutive zero fills', async () => {
    const rm = new RiskManager(
      mockExchange('binance'), mockExchange('bybit'), 'BTC/USDT:USDT',
    );
    for (let i = 0; i < 4; i++) {
      const [ok] = await rm.recordFill(new Decimal('0'), 'open');
      expect(ok).toBe(true);
    }
    // 5th zero fill should trigger
    const [ok, reason] = await rm.recordFill(new Decimal('0'), 'open');
    expect(ok).toBe(false);
    expect(reason).toContain('consecutive zero fills');
  });

  it('reset clears all counters', async () => {
    const rm = new RiskManager(
      mockExchange('binance'), mockExchange('bybit'), 'BTC/USDT:USDT',
    );
    for (let i = 0; i < 4; i++) {
      await rm.recordFill(new Decimal('0'), 'open');
    }
    rm.reset();
    const [ok] = await rm.recordFill(new Decimal('0'), 'open');
    expect(ok).toBe(true);
  });
});
