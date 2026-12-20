let audioContext: AudioContext | null = null;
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

function getContext(): AudioContext | null {
  try {
    const AudioCtor = window.AudioContext;
    if (!AudioCtor) return null;
    if (!audioContext) audioContext = new AudioCtor();
    if (audioContext.state === 'suspended') void audioContext.resume();
    return audioContext;
  } catch {
    return null;
  }
}

/**
 * Create/resume the shared AudioContext from a user gesture so later
 * chimes (including ones triggered by room members) are not blocked
 * by the browser autoplay policy.
 */
export function unlockAudio(): void {
  getContext();
}

type Note = { frequency: number; at: number; gain: number; decay: number };

function playNotes(notes: Note[]): void {
  if (!soundsEnabled || specialFocusMute) return;
  const ctx = getContext();
  if (!ctx) return;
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
      gain.connect(ctx.destination);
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
