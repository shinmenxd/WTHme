import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Camera, LoaderCircle, Trash2, X } from 'lucide-react';
import { ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';
import { Avatar } from './Avatar';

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

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { user, updateProfile } = useAuth();
  const { notify } = useStudy();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [avatar, setAvatar] = useState<string | null>(user?.avatar ?? null);
  const [hideFromCompare, setHideFromCompare] = useState(Boolean(user?.hideFromCompare));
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
      </section>
    </div>
  );
}
