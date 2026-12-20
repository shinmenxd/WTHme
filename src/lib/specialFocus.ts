export type SpecialFocusPrefs = {
  /** Allow incoming private calls to ring. */
  calls: boolean;
  /** Show notification toasts. */
  notifications: boolean;
  /** Show room chat inside study rooms. */
  roomChat: boolean;
  /** Show private chat. */
  privateChat: boolean;
  /** Show voice / screen-share controls and prompts in rooms. */
  voicePrompts: boolean;
  /** Show leaderboard / compare. */
  compare: boolean;
  /** Show friends' live activity (focusing-now strip, room presence). */
  presenceFeed: boolean;
  /** Play chimes and sounds. */
  sounds: boolean;
  /** Show auto-tracking / stopwatch activity display. */
  trackingDisplay: boolean;
  /** Minimal timer view: hide side panels on the Focus page. */
  minimalTimer: boolean;
};

/** Strict preset: almost everything quiet, user can loosen per feature. */
export const SPECIAL_FOCUS_DEFAULTS: SpecialFocusPrefs = {
  calls: false,
  notifications: false,
  roomChat: false,
  privateChat: false,
  voicePrompts: false,
  compare: false,
  presenceFeed: false,
  sounds: false,
  trackingDisplay: false,
  minimalTimer: true,
};

export const SPECIAL_FOCUS_OPTIONS: {
  key: keyof SpecialFocusPrefs;
  label: string;
  hint: string;
}[] = [
  { key: 'calls', label: 'Incoming calls', hint: 'Let people call you. Off means calls are declined quietly.' },
  { key: 'notifications', label: 'Text notifications', hint: 'Show pop-up messages while you focus.' },
  { key: 'roomChat', label: 'Room chat', hint: 'Show the chat panel inside study rooms.' },
  { key: 'privateChat', label: 'Private chat', hint: 'Keep the Chat section visible.' },
  { key: 'voicePrompts', label: 'Voice & screen share', hint: 'Show call and screen-share controls in rooms.' },
  { key: 'compare', label: 'Leaderboard', hint: 'Keep Compare / rankings visible.' },
  { key: 'presenceFeed', label: "Friends' live activity", hint: 'Show who is focusing and room presence.' },
  { key: 'sounds', label: 'Sounds & chimes', hint: 'Play timer start/stop chimes.' },
  { key: 'trackingDisplay', label: 'Tracking display', hint: 'Show the stopwatch / auto-tracking card.' },
  { key: 'minimalTimer', label: 'Minimal timer view', hint: 'Hide side panels so only the timer stays.' },
];

export function normalizeSpecialFocusPrefs(input: unknown): SpecialFocusPrefs {
  const prefs = { ...SPECIAL_FOCUS_DEFAULTS };
  if (input && typeof input === 'object') {
    for (const key of Object.keys(prefs) as (keyof SpecialFocusPrefs)[]) {
      const value = (input as Record<string, unknown>)[key];
      if (typeof value === 'boolean') prefs[key] = value;
    }
  }
  return prefs;
}

export function specialFocusStorageKey(userId: number): string {
  return `wthme-special-focus-${userId}`;
}
