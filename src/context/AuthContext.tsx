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

  useEffect(() => {
    let cancelled = false;
    const verifyToken = new URLSearchParams(window.location.search).get('verifyEmail');
    const load = async () => {
      if (verifyToken) {
        try {
          await api.verifyEmail(verifyToken);
          window.sessionStorage.setItem('wthme-auth-message', 'Your email address is verified.');
        } catch {
          window.sessionStorage.setItem(
            'wthme-auth-message',
            'That email verification link is invalid or has expired.',
          );
        }
        window.history.replaceState(null, '', window.location.pathname);
      }
      return api.me();
    };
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

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
