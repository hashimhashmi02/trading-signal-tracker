/** Presentation helpers (no business logic). */

/** Signed 2dp ROI string, e.g. "+3.42%" / "-1.10%"; "—" when null. */
export function formatRoi(roi: string | null): string {
  if (roi === null) return '—';
  const n = Number(roi);
  if (!Number.isFinite(n)) return '—';
  const sign = n >= 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
}

/** True when an ROI string is negative (for red coloring). */
export function isNegativeRoi(roi: string | null): boolean {
  return roi !== null && Number(roi) < 0;
}

/** "1h 23m 45s" / "12m 03s" / "0s" from a ms duration. */
export function formatDuration(ms: number): string {
  if (ms <= 0) return '0s';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** Compact price display; "—" when null. */
export function formatPrice(price: string | null): string {
  if (price === null) return '—';
  const n = Number(price);
  if (!Number.isFinite(n)) return price;
  return n.toLocaleString(undefined, { maximumFractionDigits: 8 });
}
