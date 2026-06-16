import Decimal from 'decimal.js';
import { Direction, SignalStatus } from '@prisma/client';

/**
 * The state machine (SPEC §3) as a PURE function — no DB, no network, no clock.
 * Everything it needs is passed in, so it is fully unit-testable. The worker is
 * the only caller and owns persistence; this function only computes intent.
 */

/** Minimal signal shape the evaluator needs (a structural subset of a row). */
export interface EvaluableSignal {
  status: SignalStatus;
  direction: Direction;
  entryPrice: Decimal;
  stopLoss: Decimal;
  targetPrice: Decimal;
  expiryTime: Date;
}

/** A terminal transition with the price level used to freeze realized ROI. */
export interface Transition {
  status: SignalStatus; // TARGET_HIT | STOPLOSS_HIT | EXPIRED
  roiBasis: Decimal;
}

/**
 * Decide the next transition for a signal, or `null` to leave it OPEN.
 *
 * @param signal         OPEN signal under evaluation.
 * @param currentPrice   Fresh price this tick, or null if unavailable.
 * @param now            Evaluation time.
 * @param lastKnownPrice Most recent cached price; used ONLY as the EXPIRED ROI
 *                       basis when no fresh price exists (SPEC §3.4). Never used
 *                       for price-cross detection.
 *
 * Order of decisions (SPEC §3.1):
 *   1. Terminal states are never re-evaluated.
 *   2. Expiry is checked FIRST and is independent of price availability.
 *   3. Price crosses (only with a fresh price); on a gap, stop fills first.
 */
export function evaluate(
  signal: EvaluableSignal,
  currentPrice: Decimal | null,
  now: Date,
  lastKnownPrice: Decimal | null = null,
): Transition | null {
  // (1) Terminal states are immutable — never transition again.
  if (signal.status !== SignalStatus.OPEN) {
    return null;
  }

  // (2) Expiry first — must resolve even if no price is available (§3.4).
  if (now.getTime() >= signal.expiryTime.getTime()) {
    const roiBasis = currentPrice ?? lastKnownPrice ?? signal.entryPrice;
    return { status: SignalStatus.EXPIRED, roiBasis };
  }

  // (3) Price-based transitions require a fresh price; otherwise skip this tick.
  if (currentPrice === null) {
    return null;
  }

  let hitStop: boolean;
  let hitTarget: boolean;
  if (signal.direction === Direction.BUY) {
    hitStop = currentPrice.lte(signal.stopLoss);
    hitTarget = currentPrice.gte(signal.targetPrice);
  } else {
    hitStop = currentPrice.gte(signal.stopLoss);
    hitTarget = currentPrice.lte(signal.targetPrice);
  }

  // Gap: both crossed in one tick -> assume the adverse outcome (stop) filled
  // first. Conservative, deterministic (SPEC §3.3).
  if (hitStop) {
    return { status: SignalStatus.STOPLOSS_HIT, roiBasis: signal.stopLoss };
  }
  if (hitTarget) {
    return { status: SignalStatus.TARGET_HIT, roiBasis: signal.targetPrice };
  }

  return null; // still open
}
