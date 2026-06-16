import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteSignal,
  listSignals,
  type Signal,
} from '../api/client';
import {
  formatDuration,
  formatPrice,
  formatRoi,
  isNegativeRoi,
} from '../format';
import { useCountdown } from '../hooks/useCountdown';
import { StatusBadge } from './StatusBadge';

export function SignalDashboard() {
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['signals'],
    queryFn: listSignals,
    refetchInterval: 15000, // SPEC §9.2 — 15s auto-refresh
  });

  return (
    <section className="card">
      <div className="dashboard-head">
        <h2>Signals</h2>
        <span className="refresh-hint">
          {isFetching ? 'Refreshing…' : 'Auto-refresh 15s'}
        </span>
      </div>

      {isLoading && <p className="muted">Loading signals…</p>}
      {isError && (
        <div className="banner banner--error">
          Could not load signals.{' '}
          <button className="link" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      {data && data.length === 0 && (
        <p className="muted empty">No signals yet — create one above.</p>
      )}

      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Direction</th>
                <th className="num">Entry</th>
                <th className="num">Target</th>
                <th className="num">Stop Loss</th>
                <th className="num">Current</th>
                <th>Status</th>
                <th className="num">ROI %</th>
                <th>Time Remaining</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <SignalRow key={s.id} signal={s} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SignalRow({ signal: s }: { signal: Signal }) {
  const queryClient = useQueryClient();
  const isOpen = s.status === 'OPEN';
  const remainingMs = useCountdown(s.expiryTime, isOpen);

  const del = useMutation({
    mutationFn: () => deleteSignal(s.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['signals'] }),
  });

  const roi = isOpen ? s.unrealizedRoi : s.realizedRoi;
  const roiClass = roi === null ? 'muted' : isNegativeRoi(roi) ? 'neg' : 'pos';

  return (
    <tr>
      <td className="mono">{s.symbol}</td>
      <td>
        <span className={`dir dir--${s.direction.toLowerCase()}`}>
          {s.direction}
        </span>
      </td>
      <td className="num mono">{formatPrice(s.entryPrice)}</td>
      <td className="num mono">{formatPrice(s.targetPrice)}</td>
      <td className="num mono">{formatPrice(s.stopLoss)}</td>
      <td className="num mono">{formatPrice(s.currentPrice)}</td>
      <td>
        <StatusBadge status={s.status} />
      </td>
      <td className={`num mono ${roiClass}`}>{formatRoi(roi)}</td>
      <td className="mono">
        {isOpen ? formatDuration(remainingMs) : '—'}
      </td>
      <td>
        <button
          className="link danger"
          onClick={() => del.mutate()}
          disabled={del.isPending}
          title="Delete signal"
        >
          {del.isPending ? '…' : 'Delete'}
        </button>
      </td>
    </tr>
  );
}
