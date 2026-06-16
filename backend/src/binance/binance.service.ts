import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import axios, { AxiosInstance } from 'axios';
import Decimal from 'decimal.js';

interface ExchangeInfoSymbol {
  symbol: string;
  status: string;
}
interface ExchangeInfoResponse {
  symbols: ExchangeInfoSymbol[];
}
interface TickerPrice {
  symbol: string;
  price: string;
}

interface CachedPrice {
  price: Decimal;
  ts: number;
}

const SYMBOL_REFRESH_MS = 12 * 60 * 60 * 1000; // 12h
const PRICE_CACHE_TTL_MS = 3000; // ~3s short-TTL cache (SPEC §5.3)
const HTTP_TIMEOUT_MS = 5000;

/**
 * All market-data access against data-api.binance.vision (SPEC §5).
 *
 * - validateSymbol: backed by an in-memory Set of TRADING symbols, refreshed on
 *   startup + every ~12h. Falls back to a targeted lookup if the set is empty.
 * - getPrices: ONE batched HTTP call per poll, fronted by a ~3s cache so the
 *   worker (5s) and dashboard enrichment reads reuse the same fetch.
 * - Never throws into callers/scheduler: failures are logged and degrade to
 *   stale/empty data.
 */
@Injectable()
export class BinanceService implements OnModuleInit {
  private readonly logger = new Logger(BinanceService.name);
  private readonly http: AxiosInstance;

  private tradingSymbols = new Set<string>();
  private readonly priceCache = new Map<string, CachedPrice>();

  constructor(private readonly config: ConfigService) {
    const baseURL =
      this.config.get<string>('BINANCE_BASE_URL') ??
      'https://data-api.binance.vision';
    this.http = axios.create({ baseURL, timeout: HTTP_TIMEOUT_MS });
  }

  async onModuleInit(): Promise<void> {
    await this.refreshSymbols();
  }

  /** Refresh the TRADING-symbol set. Logged, never throws. */
  @Interval(SYMBOL_REFRESH_MS)
  async refreshSymbols(): Promise<void> {
    try {
      const { data } = await this.http.get<ExchangeInfoResponse>(
        '/api/v3/exchangeInfo',
      );
      const next = new Set<string>();
      for (const s of data.symbols) {
        if (s.status === 'TRADING') {
          next.add(s.symbol.toUpperCase());
        }
      }
      if (next.size > 0) {
        this.tradingSymbols = next;
        this.logger.log(`Loaded ${next.size} TRADING symbols from Binance`);
      }
    } catch (err) {
      this.logger.warn(
        `Failed to refresh Binance symbols: ${(err as Error).message}`,
      );
    }
  }

  /**
   * True if `symbol` is a currently-TRADING Binance pair. Uses the cached set;
   * if the set never loaded (startup failure), falls back to a single-symbol
   * exchangeInfo lookup so create() isn't permanently blocked.
   */
  async validateSymbol(symbol: string): Promise<boolean> {
    const sym = symbol.toUpperCase();
    if (this.tradingSymbols.size > 0) {
      return this.tradingSymbols.has(sym);
    }
    return this.lookupSymbol(sym);
  }

  private async lookupSymbol(symbol: string): Promise<boolean> {
    try {
      const { data } = await this.http.get<ExchangeInfoResponse>(
        '/api/v3/exchangeInfo',
        { params: { symbol } },
      );
      return data.symbols.some(
        (s) => s.symbol.toUpperCase() === symbol && s.status === 'TRADING',
      );
    } catch (err) {
      this.logger.warn(
        `Symbol lookup failed for ${symbol}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Batch price fetch for distinct symbols. Serves cached prices that are still
   * fresh (< 3s) and fetches the rest in a single HTTP call. On network failure
   * returns whatever is still cached (possibly empty) — never throws.
   */
  async getPrices(symbols: string[]): Promise<Map<string, Decimal>> {
    const now = Date.now();
    const wanted = Array.from(new Set(symbols.map((s) => s.toUpperCase())));

    const stale = wanted.filter((s) => {
      const c = this.priceCache.get(s);
      return !c || now - c.ts > PRICE_CACHE_TTL_MS;
    });

    if (stale.length > 0) {
      await this.fetchInto(stale);
    }

    const result = new Map<string, Decimal>();
    for (const s of wanted) {
      const c = this.priceCache.get(s);
      if (c) {
        result.set(s, c.price);
      }
    }
    return result;
  }

  /** Last cached price for a single symbol (used for §3.4 expiry fallback). */
  getCachedPrice(symbol: string): Decimal | null {
    return this.priceCache.get(symbol.toUpperCase())?.price ?? null;
  }

  /** One batched ticker/price call; refresh the cache. Logged, never throws. */
  private async fetchInto(symbols: string[]): Promise<void> {
    try {
      const { data } = await this.http.get<TickerPrice[]>(
        '/api/v3/ticker/price',
        { params: { symbols: JSON.stringify(symbols) } },
      );
      const ts = Date.now();
      for (const t of data) {
        this.priceCache.set(t.symbol.toUpperCase(), {
          price: new Decimal(t.price),
          ts,
        });
      }
    } catch (err) {
      this.logger.warn(
        `Failed to fetch prices for [${symbols.join(', ')}]: ${
          (err as Error).message
        }`,
      );
    }
  }
}
