import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, Signal } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { BinanceService } from '../../binance/binance.service';
import { computeRoi, roiToStored } from '../../common/roi.util';
import { evaluate, EvaluableSignal } from './evaluate';

/**
 * Background worker (SPEC §7). Every 5s it batch-fetches prices for distinct
 * open symbols, runs each OPEN signal through the pure evaluator, and persists
 * terminal transitions with a guarded `updateMany WHERE status = OPEN` so the
 * write is idempotent and terminal states stay immutable.
 *
 * The worker is the ONLY writer of `status` / `realizedRoi` / `resolvedAt`.
 */
@Injectable()
export class SignalEvaluatorService {
  private readonly logger = new Logger(SignalEvaluatorService.name);
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly binance: BinanceService,
  ) {}

  @Cron('*/5 * * * * *')
  async tick(): Promise<void> {
    // Skip if a previous tick is still running (cheap overlap guard).
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      const open = await this.prisma.signal.findMany({
        where: { status: 'OPEN' },
      });
      if (open.length === 0) {
        return;
      }

      const symbols = Array.from(new Set(open.map((s) => s.symbol)));
      const prices = await this.binance.getPrices(symbols);
      const now = new Date();

      for (const s of open) {
        const evalSignal = this.toEvaluable(s);
        const currentPrice = prices.get(s.symbol) ?? null;
        const lastKnownPrice = this.binance.getCachedPrice(s.symbol);

        const transition = evaluate(
          evalSignal,
          currentPrice,
          now,
          lastKnownPrice,
        );
        if (!transition) {
          continue;
        }

        const roi = computeRoi(
          s.direction,
          evalSignal.entryPrice,
          transition.roiBasis,
        );

        // Guarded update: only transition if STILL open — idempotent under
        // overlapping ticks, and terminal states can never be rewritten.
        const res = await this.prisma.signal.updateMany({
          where: { id: s.id, status: 'OPEN' },
          data: {
            status: transition.status,
            realizedRoi: new Prisma.Decimal(roiToStored(roi)),
            resolvedAt: now,
          },
        });
        if (res.count > 0) {
          this.logger.log(
            `Signal ${s.id} (${s.symbol} ${s.direction}) -> ${transition.status} @ ${transition.roiBasis.toString()} | ROI ${roiToStored(roi)}%`,
          );
        }
      }
    } catch (err) {
      // Never let the scheduler loop die on a transient error.
      this.logger.error(`tick failed: ${(err as Error).message}`);
    } finally {
      this.isRunning = false;
    }
  }

  /** Normalize a Prisma row into the evaluator's decimal.js-typed shape. */
  private toEvaluable(s: Signal): EvaluableSignal {
    return {
      status: s.status,
      direction: s.direction,
      entryPrice: new Decimal(s.entryPrice.toString()),
      stopLoss: new Decimal(s.stopLoss.toString()),
      targetPrice: new Decimal(s.targetPrice.toString()),
      expiryTime: s.expiryTime,
    };
  }
}
