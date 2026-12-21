import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  LoaderCircle,
  MessageCircle,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import { ApiError, api } from '../api';
import { useAuth } from '../context/AuthContext';
import { Brand } from '../components/Logo';
import { DoodleDots, DoodleSpark, DoodleSwirl, DoodleUnderline } from '../components/Doodles';

type AuthMode = 'login' | 'register' | 'forgot';
type OAuthProvider = 'google' | 'github' | 'discord';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.86c2.26-2.08 3.58-5.15 3.58-8.81Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.86-3c-1.07.72-2.44 1.15-4.08 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28a7.2 7.2 0 0 1 0-4.56v-3.1H1.29a12 12 0 0 0 0 10.76l3.98-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.35.6 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.1C6.22 6.87 8.87 4.76 12 4.76Z"
      />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.03c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.33-1.76-1.33-1.76-1.09-.75.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.66-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.11-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6.01 0c2.29-1.55 3.3-1.23 3.3-1.23.65 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.81 5.63-5.49 5.92.43.37.82 1.1.82 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z" />
    </svg>
  );
}

function DiscordMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#5865F2" aria-hidden="true">
      <path d="M20.32 4.37a19.8 19.8 0 0 0-4.93-1.51.07.07 0 0 0-.08.04c-.21.38-.45.88-.61 1.27a18.3 18.3 0 0 0-5.4 0c-.16-.4-.41-.89-.62-1.27a.08.08 0 0 0-.08-.04A19.7 19.7 0 0 0 3.68 4.37a.07.07 0 0 0-.03.03C.53 9.04-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 6 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.22-2a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.08.08 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.08.08 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
    </svg>
  );
}

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(() => {
    const saved = window.sessionStorage.getItem('wthme-auth-message');
    if (saved) window.sessionStorage.removeItem('wthme-auth-message');
    return saved;
  });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('authError'),
  );
  const [providers, setProviders] = useState<Record<OAuthProvider, boolean>>({
    google: false,
    github: false,
    discord: false,
  });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    let cancelled = false;
    api
      .oauthProviders()
      .then((result) => {
        if (!cancelled) {
          setProviders({
            google: result.google,
            github: result.github,
            discord: Boolean(result.discord),
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const startOAuth = (provider: OAuthProvider) => {
    const labels: Record<OAuthProvider, string> = {
      google: 'Google',
      github: 'GitHub',
      discord: 'Discord',
    };
    if (!providers[provider]) {
      setError(`${labels[provider]} sign-in is not set up yet.`);
      return;
    }
    setError(null);
    window.location.assign(`/api/auth/${provider}/start`);
  };

  const switchMode = (nextMode: AuthMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setError(null);
    setMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const cleanUsername = username.trim();
    const cleanName = displayName.trim();

    if (mode === 'forgot') {
      if (!email.trim()) {
        setError('Please enter your email address.');
        return;
      }
    } else if (mode === 'register') {
      if (!cleanName) {
        setError('Please enter your name.');
        return;
      }
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(cleanUsername)) {
        setError('Username must be 3 to 20 characters using letters, numbers, or underscores.');
        return;
      }
    } else if (!cleanUsername) {
      setError('Please enter your username.');
      return;
    }

    if (mode !== 'forgot' && password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        const result = await api.forgotPassword(email.trim());
        setMessage(result.message);
      } else if (mode === 'login') {
        await login(cleanUsername, password);
      } else {
        await register(cleanUsername, cleanName, password, email.trim() || undefined);
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not connect. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-art">
        <DoodleSpark className="doodle doodle-auth-spark-1" />
        <DoodleSpark className="doodle doodle-auth-spark-2" />
        <DoodleSwirl className="doodle doodle-auth-swirl" />
        <DoodleDots className="doodle doodle-auth-dots" />
        <div className="ambient ambient-one" aria-hidden="true" />
        <div className="ambient ambient-three" aria-hidden="true" />

        <div className="auth-brand">
          <Brand />
        </div>

        <div className="auth-hero">
          <h1>
            Focus is better with{' '}
            <span className="scribble-word">
              good company.
              <DoodleUnderline className="title-scribble" />
            </span>
          </h1>
          <p className="lede">
            Run a 25-minute round, log the work, and see how your friends are doing. Open a room
            and talk when you need each other.
          </p>

          <ul className="feature-list">
            <li>
              <span className="feature-icon" aria-hidden="true">
                <Timer size={21} />
              </span>
              <div>
                <strong>Focus in 25-minute rounds</strong>
                <p>Short breaks keep you fresh. A soft chime tells you when a round ends.</p>
              </div>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <Users size={21} />
              </span>
              <div>
                <strong>Study rooms with voice</strong>
                <p>See who is in the room and start a call when you want to talk.</p>
              </div>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <MessageCircle size={21} />
              </span>
              <div>
                <strong>Chat and calls with friends</strong>
                <p>Send room or private messages, join a room call, or call one friend.</p>
              </div>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <Trophy size={21} />
              </span>
              <div>
                <strong>A shared study board</strong>
                <p>Compare focus time and finished tasks for today, this week, or all time.</p>
              </div>
            </li>
          </ul>
        </div>

        <div className="auth-preview" aria-hidden="true">
          <DoodleSwirl className="doodle doodle-preview-swirl" />
          <div className="auth-ring">
            <div className="auth-ring-inner">
              <span className="auth-ring-label">Focus round 1 of 4</span>
              <span className="auth-ring-time">25:00</span>
            </div>
          </div>
          <div className="auth-preview-copy">
            <strong>One round at a time.</strong>
            <p>Your timer keeps running while you move between rooms.</p>
          </div>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-tabs" role="tablist" aria-label="Account options">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'is-active' : ''}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'is-active' : ''}
              onClick={() => switchMode('register')}
            >
              Create account
            </button>
          </div>

          <h2>{mode === 'login' ? 'Welcome back.' : mode === 'register' ? 'Create your account.' : 'Forgot your password?'}</h2>
          <p className="form-intro">
            {mode === 'login'
              ? 'Sign in to start a focus round and see your friends.'
              : mode === 'register'
                ? 'Pick a username and password. Add an email if you want password recovery.'
                : 'Enter the verified email on your account and we will send a reset link.'}
          </p>

          {mode !== 'forgot' && <div className="oauth-buttons">
            <button
              type="button"
              className="oauth-button"
              onClick={() => startOAuth('google')}
              disabled={submitting}
              title={providers.google ? undefined : 'Google sign-in is not set up yet.'}
            >
              <GoogleMark />
              Continue with Google
            </button>
            <button
              type="button"
              className="oauth-button"
              onClick={() => startOAuth('github')}
              disabled={submitting}
              title={providers.github ? undefined : 'GitHub sign-in is not set up yet.'}
            >
              <GithubMark />
              Continue with GitHub
            </button>
            <button
              type="button"
              className="oauth-button"
              onClick={() => startOAuth('discord')}
              disabled={submitting}
              title={providers.discord ? undefined : 'Discord sign-in is not set up yet.'}
            >
              <DiscordMark />
              Continue with Discord
            </button>
          </div>}

          {mode !== 'forgot' && <div className="auth-divider" role="separator">
            <span>or use your username</span>
          </div>}

          <form onSubmit={handleSubmit} noValidate>
            {mode === 'register' && (
              <div className="form-field">
                <label htmlFor="displayName">Your name</label>
                <input
                  id="displayName"
                  className="text-input"
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Name your friends will see"
                  autoComplete="name"
                  maxLength={32}
                  disabled={submitting}
                />
              </div>
            )}

            {mode !== 'forgot' && <div className="form-field">
              <label htmlFor="username">Username</label>
              <input
                id="username"
                className="text-input"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder={mode === 'register' ? 'e.g. priya_studies' : 'Your username'}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={20}
                disabled={submitting}
              />
              {mode === 'register' && (
                <span className="field-hint">3–20 characters. Letters, numbers, or underscores.</span>
              )}
            </div>}

            {mode !== 'login' && (
              <div className="form-field">
                <label htmlFor="email">Email{mode === 'register' ? ' (optional)' : ''}</label>
                <input id="email" className="text-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" maxLength={254} disabled={submitting} />
                {mode === 'register' && <span className="field-hint">Used only for verification and password recovery.</span>}
              </div>
            )}

            {mode !== 'forgot' && <div className="form-field">
              <label htmlFor="password">Password</label>
              <div className="password-wrap">
                <input
                  id="password"
                  className="text-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  maxLength={128}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>}

            {message && <p className="form-success" role="status">{message}</p>}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="auth-submit" disabled={submitting}>
              {submitting ? (
                <>
                  <LoaderCircle size={18} className="spin" />
                  {mode === 'login' ? 'Signing in…' : mode === 'register' ? 'Creating account…' : 'Sending link…'}
                </>
              ) : (
                <>
                  {mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Send reset link'}
                  <ArrowRight size={18} />
                </>
              )}
            </button>
          </form>
          {mode === 'login' && (
            <button type="button" className="auth-text-button" onClick={() => switchMode('forgot')}>
              Forgot password?
            </button>
          )}
          {mode === 'forgot' && (
            <button type="button" className="auth-text-button" onClick={() => switchMode('login')}>
              Back to sign in
            </button>
          )}
          <p className="auth-legal">
            By continuing, you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.
          </p>
        </div>
      </section>
    </div>
  );
}
