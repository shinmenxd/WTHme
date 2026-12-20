import { useEffect, useRef, useState } from 'react';

export type PulseKind = 'start' | 'stop';

/**
 * Watches a boolean "watch is running" flag and reports a pulse each time
 * it flips, so the UI can play a start/stop animation. The first render
 * never pulses. Render a decorative element with `key={pulseId}` and a
 * pulse class; remounting it restarts the CSS animation.
 */
export function useStartStopPulse(active: boolean): { pulseId: number; pulseKind: PulseKind | null } {
  const [pulse, setPulse] = useState<{ pulseId: number; pulseKind: PulseKind | null }>({
    pulseId: 0,
    pulseKind: null,
  });
  const previousRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (previousRef.current === null) {
      previousRef.current = active;
      return;
    }
    if (previousRef.current !== active) {
      previousRef.current = active;
      setPulse((previous) => ({
        pulseId: previous.pulseId + 1,
        pulseKind: active ? 'start' : 'stop',
      }));
    }
  }, [active]);

  return pulse;
}
