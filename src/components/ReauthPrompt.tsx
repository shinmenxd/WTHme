import { useDialogFocus } from '../lib/useDialogFocus';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { ApiError, api } from '../api';
import { useAuth } from '../context/AuthContext';

/**
 * Password prompt for sensitive account actions (email change, share and
 * tracker tokens, data export, revoking sessions). The server requires the
 * current password for these, so a stolen or unattended session alone
 * cannot take the account over.
 *
 * Usage:
 *   const { confirmWithPassword, reauthDialog } = useReauthPrompt();
 *   const result = await confirmWithPassword('download your data', (password) =>
 *     api.exportAccount(password),
 *   );
 *   if (!result) return; // user cancelled
 *   ...and render {reauthDialog} somewhere in the page.
 *
 * A wrong password keeps the dialog open with an inline error so the user
 * can retry; any other failure closes it and rejects, so the caller's
 * existing error handling (toast / form error) still applies.
 *
 * Accounts created through Google/GitHub/Discord may have no password yet.
 * Those users are asked to set one first (the same set-password call the
 * settings page uses), and the action then continues with it.
 */

type PendingAction<T> = {
  /** Sentence fragment, e.g. "download your data". */
  actionLabel: string;
  run: (currentPassword: string) => Promise<T>;
  resolve: (value: T | null) => void;
  reject: (error: unknown) => void;
};

export function useReauthPrompt() {
  const { user, refreshUser } = useAuth();
  const [pending, setPending] = useState<PendingAction<unknown> | null>(null);
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmationCode, setConfirmationCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useDialogFocus<HTMLElement>(Boolean(pending), 'input');

  const hasPassword = user?.hasPassword !== false;

  const confirmWithPassword = useCallback(
    <T,>(actionLabel: string, run: (currentPassword: string) => Promise<T>): Promise<T | null> =>
      new Promise<T | null>((resolve, reject) => {
        setPassword('');
        setNewPassword('');
        setConfirmationCode('');
        setCodeSent(false);
        setError(null);
        setBusy(false);
        setPending({
          actionLabel,
          run: run as (currentPassword: string) => Promise<unknown>,
          resolve: resolve as (value: unknown) => void,
          reject,
        });
      }),
    [],
  );

  const close = useCallback(() => {
    setPending(null);
    setPassword('');
    setNewPassword('');
    setConfirmationCode('');
    setCodeSent(false);
    setError(null);
    setBusy(false);
  }, []);

  const cancel = useCallback(() => {
    if (busy) return;
    pending?.resolve(null);
    close();
  }, [busy, pending, close]);

  useEffect(() => {
    if (!pending) return;
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, cancel]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pending || busy) return;

    let currentPassword = password;
    if (!hasPassword) {
      if (newPassword.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      currentPassword = newPassword;
    } else if (!password) {
      setError('Enter your current password to continue.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (!hasPassword) {
        // OAuth-only account: setting the first password needs the code
        // emailed to the verified address, so a stolen session alone
        // cannot mint the credential that satisfies re-auth.
        if (!codeSent) {
          try {
            await api.requestAccountConfirmation('set-password');
          } catch (caught) {
            if (!(caught instanceof ApiError && caught.code === 'confirmation_required')) throw caught;
          }
          setCodeSent(true);
          setError('We sent a confirmation code to your verified email. Enter it below to continue.');
          setBusy(false);
          return;
        }
        if (!confirmationCode.trim()) {
          setError('Enter the confirmation code from your email.');
          setBusy(false);
          return;
        }
        await api.changePassword('', newPassword, confirmationCode.trim());
        await refreshUser();
      }
      const result = await pending.run(currentPassword);
      pending.resolve(result);
      close();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'reauth_required') {
        // Wrong password: stay open so they can try again.
        setError(
          hasPassword
            ? 'Current password is not correct. Please try again.'
            : 'That password was just set, but the check failed. Please try again.',
        );
        setBusy(false);
        inputRef.current?.select();
        return;
      }
      pending.reject(caught);
      close();
    }
  };

  const reauthDialog = pending ? (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <section
        ref={dialogRef}
        className="profile-dialog glass-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reauth-title"
      >
        <button
          type="button"
          className="modal-close"
          onClick={cancel}
          disabled={busy}
          aria-label="Cancel"
        >
          <X size={18} />
        </button>

        <h2 id="reauth-title">Confirm it&rsquo;s you</h2>
        <p className="dialog-sub">
          {hasPassword
            ? `Enter your current password to ${pending.actionLabel}. This keeps your account safe if someone else is using your signed-in session.`
            : `Your account does not have a password yet. Set one to ${pending.actionLabel} — for safety we will email a confirmation code to your verified address first.`}
        </p>

        <form onSubmit={(event) => void handleSubmit(event)} noValidate>
          <div className="form-field">
            <label htmlFor="reauth-password">
              {hasPassword ? 'Current password' : 'New password'}
            </label>
            <input
              id="reauth-password"
              ref={inputRef}
              className="text-input"
              type="password"
              value={hasPassword ? password : newPassword}
              onChange={(event) =>
                hasPassword ? setPassword(event.target.value) : setNewPassword(event.target.value)
              }
              placeholder={hasPassword ? 'Current password' : 'At least 8 characters'}
              autoComplete={hasPassword ? 'current-password' : 'new-password'}
              disabled={busy}
            />
          </div>

          {!hasPassword && codeSent && (
            <div className="form-field">
              <label htmlFor="reauth-code">Confirmation code from your email</label>
              <input
                id="reauth-code"
                className="text-input"
                value={confirmationCode}
                onChange={(event) => setConfirmationCode(event.target.value)}
                placeholder="Code from your email"
                autoComplete="one-time-code"
                disabled={busy}
              />
            </div>
          )}

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="dialog-actions">
            <button type="button" className="btn btn-soft" onClick={cancel} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-clay"
              disabled={busy || (hasPassword ? !password : newPassword.length < 8)}
            >
              {busy && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
              {hasPassword ? 'Confirm' : codeSent ? 'Set password and continue' : 'Email me a code'}
            </button>
          </div>
        </form>
      </section>
    </div>
  ) : null;

  return { confirmWithPassword, reauthDialog };
}
