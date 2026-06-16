import { Direction, SignalStatus } from '@prisma/client';

/**
 * Wire shape for a signal (SPEC §8). Decimals are serialized as strings and
 * times as ISO-8601 UTC. Enrichment fields (currentPrice, unrealizedRoi,
 * timeRemainingMs) are added in phase 5 — kept out of the base shape for now.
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
  status: SignalStatus;
  realizedRoi: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
