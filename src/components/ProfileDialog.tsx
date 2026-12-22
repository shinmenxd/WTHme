import { useDialogFocus } from '../lib/useDialogFocus';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Camera, ImagePlus, LoaderCircle, Trash2, X } from 'lucide-react';
import { ApiError, api } from '../api';
import {
  applyBackground,
  clearBackground,
  fileToBackgroundDataUrl,
  loadBackground,
  saveBackground,
} from '../lib/background';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';
import { Avatar } from './Avatar';
import { useReauthPrompt } from './ReauthPrompt';
import type { AccountSession } from '../types';

async function photoToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > 8 * 1024 * 1024) throw new Error('That photo is too large. Choose one under 8 MB.');

  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare that photo.');

  context.fillStyle = '#e8dcc7';
  context.fillRect(0, 0, size, size);
  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.84);
}


function SettingSwitch({
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="setting-row">
      <span className="setting-text">
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      <span className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch-track" aria-hidden="true">
          <span className="switch-thumb" />
        </span>
      </span>
    </label>
  );
}

function AppearanceSettings() {
  const { notify } = useStudy();
  const [section, setSection] = useState<'profile' | 'appearance' | 'privacy' | 'account'>('profile');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const jumpTo = (id: 'profile' | 'appearance' | 'privacy' | 'account') => {
    setSection(id);
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [background, setBackground] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadBackground().then((saved) => {
      if (!cancelled) {
        setBackground(saved);
        setLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await fileToBackgroundDataUrl(file);
      await saveBackground(dataUrl);
      setBackground(dataUrl);
      applyBackground(dataUrl);
      notify('Background picture set. Wthme is in glass mode now.', 'success');
    } catch (caught) {
      notify(
        caught instanceof Error ? caught.message : 'Could not use that picture.',
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      await clearBackground();
      setBackground(null);
      applyBackground(null);
      notify('Background picture removed.', 'success');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="account-block">
      <strong>Background picture</strong>
      <p className="field-hint">
        Pick a picture and the whole app turns translucent glass over it. The
        picture stays on this device — it is not uploaded anywhere.
      </p>
      <div
        className={`bg-preview${background ? ' has-image' : ''}`}
        style={background ? { backgroundImage: `url("${background}")` } : undefined}
        aria-hidden="true"
      >
        {!background && loaded && <span>No picture yet</span>}
      </div>
      <div className="photo-buttons">
        <button
          type="button"
          className="btn btn-soft btn-small"
          onClick={() => fileRef.current?.click()}
          disabled={busy || !loaded}
        >
          {busy ? (
            <LoaderCircle size={16} className="spin" aria-hidden="true" />
          ) : (
            <ImagePlus size={16} aria-hidden="true" />
          )}
          {background ? 'Change picture' : 'Add picture'}
        </button>
        <button
          type="button"
          className="btn btn-soft btn-small"
          onClick={() => window.dispatchEvent(new CustomEvent('wthme:open-bg-studio'))}
        >
          Lightroom Studio
        </button>
        {background && (
          <button
            type="button"
            className="btn btn-soft btn-small"
            onClick={() => void handleRemove()}
            disabled={busy}
          >
            <Trash2 size={15} aria-hidden="true" />
            Remove
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(event) => void handleFile(event)}
        tabIndex={-1}
        aria-label="Choose a background picture"
      />
    </div>
  );
}

function PrivacySettings() {
  const { user, updatePrivacy } = useAuth();
  const { notify } = useStudy();
  const [busy, setBusy] = useState<string | null>(null);

  if (!user) return null;

  const toggle = async (
    field: 'autoTracking' | 'shareActivity' | 'soundsEnabled',
    value: boolean,
  ) => {
    setBusy(field);
    try {
      await updatePrivacy({ [field]: value });
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not save that setting. Please try again.',
        'error',
      );
    } finally {
      setBusy(null);
    }
  };

  const rows: {
    field: 'autoTracking' | 'shareActivity' | 'soundsEnabled';
    title: string;
    hint: string;
    checked: boolean;
  }[] = [
    {
      field: 'autoTracking',
      title: 'Auto-tracking',
      hint: 'Let the PC tracker and browser helper add app and website time to your learning log. Only the name and duration, no window titles by default. Off until you allow it.',
      checked: user.autoTracking === true,
    },
    {
      field: 'shareActivity',
      title: 'Share my activity in rooms',
      hint: 'Room members see what you are running, like "Tracking GTA 5 · 32m". Off until you allow it; members then only see that you are online.',
      checked: user.shareActivity === true,
    },
    {
      field: 'soundsEnabled',
      title: 'Timer sounds',
      hint: 'Soft chimes when a watch starts or stops, yours or a room member\u2019s. Plays only on this device.',
      checked: user.soundsEnabled !== false,
    },
  ];

  return (
    <div className="account-block">
      <strong>Privacy and sounds</strong>
      <p className="field-hint">
        Tracking and sharing stay off until you turn them on here.
      </p>
      <div className="setting-list">
        {rows.map((row) => (
          <SettingSwitch
            key={row.field}
            title={row.title}
            hint={row.hint}
            checked={row.checked}
            disabled={busy !== null}
            onChange={(value) => void toggle(row.field, value)}
          />
        ))}
      </div>
    </div>
  );
}

function AccountSettings() {
  const { user, refreshUser, clearUser } = useAuth();
  const { notify } = useStudy();
  const { confirmWithPassword, reauthDialog } = useReauthPrompt();
  const [email, setEmail] = useState(user?.email ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [deletePassword, setDeletePassword] = useState('');
  const [passwordCode, setPasswordCode] = useState('');
  const [deleteCode, setDeleteCode] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = async () => {
    try {
      const result = await api.accountSessions();
      setSessions(result.sessions);
    } catch {
      setSessions([]);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  if (!user) return null;

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="account-settings" aria-labelledby="account-settings-title">
      <h3 id="account-settings-title">Settings</h3>
      <p className="dialog-sub settings-sub">
        Appearance, privacy, sounds and your account — all in one place.
      </p>

      <h4 id="settings-appearance" className="settings-section-title">Appearance</h4>
      <AppearanceSettings />

      <h4 id="settings-privacy" className="settings-section-title">Privacy</h4>
      <PrivacySettings />

      <h4 className="settings-section-title">Account</h4>
      <div className="account-block">
        <label htmlFor="account-email">Email for recovery</label>
        <div className="account-inline">
          <input id="account-email" className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || !email.trim()} onClick={() => void run('email', async () => {
            const result = await confirmWithPassword('save this email address', (password) => api.setAccountEmail(email.trim(), password));
            if (!result) return;
            await refreshUser();
            notify(result.emailVerified ? 'Email saved.' : result.verificationSent ? 'Verification email sent.' : 'Email saved. Verification email could not be sent yet.', result.verificationSent || result.emailVerified ? 'success' : 'info');
          })}>Save email</button>
        </div>
        <p className="field-hint">
          {user.email ? (user.emailVerified ? `${user.email} is verified.` : `${user.email} is not verified yet.`) : 'No email is saved yet, so password recovery will not work.'}
          {user.email && !user.emailVerified && (
            <button type="button" className="text-button" disabled={busy !== null} onClick={() => void run('resend', async () => {
              const result = await api.resendEmailVerification();
              notify(result.verificationSent ? 'Verification email sent again.' : 'Verification email could not be sent yet.', result.verificationSent ? 'success' : 'info');
            })}> Resend verification</button>
          )}
        </p>
      </div>

      <div className="account-block">
        <label htmlFor="current-password">{user.hasPassword === false ? 'Set a password' : 'Change password'}</label>
        {user.hasPassword === false && (
          <p className="field-hint">You signed in with another provider, so this account has no password yet. For safety, setting the first password needs a confirmation code sent to your verified email — a signed-in session alone is not enough.</p>
        )}
        <div className="account-grid">
          {user.hasPassword !== false && (
            <input id="current-password" className="text-input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" autoComplete="current-password" />
          )}
          <input className="text-input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" autoComplete="new-password" aria-label="New password" />
          {user.hasPassword === false && (
            <input className="text-input" value={passwordCode} onChange={(e) => setPasswordCode(e.target.value)} placeholder="Code from your email" autoComplete="one-time-code" aria-label="Confirmation code from your email" />
          )}
        </div>
        {user.hasPassword === false && (
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null} onClick={() => void run('password-code', async () => {
            try {
              await api.requestAccountConfirmation('set-password');
            } catch (caught) {
              if (!(caught instanceof ApiError && caught.code === 'confirmation_required')) throw caught;
            }
            notify('Confirmation code sent to your verified email.', 'success');
          })}>Email me a confirmation code</button>
        )}
        <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || newPassword.length < 8} onClick={() => void run('password', async () => {
          await api.changePassword(currentPassword, newPassword, passwordCode.trim() || undefined);
          setCurrentPassword('');
          setNewPassword('');
          await loadSessions();
          await refreshUser();
          notify(user.hasPassword === false ? 'Password set. You can now confirm sensitive actions with it.' : 'Password changed. Other sessions were signed out.', 'success');
        })}>{user.hasPassword === false ? 'Set password' : 'Change password'}</button>
      </div>

      <div className="account-block">
        <div className="account-block-head">
          <strong>Active sessions</strong>
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || sessions.length <= 1} onClick={() => void run('sessions', async () => {
            const result = await confirmWithPassword('sign out your other sessions', (password) => api.revokeOtherSessions(password));
            if (!result) return;
            await loadSessions();
            notify('Other sessions signed out.', 'success');
          })}>Sign out others</button>
        </div>
        {sessions.length === 0 ? <p className="field-hint">Session list is unavailable right now.</p> : (
          <ul className="session-list">
            {sessions.map((session) => (
              <li key={session.id}>
                <span>
                  <strong>{session.current ? 'This device' : 'Another session'}</strong>
                  <small>{session.userAgent || 'Unknown device'} · last active {session.lastSeenAt ? new Date(session.lastSeenAt).toLocaleString() : 'recently'}</small>
                </span>
                {!session.current && (
                  <button type="button" className="btn btn-soft btn-small" disabled={busy !== null} onClick={() => void run(session.id, async () => {
                    const result = await confirmWithPassword('revoke that session', (password) => api.revokeSession(session.id, password));
                    if (!result) return;
                    await loadSessions();
                  })}>Revoke</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="account-block">
        <strong>Your data</strong>
        <p className="field-hint">Download your profile, tasks, focus sessions, learning entries, room memberships and messages as JSON.</p>
        <button type="button" className="btn btn-soft btn-small" disabled={busy !== null} onClick={() => void run('export', async () => {
          const blob = await confirmWithPassword('download your data', (password) => api.exportAccount(password));
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `wthme-export-${user.username}.json`;
          link.click();
          URL.revokeObjectURL(url);
          notify('Your data export downloaded.', 'success');
        })}>Download my data</button>
      </div>

      <div className="account-block danger-block">
        <strong>Delete account</strong>
        <p className="field-hint">This permanently deletes your account and study data. Type your username to confirm.</p>
        <div className="account-grid">
          <input className="text-input" value={deleteConfirmation} onChange={(e) => setDeleteConfirmation(e.target.value)} placeholder={user.username} aria-label="Type your username to confirm deletion" />
          {user.hasPassword === false ? (
            <input className="text-input" value={deleteCode} onChange={(e) => setDeleteCode(e.target.value)} placeholder="Code from your email" autoComplete="one-time-code" aria-label="Confirmation code from your email" />
          ) : (
            <input className="text-input" type="password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password for account deletion" />
          )}
        </div>
        {user.hasPassword === false && (
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null} onClick={() => void run('delete-code', async () => {
            try {
              await api.requestAccountConfirmation('delete-account');
            } catch (caught) {
              if (!(caught instanceof ApiError && caught.code === 'confirmation_required')) throw caught;
            }
            notify('Confirmation code sent to your verified email.', 'success');
          })}>Email me a confirmation code</button>
        )}
        <button type="button" className="btn btn-danger btn-small" disabled={busy !== null || deleteConfirmation !== user.username} onClick={() => void run('delete', async () => {
          await api.deleteAccount(deleteConfirmation, deletePassword, deleteCode.trim() || undefined);
          clearUser();
        })}>Delete my account</button>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {reauthDialog}
    </section>
  );
}

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLElement>();
  const { user, updateProfile } = useAuth();
  const { notify } = useStudy();
  const [section, setSection] = useState<'profile' | 'appearance' | 'privacy' | 'account'>('profile');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const jumpTo = (id: 'profile' | 'appearance' | 'privacy' | 'account') => {
    setSection(id);
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [avatar, setAvatar] = useState<string | null>(user?.avatar ?? null);
  const [hideFromCompare, setHideFromCompare] = useState(Boolean(user?.hideFromCompare));
  const [timezone, setTimezone] = useState(user?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving && !photoBusy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving, photoBusy]);

  if (!user) return null;

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setPhotoBusy(true);
    try {
      setAvatar(await photoToDataUrl(file));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not use that photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const cleanName = displayName.trim();
    const cleanUsername = username.trim().toLowerCase();

    if (!cleanName) {
      setError('Please enter your name.');
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
      setError('Username must be 3 to 20 characters using letters, numbers, or underscores.');
      return;
    }

    setSaving(true);
    try {
      await updateProfile({
        username: cleanUsername,
        displayName: cleanName,
        avatar,
        hideFromCompare,
        timezone,
      });
      notify('Profile updated.', 'success');
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving && !photoBusy) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="profile-dialog glass-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-title"
      >
        <button
          type="button"
          className="modal-close"
          onClick={onClose}
          disabled={saving}
          aria-label="Close profile editor"
        >
          <X size={18} />
        </button>

        <h2 id="profile-title">Profile and settings</h2>
        <p className="dialog-sub">
          Change the name your friends see, your username for signing in, or add a photo.
          Appearance, privacy and account settings are below.
        </p>

        <div className="settings-jump-tabs" role="navigation" aria-label="Settings sections">
          <button type="button" className={section === 'profile' ? 'is-active' : ''} onClick={() => jumpTo('profile')}>Profile</button>
          <button type="button" className={section === 'appearance' ? 'is-active' : ''} onClick={() => jumpTo('appearance')}>Appearance</button>
          <button type="button" className={section === 'privacy' ? 'is-active' : ''} onClick={() => jumpTo('privacy')}>Privacy</button>
          <button type="button" className={section === 'account' ? 'is-active' : ''} onClick={() => jumpTo('account')}>Account</button>
        </div>

        <div id="settings-profile" className="profile-photo-row">
          <Avatar
            userId={user.id}
            name={displayName.trim() || user.displayName}
            avatar={avatar}
            size="lg"
          />
          <div className="photo-actions">
            <div className="photo-buttons">
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => fileRef.current?.click()}
                disabled={photoBusy || saving}
              >
                {photoBusy ? (
                  <LoaderCircle size={17} className="spin" aria-hidden="true" />
                ) : (
                  <Camera size={17} aria-hidden="true" />
                )}
                {avatar ? 'Change photo' : 'Add photo'}
              </button>
              {avatar && (
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => setAvatar(null)}
                  disabled={photoBusy || saving}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>
            <span className="field-hint">JPG, PNG, or WebP. Wthme crops it to a square.</span>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(event) => void handleFile(event)}
              tabIndex={-1}
            />
          </div>
        </div>

        <form onSubmit={handleSave} noValidate>
          <div className="form-field">
            <label htmlFor="profile-name">Display name</label>
            <input
              id="profile-name"
              className="text-input"
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              maxLength={32}
              autoComplete="name"
              disabled={saving}
            />
            <span className="field-hint">This is the name friends see on the board and in chat.</span>
          </div>

          <div className="form-field">
            <label htmlFor="profile-username">Username</label>
            <input
              id="profile-username"
              className="text-input"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              maxLength={20}
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="username"
              disabled={saving}
            />
            <span className="field-hint">3–20 characters. Use this username the next time you sign in.</span>
          </div>

          <div className="form-field">
            <label htmlFor="profile-timezone">Timezone</label>
            <select id="profile-timezone" className="text-input" value={timezone} onChange={(event) => setTimezone(event.target.value)} disabled={saving}>
              {Array.from(new Set([timezone, 'Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', ...((Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [])])).map((zone) => (
                <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>
              ))}
            </select>
            <span className="field-hint">Your study day, streaks and reports follow this timezone.</span>
          </div>

          <SettingSwitch
            title="Hide me from Compare"
            hint="Your focus time and tasks stay off the Compare board for other people."
            checked={hideFromCompare}
            disabled={saving}
            onChange={setHideFromCompare}
          />

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="dialog-actions">
            <button type="button" className="btn btn-soft" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-clay" disabled={saving || photoBusy}>
              {saving && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
              Save changes
            </button>
          </div>
        </form>
        <div id="settings-account">
          <AccountSettings />
        </div>

        <div className="settings-connect-strip">
          <div className="settings-connect-author">
            Published by <strong>Alok Choudhary</strong>
          </div>
          <div className="settings-connect-pills">
            <a
              className="connect-pill is-accent"
              href="https://www.linkedin.com/in/alok-choudhary-6a4296387/"
              target="_blank"
              rel="noopener noreferrer"
            >
              LinkedIn
            </a>
            <a className="connect-pill" href="mailto:alok25@iiserb.ac.in">
              alok25@iiserb.ac.in
            </a>
            <a
              className="connect-pill"
              href="https://github.com/shinmenxd/WTHme"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
