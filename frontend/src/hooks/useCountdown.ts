import { useEffect, useMemo, useState } from 'react';

/**
 * Live countdown to `expiryIso`, ticking every 1s independently of the 15s
 * data refetch (SPEC §9.2). Returns remaining ms (clamped at 0). Inactive
 * (terminal) rows return 0 and don't run a timer.
 */
export function useCountdown(expiryIso: string, active: boolean): number {
  const target = useMemo(() => Date.parse(expiryIso), [expiryIso]);
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, target - Date.now()),
  );

  useEffect(() => {
    if (!active) {
      setRemaining(0);
      return;
    }
    setRemaining(Math.max(0, target - Date.now()));
    const id = setInterval(() => {
      setRemaining(Math.max(0, target - Date.now()));
    }, 1000);
    return () => clearInterval(id);
  }, [target, active]);

  return remaining;
}
