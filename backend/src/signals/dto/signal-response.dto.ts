import { Direction, SignalStatus } from '@prisma/client';

/**
 * Enriched wire shape for a signal (SPEC §8). Decimals are strings, times ISO.
 * `status`/`realizedRoi` are authoritative (DB, worker-owned). The enrichment
 * fields are computed live on read and never mutate status.
 */
export interface SignalResponse {
  id: string;
  symbol: string;
  direction: Direction;
  entryPrice: string;
  stopLoss: string;
  targetPrice: string;
  entryTime: string;
  expiryTime: string;
  createdAt: string;
  status: SignalStatus;
  realizedRoi: string | null; // set once terminal
  resolvedAt: string | null;
  currentPrice: string | null; // live from cache, null if unavailable
  unrealizedRoi: string | null; // computed live while OPEN, null once terminal
  timeRemainingMs: number; // max(0, expiryTime - now); 0 if terminal
}

/** Live status block for GET /signals/:id/status (SPEC §8). Read-only. */
export interface SignalStatusResponse {
  id: string;
  status: SignalStatus;
  currentPrice: string | null;
  unrealizedRoi: string | null; // while OPEN
  realizedRoi: string | null; // once terminal
  timeRemainingMs: number;
}
