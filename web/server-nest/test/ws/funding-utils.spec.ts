import { getIntervalHours, detectIntervalHours } from '../../src/ws/funding-utils';

describe('funding-utils', () => {
  describe('getIntervalHours', () => {
    it('should return 8 for known exchanges', () => {
      expect(getIntervalHours('binance')).toBe(8);
      expect(getIntervalHours('bybit')).toBe(8);
      expect(getIntervalHours('phemex')).toBe(8);
    });

    it('should be case-insensitive', () => {
      expect(getIntervalHours('BINANCE')).toBe(8);
      expect(getIntervalHours('Bybit')).toBe(8);
    });

    it('should return 8 as default for unknown exchanges', () => {
      expect(getIntervalHours('unknown_exchange')).toBe(8);
    });
  });

  describe('detectIntervalHours', () => {
    it('should return fallback when fewer than 2 rows', () => {
      expect(detectIntervalHours([], 'binance')).toBe(8);
      expect(detectIntervalHours([{ timestamp: 1000 }], 'binance')).toBe(8);
    });

    it('should detect 8h intervals', () => {
      const base = 1700000000;
      const rows = [
        { timestamp: base },
        { timestamp: base + 8 * 3600 },
        { timestamp: base + 16 * 3600 },
        { timestamp: base + 24 * 3600 },
      ];
      expect(detectIntervalHours(rows, 'binance')).toBe(8);
    });

    it('should detect 4h intervals', () => {
      const base = 1700000000;
      const rows = [
        { timestamp: base },
        { timestamp: base + 4 * 3600 },
        { timestamp: base + 8 * 3600 },
        { timestamp: base + 12 * 3600 },
      ];
      expect(detectIntervalHours(rows)).toBe(4);
    });

    it('should return fallback for out-of-range intervals', () => {
      const rows = [
        { timestamp: 1000 },
        { timestamp: 1000 + 100 }, // too small, filtered out
      ];
      expect(detectIntervalHours(rows, 'binance')).toBe(8);
    });

    it('should handle unsorted rows', () => {
      const base = 1700000000;
      const rows = [
        { timestamp: base + 16 * 3600 },
        { timestamp: base },
        { timestamp: base + 8 * 3600 },
      ];
      expect(detectIntervalHours(rows, 'binance')).toBe(8);
    });
  });
});
