import Decimal from 'decimal.js';
import { Direction } from '@prisma/client';

/**
 * ROI % using decimal.js (SPEC §6) — never float/Number().
 *   BUY  ROI % = (price - entryPrice) / entryPrice * 100
 *   SELL ROI % = (entryPrice - price) / entryPrice * 100
 *
 * Returns full precision; callers round (4dp for storage, 2dp for display).
 */
export function computeRoi(
  direction: Direction,
  entryPrice: Decimal,
  price: Decimal,
): Decimal {
  const diff =
    direction === Direction.BUY
      ? price.minus(entryPrice)
      : entryPrice.minus(price);
  return diff.div(entryPrice).times(100);
}

/** Stored precision for realized_roi (Decimal(10,4)). */
export function roiToStored(roi: Decimal): string {
  return roi.toDecimalPlaces(4).toString();
}

/** Display precision: 2dp, signed (e.g. "+3.42", "-1.10"). */
export function roiToDisplay(roi: Decimal): string {
  const rounded = roi.toDecimalPlaces(2);
  const sign = rounded.isNegative() ? '' : '+';
  return `${sign}${rounded.toFixed(2)}`;
}
