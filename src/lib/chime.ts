let audioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let soundsEnabled = true;
let specialFocusMute = false;

/** Special Focus Mode can silence chimes without touching profile settings. */
export function setSpecialFocusMute(muted: boolean): void {
  specialFocusMute = muted;
}

/** Timer sounds toggle from profile settings. Local-only, on by default. */
export function setSoundsEnabled(enabled: boolean): void {
  soundsEnabled = enabled;
}

function ensureContext(): AudioContext | null {
  try {
    if (audioContext && audioContext.state === 'closed') {
      audioContext = null;
      masterGain = null;
    }
    if (!audioContext) {
      const AudioCtor =
        window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      audioContext = new AudioCtor();
      // One shared master gain bounds the level when chimes overlap.
      masterGain = audioContext.createGain();
      masterGain.gain.value = 0.9;
      masterGain.connect(audioContext.destination);
    }
    return audioContext;
  } catch {
    return null;
  }
}

function attemptResume(ctx: AudioContext): void {
  // 'interrupted' is the iOS Safari state (e.g. after a phone call).
  if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
    void ctx.resume().catch(() => {});
  }
}

function getContext(): AudioContext | null {
  const ctx = ensureContext();
  if (ctx) attemptResume(ctx);
  return ctx;
}

/**
 * Create/resume the shared AudioContext from a user gesture so later
 * chimes (including ones triggered by room members) are not blocked
 * by the browser autoplay policy. Resolves true once the context is
 * confirmed running, so callers can keep their gesture listeners
 * attached until then.
 */
export async function unlockAudio(): Promise<boolean> {
  const ctx = ensureContext();
  if (!ctx) return false;
  if (ctx.state === 'running') return true;
  try {
    await ctx.resume();
  } catch {
    return false;
  }
  // Re-read after the await; TS narrowing still thinks it cannot be
  // 'running' here because of the early return above.
  return (ctx.state as AudioContextState) === 'running';
}

type Note = { frequency: number; at: number; gain: number; decay: number };

function playNotes(notes: Note[]): void {
  if (!soundsEnabled || specialFocusMute) return;
  const ctx = getContext();
  if (!ctx) return;
  // Drop the chime instead of scheduling it on a suspended/interrupted
  // context: scheduled notes would otherwise all burst out at once on
  // the next user gesture that resumes audio. getContext() has already
  // attempted a resume, so the next chime should play normally.
  if (ctx.state !== 'running') return;
  try {
    const start = ctx.currentTime;
    for (const note of notes) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const noteStart = start + note.at;
      oscillator.type = 'sine';
      oscillator.frequency.value = note.frequency;
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(note.gain, noteStart + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + note.decay);
      oscillator.connect(gain);
      gain.connect(masterGain ?? ctx.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(noteStart);
      oscillator.stop(noteStart + note.decay + 0.1);
    }
  } catch {
    // Sound is a small extra; the timer still works when audio is blocked.
  }
}

/** Plays a short, soft three-note chime when a timer round finishes. */
export function playChime(): void {
  playNotes([
    { frequency: 523.25, at: 0, gain: 0.11, decay: 0.95 },
    { frequency: 659.25, at: 0.17, gain: 0.11, decay: 0.95 },
    { frequency: 783.99, at: 0.34, gain: 0.11, decay: 0.95 },
  ]);
}

/** Gentle rising two notes when a watch starts (yours or a room member's). */
export function playStartChime(): void {
  playNotes([
    { frequency: 659.25, at: 0, gain: 0.08, decay: 0.55 },
    { frequency: 880, at: 0.13, gain: 0.09, decay: 0.7 },
  ]);
}

/** Gentle falling two notes when a watch stops or pauses. */
export function playStopChime(): void {
  playNotes([
    { frequency: 880, at: 0, gain: 0.07, decay: 0.45 },
    { frequency: 659.25, at: 0.13, gain: 0.08, decay: 0.65 },
  ]);
}
