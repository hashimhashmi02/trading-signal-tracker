import type { SignalStatus } from '../api/client';

const LABELS: Record<SignalStatus, string> = {
  OPEN: 'OPEN',
  TARGET_HIT: 'TARGET HIT',
  STOPLOSS_HIT: 'STOP LOSS',
  EXPIRED: 'EXPIRED',
};

export function StatusBadge({ status }: { status: SignalStatus }) {
  return (
    <span className={`badge badge--${status.toLowerCase()}`}>
      {LABELS[status]}
    </span>
  );
}
