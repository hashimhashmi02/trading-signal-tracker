import Decimal from 'decimal.js';
import { Direction, SignalStatus } from '@prisma/client';
import {
  evaluate,
  EvaluableSignal,
} from '../src/signals/evaluator/evaluate';

const D = (v: string | number): Decimal => new Decimal(v);

// Far-future expiry so price-cross tests are never short-circuited by expiry.
const NEVER = new Date('2999-01-01T00:00:00Z');
const NOW = new Date('2026-01-01T00:00:00Z');

function buy(overrides: Partial<EvaluableSignal> = {}): EvaluableSignal {
  return {
    status: SignalStatus.OPEN,
    direction: Direction.BUY,
    entryPrice: D(100),
    stopLoss: D(90),
    targetPrice: D(110),
    expiryTime: NEVER,
    ...overrides,
  };
}

function sell(overrides: Partial<EvaluableSignal> = {}): EvaluableSignal {
  return {
    status: SignalStatus.OPEN,
    direction: Direction.SELL,
    entryPrice: D(100),
    stopLoss: D(110), // SELL: stop above entry
    targetPrice: D(90), // SELL: target below entry
    expiryTime: NEVER,
    ...overrides,
  };
}

describe('evaluate() — state machine (SPEC §3 / §11.4)', () => {
  describe('BUY', () => {
    it('hits target when price >= targetPrice', () => {
      const t = evaluate(buy(), D(110), NOW);
      expect(t).toEqual({
        status: SignalStatus.TARGET_HIT,
        roiBasis: D(110),
      });
    });

    it('hits target when price above target (gap up)', () => {
      const t = evaluate(buy(), D(125), NOW);
      expect(t?.status).toBe(SignalStatus.TARGET_HIT);
      expect(t?.roiBasis).toEqual(D(110)); // frozen at trigger level, not 125
    });

    it('hits stop when price <= stopLoss', () => {
      const t = evaluate(buy(), D(90), NOW);
      expect(t).toEqual({
        status: SignalStatus.STOPLOSS_HIT,
        roiBasis: D(90),
      });
    });

    it('stays OPEN (null) when price is between stop and target', () => {
      expect(evaluate(buy(), D(100), NOW)).toBeNull();
      expect(evaluate(buy(), D(109.99), NOW)).toBeNull();
      expect(evaluate(buy(), D(90.01), NOW)).toBeNull();
    });
  });

  describe('SELL', () => {
    it('hits target when price <= targetPrice', () => {
      const t = evaluate(sell(), D(90), NOW);
      expect(t).toEqual({
        status: SignalStatus.TARGET_HIT,
        roiBasis: D(90),
      });
    });

    it('hits stop when price >= stopLoss', () => {
      const t = evaluate(sell(), D(110), NOW);
      expect(t).toEqual({
        status: SignalStatus.STOPLOSS_HIT,
        roiBasis: D(110),
      });
    });

    it('stays OPEN (null) when price is between target and stop', () => {
      expect(evaluate(sell(), D(100), NOW)).toBeNull();
    });
  });

  describe('gap — both levels crossed in one tick -> stop wins (§3.3)', () => {
    // Degenerate config where a single price triggers BOTH conditions, so we can
    // assert the deterministic ordering (stop checked before target).
    it('BUY: both true -> STOPLOSS_HIT', () => {
      const s = buy({ stopLoss: D(100), targetPrice: D(100) });
      const t = evaluate(s, D(100), NOW);
      expect(t?.status).toBe(SignalStatus.STOPLOSS_HIT);
      expect(t?.roiBasis).toEqual(D(100));
    });

    it('SELL: both true -> STOPLOSS_HIT', () => {
      const s = sell({ stopLoss: D(100), targetPrice: D(100) });
      const t = evaluate(s, D(100), NOW);
      expect(t?.status).toBe(SignalStatus.STOPLOSS_HIT);
      expect(t?.roiBasis).toEqual(D(100));
    });
  });

  describe('expiry (§3.1 / §3.2)', () => {
    const expired = { expiryTime: new Date('2025-12-31T23:59:59Z') };

    it('EXPIRED when now >= expiryTime, ROI basis = current price', () => {
      const t = evaluate(buy(expired), D(105), NOW);
      expect(t).toEqual({ status: SignalStatus.EXPIRED, roiBasis: D(105) });
    });

    it('expiry takes precedence over a price cross', () => {
      // Price would hit target, but the signal is past expiry -> EXPIRED wins.
      const t = evaluate(buy(expired), D(120), NOW);
      expect(t?.status).toBe(SignalStatus.EXPIRED);
      expect(t?.roiBasis).toEqual(D(120)); // mark-to-market at expiry
    });

    it('treats now exactly equal to expiryTime as expired (inclusive)', () => {
      const at = new Date('2026-01-01T00:00:00Z');
      const t = evaluate(buy({ expiryTime: at }), D(105), at);
      expect(t?.status).toBe(SignalStatus.EXPIRED);
    });
  });

  describe('expiry with no price (§3.4)', () => {
    const expired = { expiryTime: new Date('2025-12-31T23:59:59Z') };

    it('EXPIRED with no current and no last-known price -> basis = entryPrice (ROI 0)', () => {
      const t = evaluate(buy(expired), null, NOW, null);
      expect(t).toEqual({
        status: SignalStatus.EXPIRED,
        roiBasis: D(100), // entryPrice
      });
    });

    it('EXPIRED with no current price falls back to last-known price', () => {
      const t = evaluate(buy(expired), null, NOW, D(103));
      expect(t).toEqual({ status: SignalStatus.EXPIRED, roiBasis: D(103) });
    });
  });

  describe('no fresh price, not expired', () => {
    it('returns null (skip tick) when currentPrice is null and still open', () => {
      expect(evaluate(buy(), null, NOW)).toBeNull();
      expect(evaluate(buy(), null, NOW, D(105))).toBeNull(); // last-known not used for crosses
    });
  });

  describe('terminal states are never re-evaluated (§3.1 / §12.4)', () => {
    for (const status of [
      SignalStatus.TARGET_HIT,
      SignalStatus.STOPLOSS_HIT,
      SignalStatus.EXPIRED,
    ]) {
      it(`${status}: returns null even if a price would cross`, () => {
        expect(evaluate(buy({ status }), D(90), NOW)).toBeNull(); // would hit stop
        expect(evaluate(buy({ status }), D(110), NOW)).toBeNull(); // would hit target
      });

      it(`${status}: returns null even if past expiry`, () => {
        const s = buy({ status, expiryTime: new Date('2025-01-01T00:00:00Z') });
        expect(evaluate(s, D(105), NOW)).toBeNull();
      });
    }
  });
});
