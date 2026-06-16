import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import Decimal from 'decimal.js';
import { Direction } from '@prisma/client';

/**
 * Direction-aware + time-window validation constraints (SPEC §4).
 *
 * Each rule is a field-level custom decorator so failures surface as
 * field-scoped messages in the default Nest ValidationPipe error array
 * (`{ statusCode: 400, message: [...], error: 'Bad Request' }`). Cross-field
 * rules read sibling values off `args.object`.
 *
 * Money comparisons use decimal.js — never float/Number().
 */

// Entry-time acceptance window (SPEC §4.2): [now − 24h, now + 7d].
const ENTRY_PAST_TOLERANCE_MS = 24 * 60 * 60 * 1000; // 24h
const ENTRY_FUTURE_TOLERANCE_MS = 7 * 24 * 60 * 60 * 1000; // 7d

/** True only for a finite, parseable decimal value. */
function isValidDecimal(value: unknown): boolean {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return false;
  }
  try {
    return new Decimal(value).isFinite();
  } catch {
    return false;
  }
}

/** Field must be a finite decimal string strictly greater than zero. */
export function IsPositiveDecimal(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isPositiveDecimal',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          return isValidDecimal(value) && new Decimal(value as string).gt(0);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a positive decimal (> 0)`;
        },
      },
    });
  };
}

/**
 * stopLoss vs entryPrice, direction-aware:
 *   BUY  -> stopLoss < entryPrice
 *   SELL -> stopLoss > entryPrice
 * Defers (passes) when either value isn't a valid decimal — the positivity
 * rule already reports those, so we avoid duplicate/confusing messages.
 */
export function IsValidStopLoss(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isValidStopLoss',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const obj = args.object as Record<string, unknown>;
          if (!isValidDecimal(value) || !isValidDecimal(obj.entryPrice)) {
            return true;
          }
          const stop = new Decimal(value as string);
          const entry = new Decimal(obj.entryPrice as string);
          if (obj.direction === Direction.BUY) return stop.lt(entry);
          if (obj.direction === Direction.SELL) return stop.gt(entry);
          return true; // bad direction handled by @IsEnum
        },
        defaultMessage(args: ValidationArguments): string {
          const dir = (args.object as Record<string, unknown>).direction;
          return dir === Direction.SELL
            ? 'stopLoss must be > entryPrice for SELL'
            : 'stopLoss must be < entryPrice for BUY';
        },
      },
    });
  };
}

/**
 * targetPrice vs entryPrice, direction-aware:
 *   BUY  -> targetPrice > entryPrice
 *   SELL -> targetPrice < entryPrice
 */
export function IsValidTargetPrice(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isValidTargetPrice',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const obj = args.object as Record<string, unknown>;
          if (!isValidDecimal(value) || !isValidDecimal(obj.entryPrice)) {
            return true;
          }
          const target = new Decimal(value as string);
          const entry = new Decimal(obj.entryPrice as string);
          if (obj.direction === Direction.BUY) return target.gt(entry);
          if (obj.direction === Direction.SELL) return target.lt(entry);
          return true;
        },
        defaultMessage(args: ValidationArguments): string {
          const dir = (args.object as Record<string, unknown>).direction;
          return dir === Direction.SELL
            ? 'targetPrice must be < entryPrice for SELL'
            : 'targetPrice must be > entryPrice for BUY';
        },
      },
    });
  };
}

/** expiryTime must be strictly after entryTime. */
export function IsAfterEntryTime(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAfterEntryTime',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const obj = args.object as Record<string, unknown>;
          const entry = Date.parse(obj.entryTime as string);
          const expiry = Date.parse(value as string);
          if (Number.isNaN(entry) || Number.isNaN(expiry)) {
            return true; // defer to @IsISO8601
          }
          return expiry > entry;
        },
        defaultMessage(): string {
          return 'expiryTime must be strictly after entryTime';
        },
      },
    });
  };
}

/** entryTime must fall within [now − 24h, now + 7d] (SPEC §4.2). */
export function IsWithinEntryWindow(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isWithinEntryWindow',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate(value: unknown): boolean {
          const t = Date.parse(value as string);
          if (Number.isNaN(t)) {
            return true; // defer to @IsISO8601
          }
          const now = Date.now();
          return (
            t >= now - ENTRY_PAST_TOLERANCE_MS &&
            t <= now + ENTRY_FUTURE_TOLERANCE_MS
          );
        },
        defaultMessage(): string {
          return 'entryTime must be within the last 24h and at most 7d in the future';
        },
      },
    });
  };
}
