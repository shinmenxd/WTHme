import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { setSpecialFocusMute } from '../lib/chime';
import {
  SPECIAL_FOCUS_DEFAULTS,
  normalizeSpecialFocusPrefs,
  specialFocusStorageKey,
} from '../lib/specialFocus';
import type { SpecialFocusPrefs } from '../lib/specialFocus';

type SpecialFocusState = {
  active: boolean;
  prefs: SpecialFocusPrefs;
  enter: () => void;
  exit: () => void;
  toggle: () => void;
  setPref: (key: keyof SpecialFocusPrefs, value: boolean) => void;
  /** True when a feature should be visible right now. */
  allows: (key: keyof SpecialFocusPrefs) => boolean;
};

const SpecialFocusContext = createContext<SpecialFocusState | null>(null);

export function SpecialFocusProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [active, setActive] = useState(false);
  const [prefs, setPrefs] = useState<SpecialFocusPrefs>(SPECIAL_FOCUS_DEFAULTS);

  // Load this user's saved choices (per user, so shared devices stay separate).
  useEffect(() => {
    setActive(false);
    if (!user) {
      setPrefs(SPECIAL_FOCUS_DEFAULTS);
      return;
    }
    try {
      const raw = window.localStorage.getItem(specialFocusStorageKey(user.id));
      setPrefs(normalizeSpecialFocusPrefs(raw ? JSON.parse(raw) : null));
    } catch {
      setPrefs(SPECIAL_FOCUS_DEFAULTS);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    try {
      window.localStorage.setItem(specialFocusStorageKey(user.id), JSON.stringify(prefs));
    } catch {
      // Storage can be blocked; choices still apply for this visit.
    }
  }, [prefs, user]);

  // Sounds follow the toggle immediately while the mode is on.
  useEffect(() => {
    setSpecialFocusMute(active && !prefs.sounds);
    return () => setSpecialFocusMute(false);
  }, [active, prefs.sounds]);

  const enter = useCallback(() => setActive(true), []);
  const exit = useCallback(() => setActive(false), []);
  const toggle = useCallback(() => setActive((current) => !current), []);
  const setPref = useCallback((key: keyof SpecialFocusPrefs, value: boolean) => {
    setPrefs((current) => ({ ...current, [key]: value }));
  }, []);
  const allows = useCallback(
    (key: keyof SpecialFocusPrefs) => !active || prefs[key],
    [active, prefs],
  );

  const value = useMemo(
    () => ({ active, prefs, enter, exit, toggle, setPref, allows }),
    [active, prefs, enter, exit, toggle, setPref, allows],
  );
  return <SpecialFocusContext.Provider value={value}>{children}</SpecialFocusContext.Provider>;
}

export function useSpecialFocus(): SpecialFocusState {
  const ctx = useContext(SpecialFocusContext);
  if (!ctx) throw new Error('useSpecialFocus must be used inside SpecialFocusProvider');
  return ctx;
}
