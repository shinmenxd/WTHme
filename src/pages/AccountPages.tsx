import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { ApiError, api } from '../api';
import { Brand } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import type { AdminReport } from '../types';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setChecking(false);
      return;
    }
    api
      .resetPasswordStatus(token)
      .then((result) => {
        if (!cancelled) setValid(result.valid);
      })
      .catch(() => {
        if (!cancelled) setValid(false);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('The passwords do not match.');
    setSaving(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reset your password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="legal-page">
      <header className="legal-head">
        <Link to="/" aria-label="Wthme home"><Brand /></Link>
      </header>
      <section className="card legal-card account-card">
        <h1>Reset your password</h1>
        {checking ? (
          <p><LoaderCircle size={18} className="spin" /> Checking your reset link…</p>
        ) : done ? (
          <>
            <p>Your password has been changed and other sessions were signed out.</p>
            <Link className="btn btn-clay" to="/">Sign in</Link>
          </>
        ) : !valid ? (
          <>
            <p>This reset link is invalid or has expired. Request a new one from the sign-in page.</p>
            <Link className="btn btn-clay" to="/">Back to sign in</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="form-field">
              <label htmlFor="new-password">New password</label>
              <input id="new-password" className="text-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" maxLength={128} />
            </div>
            <div className="form-field">
              <label htmlFor="confirm-password">Confirm password</label>
              <input id="confirm-password" className="text-input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={128} />
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn btn-clay" type="submit" disabled={saving}>
              {saving && <LoaderCircle size={17} className="spin" />} Change password
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

export function InvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Joining is an explicit click, never automatic on page load: link
  // scanners and accidental opens must not join rooms for the user.
  const join = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.acceptRoomInvite(token);
      navigate(`/rooms/${result.room.id}`, { replace: true });
    } catch (caught: unknown) {
      setError(caught instanceof ApiError ? caught.message : 'This invite could not be opened.');
      setBusy(false);
    }
  };

  return (
    <section className="card room-loading-card">
      {error ? (
        <>
          <h1>Invite not available</h1>
          <p>{error}</p>
          <Link className="btn btn-moss" to="/rooms">Back to rooms</Link>
        </>
      ) : (
        <>
          <h1>Join this study room?</h1>
          <p>Someone shared a room invite with you. Join only if you were expecting it.</p>
          <div className="dialog-actions">
            <Link className="btn btn-soft" to="/rooms">Not now</Link>
            <button type="button" className="btn btn-clay" disabled={busy} onClick={() => void join()}>
              {busy && <LoaderCircle size={17} className="spin" />} Join room
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const ACTIONS: Record<string, string> = {
  dismiss: 'Dismiss',
  resolve: 'Mark resolved',
  delete_message: 'Delete message',
  suspend_user: 'Suspend user',
  ban_from_room: 'Ban from room',
  remove_from_room: 'Remove from room',
};

export function AdminPage() {
  const { user } = useAuth();
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [status, setStatus] = useState<'open' | 'actioned' | 'dismissed'>('open');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = async (nextStatus = status) => {
    setError(null);
    try {
      const result = await api.adminReports(nextStatus);
      setReports(result.reports);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load reports.');
    }
  };

  useEffect(() => {
    void load(status);
    // load is intentionally re-created with the selected status.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  if (!user?.isAdmin) return <section className="card"><h1>Reports</h1><p>Admin access is required.</p></section>;

  const act = async (report: AdminReport, action: string) => {
    setBusy(report.id);
    setError(null);
    try {
      await api.adminReportAction(report.id, action);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update that report.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="page-sub">Review reports from rooms, messages and profiles.</p>
        </div>
        <label className="inline-select">
          Status
          <select className="text-input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="open">Open</option>
            <option value="actioned">Actioned</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </label>
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {reports.length === 0 ? (
        <section className="card empty-board"><h2>No {status} reports</h2></section>
      ) : (
        <div className="report-list">
          {reports.map((report) => (
            <article className="card report-card" key={report.id}>
              <div>
                <h2>{report.targetType} #{report.targetId}</h2>
                <p>{report.reason} · reported by {report.reporterName ?? 'a deleted account'} · {new Date(report.createdAt).toLocaleString()}</p>
                {report.details && <p>{report.details}</p>}
                {report.resolution && <p>Resolution: {report.resolution}</p>}
              </div>
              {report.status === 'open' && (
                <div className="report-actions">
                  {Object.entries(ACTIONS)
                    .filter(([action]) =>
                      action === 'dismiss' || action === 'resolve' ||
                      (action === 'delete_message' && report.targetType === 'message') ||
                      (action === 'suspend_user' && report.targetType !== 'room') ||
                      ((action === 'ban_from_room' || action === 'remove_from_room') && report.targetType === 'message'),
                    )
                    .map(([action, label]) => (
                      <button key={action} className="btn btn-soft btn-small" disabled={busy === report.id} onClick={() => void act(report, action)}>
                        {label}
                      </button>
                    ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
