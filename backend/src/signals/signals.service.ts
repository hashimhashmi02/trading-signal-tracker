import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Signal, SignalStatus } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { BinanceService } from '../binance/binance.service';
import { computeRoi, roiToStored } from '../common/roi.util';
import { CreateSignalDto } from './dto/create-signal.dto';
import {
  SignalResponse,
  SignalStatusResponse,
} from './dto/signal-response.dto';

/**
 * CRUD + read enrichment for signals. No status mutation here — status is owned
 * exclusively by the background worker (SPEC §7). All reads are pure: they
 * attach live `currentPrice` / `unrealizedRoi` / `timeRemainingMs` but never
 * persist anything.
 */
@Injectable()
export class SignalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly binance: BinanceService,
  ) {}

  async create(dto: CreateSignalDto): Promise<SignalResponse> {
    // Symbol validated against Binance on create (SPEC §4.3): unknown/inactive
    // pairs are rejected 400 and never persisted — no un-trackable signals.
    const tradable = await this.binance.validateSymbol(dto.symbol);
    if (!tradable) {
      throw new BadRequestException([
        `symbol ${dto.symbol} is not a tradable Binance symbol`,
      ]);
    }

    const signal = await this.prisma.signal.create({
      data: {
        symbol: dto.symbol,
        direction: dto.direction,
        entryPrice: new Prisma.Decimal(dto.entryPrice),
        stopLoss: new Prisma.Decimal(dto.stopLoss),
        targetPrice: new Prisma.Decimal(dto.targetPrice),
        entryTime: new Date(dto.entryTime),
        expiryTime: new Date(dto.expiryTime),
        // status defaults to OPEN in the schema.
      },
    });

    const price = (await this.binance.getPrices([signal.symbol])).get(
      signal.symbol,
    );
    return this.enrich(signal, price ?? null, Date.now());
  }

  async findAll(): Promise<SignalResponse[]> {
    const signals = await this.prisma.signal.findMany({
      orderBy: { createdAt: 'desc' },
    });
    const symbols = Array.from(new Set(signals.map((s) => s.symbol)));
    const prices =
      symbols.length > 0
        ? await this.binance.getPrices(symbols)
        : new Map<string, Decimal>();
    const now = Date.now();
    return signals.map((s) => this.enrich(s, prices.get(s.symbol) ?? null, now));
  }

  async findOne(id: string): Promise<SignalResponse> {
    const signal = await this.getOrThrow(id);
    const price = (await this.binance.getPrices([signal.symbol])).get(
      signal.symbol,
    );
    return this.enrich(signal, price ?? null, Date.now());
  }

  /** Live status block (SPEC §8). Read-only — never triggers evaluation. */
  async getStatus(id: string): Promise<SignalStatusResponse> {
    const signal = await this.getOrThrow(id);
    const price =
      (await this.binance.getPrices([signal.symbol])).get(signal.symbol) ??
      null;
    const enriched = this.enrich(signal, price, Date.now());
    return {
      id: enriched.id,
      status: enriched.status,
      currentPrice: enriched.currentPrice,
      unrealizedRoi: enriched.unrealizedRoi,
      realizedRoi: enriched.realizedRoi,
      timeRemainingMs: enriched.timeRemainingMs,
    };
  }

  async remove(id: string): Promise<void> {
    try {
      await this.prisma.signal.delete({ where: { id } });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2025'
      ) {
        throw new NotFoundException(`Signal ${id} not found`);
      }
      throw err;
    }
  }

  private async getOrThrow(id: string): Promise<Signal> {
    const signal = await this.prisma.signal.findUnique({ where: { id } });
    if (!signal) {
      throw new NotFoundException(`Signal ${id} not found`);
    }
    return signal;
  }

  /**
   * Attach live enrichment to a DB row. `currentPrice` is the cached/last price
   * (null if Binance is unavailable). `unrealizedRoi` is computed only while
   * OPEN; `timeRemainingMs` is 0 for terminal signals (SPEC §8).
   */
  private enrich(
    s: Signal,
    currentPrice: Decimal | null,
    nowMs: number,
  ): SignalResponse {
    const base = this.serialize(s);
    const isOpen = s.status === SignalStatus.OPEN;

    let unrealizedRoi: string | null = null;
    if (isOpen && currentPrice !== null) {
      const roi = computeRoi(
        s.direction,
        new Decimal(s.entryPrice.toString()),
        currentPrice,
      );
      unrealizedRoi = roiToStored(roi);
    }

    const timeRemainingMs = isOpen
      ? Math.max(0, s.expiryTime.getTime() - nowMs)
      : 0;

    return {
      ...base,
      currentPrice: currentPrice !== null ? currentPrice.toString() : null,
      unrealizedRoi,
      timeRemainingMs,
    };
  }

  /** Map a DB row to base wire fields: Decimal -> string, Date -> ISO-8601. */
  private serialize(
    s: Signal,
  ): Omit<
    SignalResponse,
    'currentPrice' | 'unrealizedRoi' | 'timeRemainingMs'
  > {
    return {
      id: s.id,
      symbol: s.symbol,
      direction: s.direction,
      entryPrice: s.entryPrice.toString(),
      stopLoss: s.stopLoss.toString(),
      targetPrice: s.targetPrice.toString(),
      entryTime: s.entryTime.toISOString(),
      expiryTime: s.expiryTime.toISOString(),
      status: s.status,
      realizedRoi: s.realizedRoi !== null ? s.realizedRoi.toString() : null,
      resolvedAt: s.resolvedAt !== null ? s.resolvedAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
    };
  }
}
