import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Camera, LoaderCircle, Trash2, X } from 'lucide-react';
import { ApiError, api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';
import { Avatar } from './Avatar';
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


function AccountSettings() {
  const { user, refreshUser, clearUser } = useAuth();
  const { notify } = useStudy();
  const [email, setEmail] = useState(user?.email ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [deletePassword, setDeletePassword] = useState('');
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
      <h3 id="account-settings-title">Account and privacy</h3>

      <div className="account-block">
        <label htmlFor="account-email">Email for recovery</label>
        <div className="account-inline">
          <input id="account-email" className="text-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || !email.trim()} onClick={() => void run('email', async () => {
            const result = await api.setAccountEmail(email.trim());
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
        <label htmlFor="current-password">Change password</label>
        <div className="account-grid">
          <input id="current-password" className="text-input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" autoComplete="current-password" />
          <input className="text-input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" autoComplete="new-password" aria-label="New password" />
        </div>
        <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || newPassword.length < 8} onClick={() => void run('password', async () => {
          await api.changePassword(currentPassword, newPassword);
          setCurrentPassword('');
          setNewPassword('');
          await loadSessions();
          notify('Password changed. Other sessions were signed out.', 'success');
        })}>Change password</button>
      </div>

      <div className="account-block">
        <div className="account-block-head">
          <strong>Active sessions</strong>
          <button type="button" className="btn btn-soft btn-small" disabled={busy !== null || sessions.length <= 1} onClick={() => void run('sessions', async () => {
            await api.revokeOtherSessions();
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
                    await api.revokeSession(session.id);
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
          const blob = await api.exportAccount();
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
          <input className="text-input" type="password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password for account deletion" />
        </div>
        <button type="button" className="btn btn-danger btn-small" disabled={busy !== null || deleteConfirmation !== user.username} onClick={() => void run('delete', async () => {
          await api.deleteAccount(deleteConfirmation, deletePassword);
          clearUser();
        })}>Delete my account</button>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { user, updateProfile } = useAuth();
  const { notify } = useStudy();
  const fileRef = useRef<HTMLInputElement | null>(null);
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

        <h2 id="profile-title">Edit your profile</h2>
        <p className="dialog-sub">
          Change the name your friends see, your username for signing in, or add a photo.
        </p>

        <div className="profile-photo-row">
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

          <label className="profile-check">
            <input
              type="checkbox"
              checked={hideFromCompare}
              onChange={(event) => setHideFromCompare(event.target.checked)}
              disabled={saving}
            />
            <span>
              <strong>Hide me from Compare</strong>
              <small>Your focus time and tasks stay off the Compare board for other people.</small>
            </span>
          </label>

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
        <AccountSettings />
      </section>
    </div>
  );
}
