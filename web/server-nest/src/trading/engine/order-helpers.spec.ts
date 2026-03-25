import Decimal from 'decimal.js';
import { Logger } from '@nestjs/common';
import { isMarginError } from './order-helpers';

describe('isMarginError', () => {
  it('detects margin error by code', () => {
    const err = new Error('bybit {"retCode":110007,"retMsg":"Insufficient margin"}');
    expect(isMarginError(err)).toBe(true);
  });

  it('detects margin error by string', () => {
    const err = new Error('TE_NO_ENOUGH_AVAILABLE_BALANCE');
    expect(isMarginError(err)).toBe(true);
  });

  it('returns false for non-margin errors', () => {
    const err = new Error('Network timeout');
    expect(isMarginError(err)).toBe(false);
  });

  it('detects case-insensitive insufficient balance', () => {
    const err = new Error('insufficient balance for order');
    expect(isMarginError(err)).toBe(true);
  });
});
