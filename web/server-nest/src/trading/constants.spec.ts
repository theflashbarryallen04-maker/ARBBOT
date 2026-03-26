import Decimal from 'decimal.js';
import {
  AGGRESSIVE_OFFSET,
  RETRY_OFFSET,
  ORDER_TIMEOUT,
  OPEN_ZERO_FILL_CIRCUIT_BREAKER,
  CLOSE_ZERO_FILL_CIRCUIT_BREAKER,
  MAX_BOTS_PER_USER,
} from './constants';

describe('Trading constants', () => {
  it('AGGRESSIVE_OFFSET is Decimal 0.02', () => {
    expect(AGGRESSIVE_OFFSET).toBeInstanceOf(Decimal);
    expect(AGGRESSIVE_OFFSET.eq(new Decimal('0.02'))).toBe(true);
  });

  it('RETRY_OFFSET is Decimal 0.03', () => {
    expect(RETRY_OFFSET).toBeInstanceOf(Decimal);
    expect(RETRY_OFFSET.eq(new Decimal('0.03'))).toBe(true);
  });

  it('ORDER_TIMEOUT is 5 seconds', () => {
    expect(ORDER_TIMEOUT).toBe(5);
  });

  it('circuit breaker values', () => {
    expect(OPEN_ZERO_FILL_CIRCUIT_BREAKER).toBe(5);
    expect(CLOSE_ZERO_FILL_CIRCUIT_BREAKER).toBe(10);
  });

  it('MAX_BOTS_PER_USER is 3', () => {
    expect(MAX_BOTS_PER_USER).toBe(3);
  });

  it('financial constants use Decimal not float', () => {
    // Verify no floating point imprecision
    const price = new Decimal('50000');
    const offset = price.mul(AGGRESSIVE_OFFSET);
    expect(offset.toString()).toBe('1000');

    const retryOffset = price.mul(RETRY_OFFSET);
    expect(retryOffset.toString()).toBe('1500');
  });
});
