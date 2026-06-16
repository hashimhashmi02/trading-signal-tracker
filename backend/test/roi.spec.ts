import Decimal from 'decimal.js';
import { Direction } from '@prisma/client';
import {
  computeRoi,
  roiToDisplay,
  roiToStored,
} from '../src/common/roi.util';

const D = (v: string | number): Decimal => new Decimal(v);

describe('computeRoi() (SPEC §6)', () => {
  it('BUY profit: (price - entry)/entry * 100', () => {
    expect(computeRoi(Direction.BUY, D(100), D(110)).toString()).toBe('10');
  });

  it('BUY loss when price below entry', () => {
    expect(computeRoi(Direction.BUY, D(100), D(90)).toString()).toBe('-10');
  });

  it('SELL profit: (entry - price)/entry * 100', () => {
    expect(computeRoi(Direction.SELL, D(100), D(90)).toString()).toBe('10');
  });

  it('SELL loss when price above entry', () => {
    expect(computeRoi(Direction.SELL, D(100), D(110)).toString()).toBe('-10');
  });

  it('keeps precision without float drift', () => {
    // 0.1 + 0.2 style drift would break a float; decimal.js stays exact.
    const roi = computeRoi(Direction.BUY, D('60000'), D('60020.50'));
    expect(roi.toDecimalPlaces(6).toString()).toBe('0.034167');
  });
});

describe('roi rounding helpers', () => {
  it('roiToStored rounds to 4dp', () => {
    expect(roiToStored(D('3.123456'))).toBe('3.1235');
  });

  it('roiToDisplay is 2dp and signed', () => {
    expect(roiToDisplay(D('3.426'))).toBe('+3.43');
    expect(roiToDisplay(D('-1.104'))).toBe('-1.10');
    expect(roiToDisplay(D('0'))).toBe('+0.00');
  });
});
