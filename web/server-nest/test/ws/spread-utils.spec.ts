import { computeSpread, computeExitSpread, subKey, marketTypeFromAction } from '../../src/ws/spread-utils';

describe('spread-utils', () => {
  describe('subKey', () => {
    it('should build exchange:symbol:type key', () => {
      expect(subKey('binance', 'BTC', 'futures')).toBe('binance:BTC:futures');
      expect(subKey('bybit', 'ETH', 'spot')).toBe('bybit:ETH:spot');
    });
  });

  describe('marketTypeFromAction', () => {
    it('should return spot for spot actions', () => {
      expect(marketTypeFromAction('spot-buy')).toBe('spot');
      expect(marketTypeFromAction('spot-sell')).toBe('spot');
    });

    it('should return futures for long/short actions', () => {
      expect(marketTypeFromAction('long')).toBe('futures');
      expect(marketTypeFromAction('short')).toBe('futures');
    });
  });

  describe('computeSpread', () => {
    it('should compute entry spread when A is long', () => {
      // A=long(buy), B=short(sell): entry = (shortBid - longAsk) / avg * 100
      // shortBid=bidB=101, longAsk=askA=100, avg=100.5
      const spread = computeSpread('long', 'short', 100, 100, 101, 102);
      // (101 - 100) / ((101 + 100) / 2) * 100 = 1/100.5*100 ≈ 0.995
      expect(spread).toBeCloseTo(0.995, 2);
    });

    it('should compute entry spread when A is short', () => {
      // A=short, B=long: aIsLong=false, longAsk=askB, shortBid=bidA
      const spread = computeSpread('short', 'long', 101, 102, 100, 100);
      // shortBid=bidA=101, longAsk=askB=100, avg=100.5
      expect(spread).toBeCloseTo(0.995, 2);
    });

    it('should return 0 when avg is 0', () => {
      expect(computeSpread('long', 'short', 0, 0, 0, 0)).toBe(0);
    });
  });

  describe('computeExitSpread', () => {
    it('should compute exit spread when A is long', () => {
      // exit: (longBid - shortAsk) / avg * 100
      // longBid=bidA=100, shortAsk=askB=101, avg=100.5
      const spread = computeExitSpread('long', 'short', 100, 101, 102, 101);
      // (100 - 101) / 100.5 * 100 ≈ -0.995
      expect(spread).toBeCloseTo(-0.995, 2);
    });

    it('should return 0 when avg is 0', () => {
      expect(computeExitSpread('long', 'short', 0, 0, 0, 0)).toBe(0);
    });
  });
});
