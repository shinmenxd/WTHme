export type TimerPhase = 'focus' | 'short' | 'long';

export const DEFAULT_DURATION_MINUTES: Record<TimerPhase, number> = {
  focus: 25,
  short: 5,
  long: 15,
};

/** Allowed timer lengths in whole minutes. */
export const DURATION_LIMITS: Record<TimerPhase, { min: number; max: number }> = {
  focus: { min: 1, max: 180 },
  short: { min: 1, max: 60 },
  long: { min: 1, max: 90 },
};

export const TIMER_PRESETS: { id: string; label: string; focus: number; short: number; long: number }[] = [
  { id: 'classic', label: 'Classic 25 / 5 / 15', focus: 25, short: 5, long: 15 },
  { id: 'deep', label: 'Deep 50 / 10 / 20', focus: 50, short: 10, long: 20 },
  { id: 'quick', label: 'Quick 15 / 3 / 10', focus: 15, short: 3, long: 10 },
];

export const ROUNDS_PER_CYCLE = 4;

export function clampMinutes(mode: TimerPhase, value: unknown): number {
  const fallback = DEFAULT_DURATION_MINUTES[mode];
  const mins = Math.round(Number(value));
  if (!Number.isFinite(mins)) return fallback;
  return Math.min(DURATION_LIMITS[mode].max, Math.max(DURATION_LIMITS[mode].min, mins));
}

export function sanitizeDurations(
  input: Partial<Record<TimerPhase, unknown>>,
): Record<TimerPhase, number> {
  return {
    focus: clampMinutes('focus', input?.focus),
    short: clampMinutes('short', input?.short),
    long: clampMinutes('long', input?.long),
  };
}

export function durationsToSeconds(
  minutes: Record<TimerPhase, number>,
): Record<TimerPhase, number> {
  return {
    focus: Math.round(minutes.focus * 60),
    short: Math.round(minutes.short * 60),
    long: Math.round(minutes.long * 60),
  };
}

export type DurationCheck =
  | { ok: true; minutes: Record<TimerPhase, number> }
  | { ok: false; error: string };

export function validateDurationInput(
  input: Record<TimerPhase, string | number>,
): DurationCheck {
  const parsed = {} as Record<TimerPhase, number>;
  const messages: Record<TimerPhase, string> = {
    focus: 'Focus time must be a whole number from 1 to 180 minutes.',
    short: 'Short break must be a whole number from 1 to 60 minutes.',
    long: 'Long break must be a whole number from 1 to 90 minutes.',
  };
  for (const mode of ['focus', 'short', 'long'] as TimerPhase[]) {
    const raw = input[mode];
    const value = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
    const limits = DURATION_LIMITS[mode];
    if (!Number.isInteger(value) || value < limits.min || value > limits.max) {
      return { ok: false, error: messages[mode] };
    }
    parsed[mode] = value;
  }
  return { ok: true, minutes: parsed };
}

/** Phase and round after a focus round or a break ends (or is skipped). */
export function nextPhase(mode: TimerPhase, round: number): { mode: TimerPhase; round: number } {
  const safeRound = ((Math.trunc(round) % ROUNDS_PER_CYCLE) + ROUNDS_PER_CYCLE) % ROUNDS_PER_CYCLE;
  if (mode === 'focus') {
    const nextRound = (safeRound + 1) % ROUNDS_PER_CYCLE;
    return { mode: nextRound === 0 ? 'long' : 'short', round: nextRound };
  }
  return { mode: 'focus', round: safeRound };
}

/** Exact focused seconds so far, kept inside 0..duration. */
export function focusElapsedSeconds(focusDurationSeconds: number, remainingSeconds: number): number {
  const duration = Math.max(0, focusDurationSeconds);
  return Math.max(0, Math.min(duration, duration - remainingSeconds));
}

/** Minutes left in the ring label, e.g. for "3 more focus rounds". */
export function roundsLeftInCycle(mode: TimerPhase, round: number): number {
  if (mode === 'long') return 0;
  if (mode === 'focus') return Math.max(0, ROUNDS_PER_CYCLE - round);
  return Math.max(0, ROUNDS_PER_CYCLE - round);
}
