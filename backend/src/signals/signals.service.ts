import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Signal } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BinanceService } from '../binance/binance.service';
import { CreateSignalDto } from './dto/create-signal.dto';
import { SignalResponse } from './dto/signal-response.dto';

/**
 * CRUD + serialization for signals. No status mutation here — status is owned
 * exclusively by the background worker (SPEC §7). GET paths are pure reads.
 * Enrichment (live price / unrealized ROI) lands in phase 5.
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
    return this.serialize(signal);
  }

  async findAll(): Promise<SignalResponse[]> {
    const signals = await this.prisma.signal.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return signals.map((s) => this.serialize(s));
  }

  async findOne(id: string): Promise<SignalResponse> {
    const signal = await this.prisma.signal.findUnique({ where: { id } });
    if (!signal) {
      throw new NotFoundException(`Signal ${id} not found`);
    }
    return this.serialize(signal);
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

  /** Map a DB row to the wire shape: Decimal -> string, Date -> ISO-8601. */
  private serialize(s: Signal): SignalResponse {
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
