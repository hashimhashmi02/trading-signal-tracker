import { z } from 'zod';

/**
 * Client-side mirror of backend validation (SPEC §4): direction-aware price
 * rules, expiry > entry, entry within [now−24h, now+7d], positive prices.
 * Operates on the raw form strings (price text inputs, datetime-local values).
 */

const ENTRY_PAST_MS = 24 * 60 * 60 * 1000;
const ENTRY_FUTURE_MS = 7 * 24 * 60 * 60 * 1000;

const positiveDecimal = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine(
      (v) => /^\d*\.?\d+$/.test(v) && Number(v) > 0,
      `${label} must be a positive number`,
    );

export const signalFormSchema = z
  .object({
    symbol: z.string().trim().min(1, 'Symbol is required'),
    direction: z.enum(['BUY', 'SELL']),
    entryPrice: positiveDecimal('Entry price'),
    stopLoss: positiveDecimal('Stop loss'),
    targetPrice: positiveDecimal('Target price'),
    entryTime: z.string().min(1, 'Entry time is required'),
    expiryTime: z.string().min(1, 'Expiry time is required'),
  })
  .superRefine((val, ctx) => {
    const entry = Number(val.entryPrice);
    const stop = Number(val.stopLoss);
    const target = Number(val.targetPrice);

    if (Number.isFinite(entry) && Number.isFinite(stop)) {
      if (val.direction === 'BUY' && !(stop < entry)) {
        ctx.addIssue({
          path: ['stopLoss'],
          code: z.ZodIssueCode.custom,
          message: 'Stop loss must be < entry price for BUY',
        });
      }
      if (val.direction === 'SELL' && !(stop > entry)) {
        ctx.addIssue({
          path: ['stopLoss'],
          code: z.ZodIssueCode.custom,
          message: 'Stop loss must be > entry price for SELL',
        });
      }
    }

    if (Number.isFinite(entry) && Number.isFinite(target)) {
      if (val.direction === 'BUY' && !(target > entry)) {
        ctx.addIssue({
          path: ['targetPrice'],
          code: z.ZodIssueCode.custom,
          message: 'Target must be > entry price for BUY',
        });
      }
      if (val.direction === 'SELL' && !(target < entry)) {
        ctx.addIssue({
          path: ['targetPrice'],
          code: z.ZodIssueCode.custom,
          message: 'Target must be < entry price for SELL',
        });
      }
    }

    const e = Date.parse(val.entryTime);
    const x = Date.parse(val.expiryTime);
    if (!Number.isNaN(e) && !Number.isNaN(x) && !(x > e)) {
      ctx.addIssue({
        path: ['expiryTime'],
        code: z.ZodIssueCode.custom,
        message: 'Expiry must be after entry',
      });
    }
    if (!Number.isNaN(e)) {
      const now = Date.now();
      if (e < now - ENTRY_PAST_MS || e > now + ENTRY_FUTURE_MS) {
        ctx.addIssue({
          path: ['entryTime'],
          code: z.ZodIssueCode.custom,
          message: 'Entry must be within the last 24h and at most 7d ahead',
        });
      }
    }
  });

export type SignalFormValues = z.infer<typeof signalFormSchema>;
