import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { setSoundsEnabled } from '../lib/chime';
import type { User } from '../types';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, displayName: string, password: string, email?: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  clearUser: () => void;
  updateProfile: (input: {
    username: string;
    displayName: string;
    avatar: string | null;
    hideFromCompare?: boolean;
    timezone?: string;
  }) => Promise<void>;
  updatePrivacy: (input: {
    autoTracking?: boolean;
    shareActivity?: boolean;
    soundsEnabled?: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // A verify link must never fire on page load: mail scanners prefetch
  // links, and a squatter who registered someone else's email would get
  // the claim verified by the owner's click. Ask first.
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('verifyEmail'),
  );
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const dismissVerify = useCallback(() => {
    setVerifyToken(null);
    setVerifyError(null);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const confirmVerify = useCallback(async () => {
    if (!verifyToken || verifyBusy) return;
    setVerifyBusy(true);
    setVerifyError(null);
    try {
      await api.verifyEmail(verifyToken);
      window.sessionStorage.setItem('wthme-auth-message', 'Your email address is verified.');
      dismissVerify();
      const result = await api.me().catch(() => null);
      if (result) setUser(result.user);
    } catch {
      setVerifyError('That email verification link is invalid or has expired.');
    } finally {
      setVerifyBusy(false);
    }
  }, [verifyToken, verifyBusy, dismissVerify]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => api.me();
    load()
      .then((result) => {
        if (!cancelled) setUser(result.user);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const result = await api.login({ username, password });
    setUser(result.user);
  }, []);

  const register = useCallback(
    async (username: string, displayName: string, password: string, email?: string) => {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const result = await api.register({ username, displayName, password, email, timezone });
      setUser(result.user);
    },
    [],
  );

  const refreshUser = useCallback(async () => {
    const result = await api.me();
    setUser(result.user);
  }, []);

  const clearUser = useCallback(() => setUser(null), []);

  const updateProfile = useCallback(
    async (input: {
      username: string;
      displayName: string;
      avatar: string | null;
      hideFromCompare?: boolean;
      timezone?: string;
    }) => {
      const result = await api.updateProfile(input);
      setUser(result.user);
    },
    [],
  );

  const updatePrivacy = useCallback(
    async (input: {
      autoTracking?: boolean;
      shareActivity?: boolean;
      soundsEnabled?: boolean;
    }) => {
      const result = await api.updatePrivacy(input);
      setUser(result.user);
    },
    [],
  );

  // Keep the chime gate in step with the saved sounds preference.
  useEffect(() => {
    setSoundsEnabled(user?.soundsEnabled !== false);
  }, [user?.soundsEnabled]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      register,
      refreshUser,
      clearUser,
      updateProfile,
      updatePrivacy,
      logout,
    }),
    [user, loading, login, register, refreshUser, clearUser, updateProfile, updatePrivacy, logout],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {verifyToken && (
        <div className="modal-backdrop">
          <section
            className="profile-dialog glass-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="verify-email-title"
          >
            <h2 id="verify-email-title">Verify your email?</h2>
            <p className="dialog-sub">
              Only continue if you created this Wthme account or asked to add this email
              address. If you did not, close this — someone may have used your email by
              mistake.
            </p>
            {verifyError && (
              <p className="form-error" role="alert">
                {verifyError}
              </p>
            )}
            <div className="dialog-actions">
              <button type="button" className="btn btn-soft" onClick={dismissVerify} disabled={verifyBusy}>
                Not me
              </button>
              <button type="button" className="btn btn-clay" onClick={() => void confirmVerify()} disabled={verifyBusy}>
                Yes, verify my email
              </button>
            </div>
          </section>
        </div>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
