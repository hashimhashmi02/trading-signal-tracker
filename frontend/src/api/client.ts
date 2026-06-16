import axios from 'axios';

const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  'http://localhost:3000/api';

export const api = axios.create({ baseURL: API_BASE });

export type Direction = 'BUY' | 'SELL';
export type SignalStatus =
  | 'OPEN'
  | 'TARGET_HIT'
  | 'STOPLOSS_HIT'
  | 'EXPIRED';

/** Mirrors the backend enriched SignalResponse (SPEC §8). */
export interface Signal {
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
  realizedRoi: string | null;
  resolvedAt: string | null;
  currentPrice: string | null;
  unrealizedRoi: string | null;
  timeRemainingMs: number;
}

export interface CreateSignalPayload {
  symbol: string;
  direction: Direction;
  entryPrice: string;
  stopLoss: string;
  targetPrice: string;
  entryTime: string; // ISO-8601 UTC
  expiryTime: string; // ISO-8601 UTC
}

export async function listSignals(): Promise<Signal[]> {
  const { data } = await api.get<Signal[]>('/signals');
  return data;
}

export async function createSignal(
  payload: CreateSignalPayload,
): Promise<Signal> {
  const { data } = await api.post<Signal>('/signals', payload);
  return data;
}

export async function deleteSignal(id: string): Promise<void> {
  await api.delete(`/signals/${id}`);
}

/** Extract the backend's `message` array (§4 error shape) into a flat list. */
export function extractApiErrors(err: unknown): string[] {
  if (axios.isAxiosError(err)) {
    const msg = err.response?.data?.message;
    if (Array.isArray(msg)) return msg as string[];
    if (typeof msg === 'string') return [msg];
    if (err.message) return [err.message];
  }
  return ['Unexpected error. Is the API running?'];
}
