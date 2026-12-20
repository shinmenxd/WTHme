import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DURATION_MINUTES,
  DURATION_LIMITS,
  TIMER_PRESETS,
  ROUNDS_PER_CYCLE,
  clampMinutes,
  durationsToSeconds,
  focusElapsedSeconds,
  nextPhase,
  sanitizeDurations,
  validateDurationInput,
} from '../src/lib/timer.ts';

test('default durations are 25 / 5 / 15 minutes', () => {
  assert.deepEqual(DEFAULT_DURATION_MINUTES, { focus: 25, short: 5, long: 15 });
  assert.deepEqual(durationsToSeconds(DEFAULT_DURATION_MINUTES), {
    focus: 1500,
    short: 300,
    long: 900,
  });
});

test('there are three presets and they are inside the allowed limits', () => {
  assert.equal(TIMER_PRESETS.length, 3);
  for (const preset of TIMER_PRESETS) {
    assert.ok(preset.focus >= DURATION_LIMITS.focus.min && preset.focus <= DURATION_LIMITS.focus.max);
    assert.ok(preset.short >= DURATION_LIMITS.short.min && preset.short <= DURATION_LIMITS.short.max);
    assert.ok(preset.long >= DURATION_LIMITS.long.min && preset.long <= DURATION_LIMITS.long.max);
  }
  assert.deepEqual(
    TIMER_PRESETS.map((item) => [item.focus, item.short, item.long]),
    [
      [25, 5, 15],
      [50, 10, 20],
      [15, 3, 10],
    ],
  );
});

test('duration input validation rejects zero, negatives, fractions and huge values', () => {
  assert.equal(validateDurationInput({ focus: '25', short: '5', long: '15' }).ok, true);
  assert.equal(validateDurationInput({ focus: '0', short: '5', long: '15' }).ok, false);
  assert.equal(validateDurationInput({ focus: '25', short: '-1', long: '15' }).ok, false);
  assert.equal(validateDurationInput({ focus: '25.5', short: '5', long: '15' }).ok, false);
  assert.equal(validateDurationInput({ focus: '9999', short: '5', long: '15' }).ok, false);
  assert.equal(validateDurationInput({ focus: '', short: '5', long: '15' }).ok, false);
  assert.deepEqual(validateDurationInput({ focus: '180', short: '60', long: '90' }), {
    ok: true,
    minutes: { focus: 180, short: 60, long: 90 },
  });
});

test('stored durations are clamped to limits', () => {
  assert.equal(clampMinutes('focus', 0), 1);
  assert.equal(clampMinutes('focus', 1000), 180);
  assert.equal(clampMinutes('short', 'abc'), 5);
  assert.deepEqual(sanitizeDurations({ focus: 999, short: -3, long: 'nope' }), {
    focus: 180,
    short: 1,
    long: 15,
  });
});

test('focus cycle goes focus, short, short, short, long and repeats', () => {
  let mode = 'focus';
  let round = 0;
  const seen = [];
  for (let index = 0; index < 2 * ROUNDS_PER_CYCLE; index += 1) {
    const next = nextPhase(mode, round);
    seen.push(next.mode);
    mode = next.mode;
    round = next.round;
    if (mode !== 'focus') {
      const back = nextPhase(mode, round);
      assert.equal(back.mode, 'focus');
      mode = back.mode;
      round = back.round;
    }
  }
  assert.deepEqual(seen, ['short', 'short', 'short', 'long', 'short', 'short', 'short', 'long']);
});

test('early finish saves the exact elapsed seconds', () => {
  const focus = 1500;
  assert.equal(focusElapsedSeconds(focus, focus), 0);
  assert.equal(focusElapsedSeconds(focus, 1500 - 137), 137);
  assert.equal(focusElapsedSeconds(focus, 1500 - 60), 60);
  assert.equal(focusElapsedSeconds(focus, 0), 1500);
  // Clock jitter never yields negative or too-large values.
  assert.equal(focusElapsedSeconds(focus, -5), 1500);
  assert.equal(focusElapsedSeconds(focus, 5000), 0);
});

test('a custom 50 minute preset early finish at 12m 34s logs 754 seconds', () => {
  const duration = 50 * 60;
  const remaining = duration - 754;
  assert.equal(focusElapsedSeconds(duration, remaining), 754);
});

import {
  SPECIAL_FOCUS_DEFAULTS,
  SPECIAL_FOCUS_OPTIONS,
  normalizeSpecialFocusPrefs,
  specialFocusStorageKey,
} from '../src/lib/specialFocus.ts';

test('special focus defaults are a strict preset', () => {
  assert.equal(SPECIAL_FOCUS_DEFAULTS.calls, false);
  assert.equal(SPECIAL_FOCUS_DEFAULTS.notifications, false);
  assert.equal(SPECIAL_FOCUS_DEFAULTS.roomChat, false);
  assert.equal(SPECIAL_FOCUS_DEFAULTS.privateChat, false);
  assert.equal(SPECIAL_FOCUS_DEFAULTS.minimalTimer, true);
});

test('special focus prefs keep user choices and ignore junk', () => {
  const prefs = normalizeSpecialFocusPrefs({ calls: true, sounds: true, bogus: true, roomChat: 'yes' });
  assert.equal(prefs.calls, true);
  assert.equal(prefs.sounds, true);
  assert.equal(prefs.roomChat, false);
  assert.equal('bogus' in prefs, false);
  assert.deepEqual(normalizeSpecialFocusPrefs(null), SPECIAL_FOCUS_DEFAULTS);
  assert.deepEqual(normalizeSpecialFocusPrefs('nope'), SPECIAL_FOCUS_DEFAULTS);
});

test('every special focus option maps to a real preference', () => {
  for (const option of SPECIAL_FOCUS_OPTIONS) {
    assert.equal(typeof SPECIAL_FOCUS_DEFAULTS[option.key], 'boolean', option.key);
  }
  assert.equal(specialFocusStorageKey(7), 'wthme-special-focus-7');
});
