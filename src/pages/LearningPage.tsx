import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  GraduationCap,
  Link2,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';
import { AppIcon } from '../components/AppIcon';
import { ConsentCard } from '../components/ConsentCard';
import { useReauthPrompt } from '../components/ReauthPrompt';
import {
  formatDuration,
  fullDayLabel,
  plural,
  weekdayShort,
} from '../lib/format';
import type {
  ActivityEntry,
  ActivityKind,
  ActivityRange,
  ActivitySummary,
  LeaderboardRow,
  ShareInfo,
} from '../types';

const RANGE_OPTIONS: { id: ActivityRange; label: string; phrase: string }[] = [
  { id: 'week', label: 'This week', phrase: 'the last 7 days' },
  { id: 'month', label: 'This month', phrase: 'the last 30 days' },
  { id: 'all', label: 'All time', phrase: 'all time' },
];

const KIND_OPTIONS: { id: ActivityKind; label: string }[] = [
  { id: 'tool', label: 'Tool' },
  { id: 'website', label: 'Website' },
  { id: 'course', label: 'Course' },
  { id: 'book', label: 'Book' },
  { id: 'game', label: 'Game' },
  { id: 'other', label: 'Other' },
];

const KIND_LABEL: Record<ActivityKind, string> = {
  tool: 'Tool',
  website: 'Website',
  course: 'Course',
  book: 'Book',
  game: 'Gaming',
  other: 'Other',
};

const TOOL_SUGGESTIONS = [
  'VS Code',
  'GitHub',
  'ChatGPT',
  'LeetCode',
  'YouTube',
  'Notion',
  'Figma',
  'Canva',
  'Excel',
  'Google Docs',
  'Stack Overflow',
  'MDN Web Docs',
  'freeCodeCamp',
  'Coursera',
  'Udemy',
  'Khan Academy',
  'Duolingo',
];

const QUICK_MINUTES = [15, 30, 60, 120];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function localDayKey(date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function monthLabel(monthKey: string): string {
  const date = new Date(`${monthKey}-01T12:00:00`);
  if (Number.isNaN(date.getTime())) return monthKey;
  const short = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return sameYear ? short : `${short} ’${String(date.getFullYear()).slice(2)}`;
}

function barLabelFor(day: string, range: ActivityRange, index: number, total: number): string {
  if (range === 'all') return monthLabel(day);
  if (range === 'month') {
    if (index % 5 !== 0 && index !== total - 1) return '';
    return String(Number(day.slice(8)));
  }
  return weekdayShort(day);
}

function barTitleFor(day: string, range: ActivityRange, seconds: number): string {
  if (range === 'all') return `${monthLabel(day)}: ${formatDuration(seconds)}`;
  return `${fullDayLabel(day)}: ${formatDuration(seconds)}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function LearningPage() {
  const { user, updatePrivacy } = useAuth();
  const { confirmWithPassword, reauthDialog } = useReauthPrompt();
  const { notify } = useStudy();

  const [range, setRange] = useState<ActivityRange>('week');
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  const [allSummary, setAllSummary] = useState<ActivitySummary | null>(null);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [me, setMe] = useState<LeaderboardRow | null>(null);
  const [share, setShare] = useState<ShareInfo>({ shareToken: null, trackerTokenSet: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [kind, setKind] = useState<ActivityKind>('tool');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [day, setDay] = useState(() => localDayKey());
  const [saving, setSaving] = useState(false);

  const [entryBusyId, setEntryBusyId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editKind, setEditKind] = useState<ActivityKind>('tool');
  const [editName, setEditName] = useState('');
  const [editTopic, setEditTopic] = useState('');
  const [clearingAuto, setClearingAuto] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const today = localDayKey();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([api.activitySummary(range), api.activityEntries(), api.shareInfo()])
      .then(([summaryResult, entriesResult, shareResult]) => {
        if (cancelled) return;
        setSummary(summaryResult);
        setEntries(entriesResult.entries);
        setShare(shareResult);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const message = caught instanceof ApiError ? caught.message : 'Could not load your learning log.';
        setError(message);
        notify(message, 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [range, reloadKey, notify]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.activitySummary('all'), api.leaderboard('all')])
      .then(([allResult, board]) => {
        if (cancelled) return;
        setAllSummary(allResult);
        setMe(board.me ?? board.rows.find((row) => row.isMe) ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const rangeInfo = RANGE_OPTIONS.find((option) => option.id === range) ?? RANGE_OPTIONS[0];
  const shareUrl = share.shareToken ? `${window.location.origin}/share/${share.shareToken}` : '';

  const dailyBars = summary?.byDay ?? [];
  const maxDay = Math.max(1, ...dailyBars.map((item) => item.seconds));
  const maxTool = Math.max(1, ...(summary?.byName ?? []).map((item) => item.seconds));
  const topTool = summary?.byName[0] ?? null;

  const dailyLabel = `Learning time by day for ${rangeInfo.phrase}: ${dailyBars
    .filter((item) => item.seconds > 0)
    .map((item) => `${barTitleFor(item.day, range, item.seconds)}`)
    .join(', ') || 'no time logged yet'}`;

  const cvText = useMemo(() => {
    const lines: string[] = [];
    const displayName = user?.displayName ?? 'Student';
    lines.push(`${displayName} (@${user?.username ?? ''}) — learning and focus summary`);
    lines.push('');

    if (me && (me.focusSeconds > 0 || me.tasksDone > 0)) {
      lines.push(
        `Focus practice: ${me.sessions} ${plural(me.sessions, 'focus round')} (${formatDuration(
          me.focusSeconds,
        )}), ${me.tasksDone} ${plural(me.tasksDone, 'task')} completed, ${me.streak}-day streak.`,
      );
    }
    if (allSummary && allSummary.totalSeconds > 0) {
      lines.push(
        `Tracked learning: ${formatDuration(allSummary.totalSeconds)} across ${allSummary.toolsCount} ${plural(
          allSummary.toolsCount,
          'tool or website',
          'tools and websites',
        )} (auto-tracked ${formatDuration(allSummary.autoSeconds)}; self-logged ${formatDuration(
          allSummary.manualSeconds,
        )}).`,
      );
      if (allSummary.byName.length > 0) {
        lines.push(
          `Top tools: ${allSummary.byName
            .slice(0, 5)
            .map((item) => `${item.name} (${formatDuration(item.seconds)})`)
            .join(', ')}.`,
        );
      }
      if (allSummary.topics.length > 0) {
        lines.push(
          `Topics learned: ${allSummary.topics
            .slice(0, 6)
            .map((item) => `${item.topic} (${formatDuration(item.seconds)})`)
            .join(', ')}.`,
        );
      }
    }
    if (share.shareToken && shareUrl) lines.push(`Public stats: ${shareUrl}`);
    if (lines.length <= 2) {
      lines.push('No learning time logged yet. Add your first entry on Wthme.');
    }
    lines.push('');
    lines.push(`Generated by Wthme on ${new Date().toLocaleDateString()}.`);
    return lines.join('\n');
  }, [user, me, allSummary, share.shareToken, shareUrl]);

  const hasCvData = Boolean(me && (me.focusSeconds > 0 || me.tasksDone > 0)) ||
    Boolean(allSummary && allSummary.totalSeconds > 0);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanTopic = topic.trim();
    const mins = Number(minutes);

    if (!cleanName) {
      notify('Please enter the tool or website name.', 'error');
      return;
    }
    if (!cleanTopic) {
      notify('Please say what you learned.', 'error');
      return;
    }
    if (!Number.isInteger(mins) || mins < 1 || mins > 720) {
      notify('Enter a time between 1 minute and 12 hours.', 'error');
      return;
    }
    if (!day || day > today) {
      notify('You cannot log time for a future day.', 'error');
      return;
    }

    setSaving(true);
    try {
      await api.addActivity({ kind, name: cleanName, topic: cleanTopic, minutes: mins, day });
      setName('');
      setTopic('');
      setMinutes('30');
      setDay(today);
      setReloadKey((key) => key + 1);
      notify(`Added ${mins} ${plural(mins, 'minute')} on ${cleanName}.`, 'success');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not save that entry. Please try again.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleStartEdit = (entry: ActivityEntry) => {
    setEditingId(entry.id);
    setEditKind(entry.kind);
    setEditName(entry.name);
    setEditTopic(entry.topic);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
  };

  // Recorded time and day cannot be edited. Only the type, name and topic change.
  const handleEditSubmit = async (event: FormEvent<HTMLFormElement>, entry: ActivityEntry) => {
    event.preventDefault();
    const cleanName = editName.trim();
    const cleanTopic = editTopic.trim();

    if (!cleanName) {
      notify('Please enter the tool or website name.', 'error');
      return;
    }
    if (!cleanTopic) {
      notify('Please say what you learned.', 'error');
      return;
    }

    setEntryBusyId(entry.id);
    try {
      await api.updateActivity(entry.id, {
        kind: editKind,
        name: cleanName,
        topic: cleanTopic,
      });
      setEditingId(null);
      setReloadKey((key) => key + 1);
      notify(`Saved changes to ${cleanName}.`, 'success');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not save that entry. Please try again.',
        'error',
      );
    } finally {
      setEntryBusyId(null);
    }
  };

  const handleDelete = async (entry: ActivityEntry) => {
    setEntryBusyId(entry.id);
    try {
      await api.deleteActivity(entry.id);
      setReloadKey((key) => key + 1);
      notify('Entry removed.', 'info');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not remove that entry. Please try again.',
        'error',
      );
    } finally {
      setEntryBusyId(null);
    }
  };

  const autoCount = entries.filter((entry) => entry.source === 'tracker').length;

  const handleClearAuto = async () => {
    if (
      !window.confirm(
        `Remove all ${autoCount} auto-tracked ${plural(autoCount, 'entry', 'entries')}? This cannot be undone.`,
      )
    )
      return;
    setClearingAuto(true);
    try {
      const result = await api.clearAutoActivities();
      setEditingId(null);
      setReloadKey((key) => key + 1);
      notify(`Removed ${result.removed} auto-tracked ${plural(result.removed, 'entry', 'entries')}.`, 'info');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not remove the auto-tracked entries. Please try again.',
        'error',
      );
    } finally {
      setClearingAuto(false);
    }
  };

  const handleEnableShare = async () => {
    setShareBusy(true);
    try {
      const result = await confirmWithPassword('create your public stats link', (password) =>
        api.enableShare(password),
      );
      if (!result) return;
      setShare(result);
      if (result.trackerToken) setShowToken(true);
      notify('Your public stats link is ready.', 'success');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not create the link. Please try again.',
        'error',
      );
    } finally {
      setShareBusy(false);
    }
  };

  const handleDisableShare = async () => {
    if (!window.confirm('Turn off the public link? The old link will stop working.')) return;
    setShareBusy(true);
    try {
      await api.disableShare();
      setShare((current) => ({ ...current, shareToken: null, shareEnabled: false, shareExpiresAt: null }));
      notify('The public link is off now.', 'info');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not turn off the link. Please try again.',
        'error',
      );
    } finally {
      setShareBusy(false);
    }
  };

  const handleRotateToken = async () => {
    if (!window.confirm('Make a new tracker token? The old token will stop working.')) return;
    setTokenBusy(true);
    try {
      const result = await confirmWithPassword('make a new tracker token', (password) =>
        api.rotateTrackerToken(password),
      );
      if (!result) return;
      setShare((current) => ({
        ...current,
        trackerToken: result.trackerToken,
        trackerTokenSet: true,
      }));
      setShowToken(true);
      notify('A new tracker token is ready. Copy it now — it is shown only once.', 'success');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not make a new token. Please try again.',
        'error',
      );
    } finally {
      setTokenBusy(false);
    }
  };

  const handleRevokeToken = async () => {
    if (!window.confirm('Turn off the tracker token? Both trackers stop adding time until you make a new token.')) {
      return;
    }
    setTokenBusy(true);
    try {
      await api.revokeTrackerToken();
      setShare((current) => ({ ...current, trackerToken: null, trackerTokenSet: false }));
      setShowToken(false);
      notify('The tracker token is off now.', 'info');
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not turn off the token. Please try again.',
        'error',
      );
    } finally {
      setTokenBusy(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopied(key);
    } else {
      notify('Could not copy. Select the text and copy it by hand.', 'error');
    }
  };

  const handleDownloadCv = () => {
    const blob = new Blob([cvText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wthme-cv-${user?.username ?? 'summary'}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Learning</h1>
          <p className="page-sub">
            Log time on tools and websites, note what you learned, then share your stats or use them
            on your CV.
          </p>
        </div>
        <div className="range-tabs" aria-label="Time range">
          {RANGE_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={range === option.id}
              onClick={() => setRange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <section className="learn-stats" aria-label="Learning summary">
        <div className="learn-stat card glass-card">
          <span className="learn-stat-label">Learning time</span>
          <strong>{loading && !summary ? '…' : formatDuration(summary?.totalSeconds ?? 0)}</strong>
          <span className="learn-stat-sub">{rangeInfo.phrase}</span>
          {(summary?.autoSeconds ?? 0) + (summary?.manualSeconds ?? 0) > 0 && (
            <span className="learn-stat-sub learn-source-split">
              Auto-tracked {formatDuration(summary?.autoSeconds ?? 0)} · Self-logged{' '}
              {formatDuration(summary?.manualSeconds ?? 0)}
            </span>
          )}
        </div>
        <div className="learn-stat card glass-card">
          <span className="learn-stat-label">Top tool or site</span>
          <strong className="learn-stat-name">{topTool ? topTool.name : '—'}</strong>
          <span className="learn-stat-sub">
            {topTool ? formatDuration(topTool.seconds) : 'Log your first entry'}
          </span>
        </div>
        <div className="learn-stat card glass-card">
          <span className="learn-stat-label">Tools and sites</span>
          <strong>{summary?.toolsCount ?? 0}</strong>
          <span className="learn-stat-sub">{summary?.entries ?? 0} {plural(summary?.entries ?? 0, 'entry', 'entries')}</span>
        </div>
        <div className="learn-stat card glass-card">
          <span className="learn-stat-label">Topics learned</span>
          <strong>{summary?.topicsCount ?? 0}</strong>
          <span className="learn-stat-sub">what you wrote down</span>
        </div>
      </section>

      <div className="learn-layout">
        <div className="learn-main">
          <section className="card glass-card learn-form-card" aria-labelledby="log-form-heading">
            <div className="card-head">
              <h2 id="log-form-heading">Log learning time</h2>
              <span className="head-note">One tool or website at a time</span>
            </div>

            <form className="learn-form" onSubmit={handleSubmit} noValidate>
              <div className="form-field">
                <label htmlFor="learn-kind">Type</label>
                <select
                  id="learn-kind"
                  className="text-input learn-select"
                  value={kind}
                  onChange={(event) => setKind(event.target.value as ActivityKind)}
                  disabled={saving}
                >
                  {KIND_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="learn-name">Tool or website</label>
                <input
                  id="learn-name"
                  className="text-input"
                  type="text"
                  list="learn-name-options"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. VS Code, YouTube, LeetCode"
                  maxLength={40}
                  disabled={saving}
                />
                <datalist id="learn-name-options">
                  {TOOL_SUGGESTIONS.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </div>

              <div className="form-field learn-field-wide">
                <label htmlFor="learn-topic">What did you learn?</label>
                <input
                  id="learn-topic"
                  className="text-input"
                  type="text"
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  placeholder="e.g. React hooks, SQL joins, English speaking"
                  maxLength={120}
                  disabled={saving}
                />
              </div>

              <div className="form-field">
                <label htmlFor="learn-minutes">How long (minutes)</label>
                <input
                  id="learn-minutes"
                  className="text-input"
                  type="number"
                  min={1}
                  max={720}
                  step={1}
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                  disabled={saving}
                />
                <div className="learn-quick">
                  {QUICK_MINUTES.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`learn-quick-chip${Number(minutes) === value ? ' is-active' : ''}`}
                      onClick={() => setMinutes(String(value))}
                      disabled={saving}
                    >
                      {value < 60 ? `${value}m` : `${value / 60}h`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="learn-day">Day</label>
                <input
                  id="learn-day"
                  className="text-input"
                  type="date"
                  value={day}
                  max={today}
                  onChange={(event) => setDay(event.target.value)}
                  disabled={saving}
                />
              </div>

              <div className="learn-form-actions learn-field-wide">
                <button type="submit" className="btn btn-clay learn-submit" disabled={saving}>
                  {saving ? (
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  ) : (
                    <Plus size={18} aria-hidden="true" />
                  )}
                  {saving ? 'Saving…' : 'Add to log'}
                </button>
                <p className="learn-form-note">
                  The PC tracker or browser helper can add time for you. See the tracker card on the right.
                </p>
              </div>
            </form>
          </section>

          <section className="card glass-card learn-daily-card" aria-labelledby="learn-daily-heading">
            <div className="card-head">
              <h2 id="learn-daily-heading">Learning time by day</h2>
              <span className="head-note">{rangeInfo.label}</span>
            </div>

            {loading && !summary ? (
              <div className="chart-loading">
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                <span>Loading graph…</span>
              </div>
            ) : dailyBars.every((item) => item.seconds === 0) ? (
              <div className="empty-state chart-empty">
                <span className="empty-icon" aria-hidden="true">
                  <BookOpen size={21} />
                </span>
                <div>
                  <strong>No time logged yet</strong>
                  <p>Add an entry above and this graph starts to grow.</p>
                </div>
              </div>
            ) : (
              <div className="bar-chart learn-daily-bars" role="img" aria-label={dailyLabel}>
                {dailyBars.map((item, index) => {
                  const height =
                    item.seconds > 0 ? Math.max(8, Math.round((item.seconds / maxDay) * 132)) : 0;
                  const isToday = range !== 'all' && item.day === today;
                  const showValue = range !== 'month' && item.seconds > 0;
                  return (
                    <div
                      key={item.day}
                      className={`bar-col${isToday ? ' is-today' : ''}`}
                      title={barTitleFor(item.day, range, item.seconds)}
                    >
                      <div className="bar-track">
                        <span className="bar-value">{showValue ? formatDuration(item.seconds) : ''}</span>
                        <span className="bar-fill" style={{ height: `${height}px` }} />
                      </div>
                      <span className="bar-label">{barLabelFor(item.day, range, index, dailyBars.length)}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="chart-note">
              {range === 'month'
                ? 'Each bar is one day of the last 30 days. Day numbers show along the bottom.'
                : range === 'all'
                  ? 'Each bar is one month of logged learning time.'
                  : 'Each bar is one day. Today is orange.'}
            </p>
          </section>

          <div className="learn-split">
            <section className="card glass-card learn-tools-card" aria-labelledby="learn-tools-heading">
              <div className="card-head">
                <h2 id="learn-tools-heading">Time by tool and website</h2>
                <span className="head-note">{rangeInfo.label}</span>
              </div>
              {summary && summary.totalSeconds > 0 && (
                <p className="learn-source-split">
                  Auto-tracked {formatDuration(summary.autoSeconds)} · Self-logged{' '}
                  {formatDuration(summary.manualSeconds)}
                </p>
              )}

              {loading && !summary ? (
                <div className="chart-loading">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  <span>Loading…</span>
                </div>
              ) : !summary || summary.byName.length === 0 ? (
                <div className="empty-state chart-empty">
                  <span className="empty-icon" aria-hidden="true">
                    <Wrench size={21} />
                  </span>
                  <div>
                    <strong>Nothing to compare yet</strong>
                    <p>Your top tools and websites will show here with bars.</p>
                  </div>
                </div>
              ) : (
                <ul className="learn-bars">
                  {summary.byName.map((item) => (
                    <li key={item.name}>
                      <div className="learn-bar-head">
                        <span className="learn-bar-name">
                          <AppIcon name={item.name} size={22} />
                          {item.name}
                          <em>{KIND_LABEL[item.kind]}</em>
                        </span>
                        <strong>{formatDuration(item.seconds)}</strong>
                      </div>
                      <div className="learn-bar-track" aria-hidden="true">
                        <span
                          style={{
                            transform: `scaleX(${Math.max(0.04, item.seconds / maxTool)})`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card glass-card learn-topics-card" aria-labelledby="learn-topics-heading">
              <div className="card-head">
                <h2 id="learn-topics-heading">What you learned</h2>
                <span className="head-note">Top topics</span>
              </div>

              {loading && !summary ? (
                <div className="chart-loading">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  <span>Loading…</span>
                </div>
              ) : !summary || summary.topics.length === 0 ? (
                <div className="empty-state chart-empty">
                  <span className="empty-icon" aria-hidden="true">
                    <GraduationCap size={21} />
                  </span>
                  <div>
                    <strong>No topics yet</strong>
                    <p>Write what you learned in each entry. It will show up here.</p>
                  </div>
                </div>
              ) : (
                <ul className="learn-topics">
                  {summary.topics.map((item) => (
                    <li key={item.topic}>
                      <span className="learn-topic-icon" aria-hidden="true">
                        <GraduationCap size={15} />
                      </span>
                      <span className="learn-topic-text">
                        <strong>{item.topic}</strong>
                        <small>
                          {item.entries} {plural(item.entries, 'entry', 'entries')}
                        </small>
                      </span>
                      <span className="learn-topic-time">{formatDuration(item.seconds)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="learn-topic-foot">
                <span>Top topic share</span>
                <strong>
                  {summary && summary.totalSeconds > 0 && summary.topics[0]
                    ? `${Math.round((summary.topics[0].seconds / summary.totalSeconds) * 100)}%`
                    : '0%'}
                </strong>
              </div>
              <div className="learn-bar-track" aria-hidden="true">
                <span
                  style={{
                    width: `${
                      summary && summary.totalSeconds > 0 && summary.topics[0]
                        ? Math.max(4, Math.round((summary.topics[0].seconds / summary.totalSeconds) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
            </section>
          </div>

          <section className="card glass-card learn-entries-card" aria-labelledby="learn-entries-heading">
            <div className="card-head">
              <h2 id="learn-entries-heading">Recent entries</h2>
              <span className="head-note learn-entries-head-note">
                {entries.length} shown
                {autoCount > 0 && (
                  <button
                    type="button"
                    className="learn-text-btn learn-clear-auto"
                    onClick={() => void handleClearAuto()}
                    disabled={clearingAuto}
                  >
                    {clearingAuto ? 'Removing…' : `Remove all ${autoCount} auto entries`}
                  </button>
                )}
              </span>
            </div>

            {loading && entries.length === 0 ? (
              <div className="chart-loading">
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                <span>Loading your log…</span>
              </div>
            ) : error && entries.length === 0 ? (
              <div className="board-error" role="alert">
                <p>{error}</p>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  Try again
                </button>
              </div>
            ) : entries.length === 0 ? (
              <div className="empty-state chart-empty">
                <span className="empty-icon" aria-hidden="true">
                  <Clock size={21} />
                </span>
                <div>
                  <strong>Your log is empty</strong>
                  <p>Add time on a tool or website above. Each entry is saved here.</p>
                </div>
              </div>
            ) : (
              <ul className="learn-entries">
                {entries.map((entry) => {
                  if (editingId === entry.id) {
                    const busy = entryBusyId === entry.id;
                    return (
                      <li key={entry.id} className="learn-entry is-editing">
                        <form
                          className="learn-entry-edit"
                          onSubmit={(event) => void handleEditSubmit(event, entry)}
                          noValidate
                        >
                          <div className="learn-entry-edit-grid">
                            <div className="form-field">
                              <label htmlFor={`edit-kind-${entry.id}`}>Type</label>
                              <select
                                id={`edit-kind-${entry.id}`}
                                className="text-input learn-select"
                                value={editKind}
                                onChange={(event) => setEditKind(event.target.value as ActivityKind)}
                                disabled={busy}
                              >
                                {KIND_OPTIONS.map((option) => (
                                  <option key={option.id} value={option.id}>
                                    {option.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="form-field">
                              <label htmlFor={`edit-name-${entry.id}`}>Tool or website</label>
                              <input
                                id={`edit-name-${entry.id}`}
                                className="text-input"
                                type="text"
                                list="learn-name-options"
                                value={editName}
                                onChange={(event) => setEditName(event.target.value)}
                                maxLength={40}
                                disabled={busy}
                              />
                            </div>

                            <div className="form-field learn-entry-edit-wide">
                              <label htmlFor={`edit-topic-${entry.id}`}>What did you learn?</label>
                              <input
                                id={`edit-topic-${entry.id}`}
                                className="text-input"
                                type="text"
                                value={editTopic}
                                onChange={(event) => setEditTopic(event.target.value)}
                                maxLength={120}
                                disabled={busy}
                              />
                            </div>

                          </div>
                          <p className="learn-immutable-note">
                            Recorded: {formatDuration(entry.seconds)} on {fullDayLabel(entry.day)}.
                            Time and day cannot be changed. To fix them, delete this entry and add it
                            again.
                          </p>

                          <div className="learn-entry-edit-actions">
                            <button type="submit" className="btn btn-clay" disabled={busy}>
                              {busy ? (
                                <LoaderCircle size={17} className="spin" aria-hidden="true" />
                              ) : (
                                <Check size={17} aria-hidden="true" />
                              )}
                              {busy ? 'Saving…' : 'Save changes'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-soft"
                              onClick={handleCancelEdit}
                              disabled={busy}
                            >
                              <X size={17} aria-hidden="true" />
                              Cancel
                            </button>
                          </div>
                        </form>
                      </li>
                    );
                  }

                  return (
                    <li key={entry.id} className="learn-entry">
                      <AppIcon name={entry.name} size={34} className="learn-entry-app-icon" />
                      <div className="learn-entry-main">
                        <div className="learn-entry-title">
                          <strong>{entry.name}</strong>
                          <span className="learn-kind-tag">{KIND_LABEL[entry.kind]}</span>
                          {entry.source === 'tracker' && <span className="learn-kind-tag is-auto">Auto</span>}
                        </div>
                        <p className="learn-entry-topic">{entry.topic}</p>
                        <span className="learn-entry-meta">
                          {fullDayLabel(entry.day)} · {formatDuration(entry.seconds)}
                        </span>
                      </div>
                      <div className="learn-entry-actions">
                        <button
                          type="button"
                          className="icon-btn learn-entry-edit-btn"
                          onClick={() => handleStartEdit(entry)}
                          disabled={entryBusyId === entry.id}
                          aria-label={`Edit ${entry.name} entry`}
                          title="Edit entry"
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn learn-entry-delete"
                          onClick={() => void handleDelete(entry)}
                          disabled={entryBusyId === entry.id}
                          aria-label={`Remove ${entry.name} entry`}
                          title="Remove entry"
                        >
                          {entryBusyId === entry.id ? (
                            <LoaderCircle size={16} className="spin" />
                          ) : (
                            <Trash2 size={16} />
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className="learn-side">
          <section className="card glass-card learn-share-card" aria-labelledby="learn-share-heading">
            <div className="learn-side-head">
              <span className="hero-icon" aria-hidden="true">
                <Share2 size={20} />
              </span>
              <div>
                <h2 id="learn-share-heading">Share your stats</h2>
                <p>Send one public link. Anyone can see your learning and focus numbers, but not your chats or tasks list.</p>
              </div>
            </div>

            {share.shareToken ? (
              <>
                <div className="learn-link-box">
                  <Link2 size={16} aria-hidden="true" />
                  <span title={shareUrl}>{shareUrl}</span>
                </div>
                <div className="learn-actions">
                  <button
                    type="button"
                    className="btn btn-clay"
                    onClick={() => void handleCopy(shareUrl, 'share')}
                  >
                    {copied === 'share' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                    {copied === 'share' ? 'Copied' : 'Copy link'}
                  </button>
                  <a className="btn btn-soft" href={`/share/${share.shareToken}`} target="_blank" rel="noreferrer">
                    <ExternalLink size={17} aria-hidden="true" />
                    Open page
                  </a>
                </div>
                <button
                  type="button"
                  className="learn-text-btn"
                  onClick={() => void handleDisableShare()}
                  disabled={shareBusy}
                >
                  {shareBusy ? 'Working…' : 'Turn off public link'}
                </button>
              </>
            ) : share.shareEnabled ? (
              <>
                <p className="learn-share-copy">
                  Your public link is on. For safety it is only shown once, when it is made
                  {share.shareExpiresAt
                    ? `, and it works until ${new Date(share.shareExpiresAt).toLocaleDateString()}`
                    : ''}
                  . Making a new link stops the old one.
                </p>
                <button
                  type="button"
                  className="btn btn-clay learn-wide-btn"
                  onClick={() => void handleEnableShare()}
                  disabled={shareBusy}
                >
                  {shareBusy ? 'Making link…' : 'Make a new public link'}
                </button>
                <button
                  type="button"
                  className="learn-text-btn"
                  onClick={() => void handleDisableShare()}
                  disabled={shareBusy}
                >
                  Turn off public link
                </button>
              </>
            ) : (
              <>
                <p className="learn-share-copy">
                  The link is off now. Turn it on to get a link you can send to friends, teachers, or
                  put on your CV.
                </p>
                <button
                  type="button"
                  className="btn btn-clay learn-wide-btn"
                  onClick={() => void handleEnableShare()}
                  disabled={shareBusy}
                >
                  {shareBusy ? (
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  ) : (
                    <Share2 size={18} aria-hidden="true" />
                  )}
                  {shareBusy ? 'Making link…' : 'Create public link'}
                </button>
              </>
            )}
          </section>

          <section className="card glass-card learn-cv-card" aria-labelledby="learn-cv-heading">
            <div className="learn-side-head">
              <span className="hero-icon" aria-hidden="true">
                <Briefcase size={20} />
              </span>
              <div>
                <h2 id="learn-cv-heading">Use it on your CV</h2>
                <p>Copy this short summary or download it as a text file. Edit it before you add it to your CV.</p>
              </div>
            </div>

            <pre className="learn-cv-box">{cvText}</pre>

            <div className="learn-actions">
              <button
                type="button"
                className="btn btn-clay"
                onClick={() => void handleCopy(cvText, 'cv')}
                disabled={!hasCvData}
              >
                {copied === 'cv' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                {copied === 'cv' ? 'Copied' : 'Copy CV text'}
              </button>
              <button
                type="button"
                className="btn btn-soft"
                onClick={handleDownloadCv}
                disabled={!hasCvData}
              >
                <Download size={17} aria-hidden="true" />
                Download
              </button>
            </div>
            {!hasCvData && (
              <p className="chart-note">
                Log some learning time or finish a focus round. Then this summary fills in.
              </p>
            )}
          </section>

          {user?.autoTracking == null && <ConsentCard kind="autoTracking" />}

          <section className="card glass-card learn-tracker-card" aria-labelledby="learn-tracker-heading">
            <div className="learn-side-head">
              <span className="hero-icon" aria-hidden="true">
                <Globe size={20} />
              </span>
              <div>
                <h2 id="learn-tracker-heading">Track time by itself</h2>
                <p>
                  Use the PC tracker from the <code>pc-tracker</code> folder to log the app or
                  browser tab you use now. Use the browser helper from the{' '}
                  <code>tracker-extension</code> folder to log websites in Chrome or Edge. Paste
                  this token in either one.
                </p>
              </div>
            </div>

            {user?.autoTracking !== true ? (
              <>
                <p className="learn-share-copy">
                  {user?.autoTracking == null
                    ? 'Auto-tracking stays off until you allow it above. Until then the trackers cannot add time and no token can be made.'
                    : 'Auto-tracking is off, so the PC tracker and browser helper cannot add time to your log.'}
                  {share.trackerTokenSet &&
                    ' Your existing token is kept, but entries are paused while this is off.'}
                </p>
                {user?.autoTracking === false && (
                  <button
                    type="button"
                    className="btn btn-clay learn-wide-btn"
                    onClick={() =>
                      void updatePrivacy({ autoTracking: true })
                        .then(() => notify('Auto-tracking is on.', 'success'))
                        .catch((caught: unknown) =>
                          notify(
                            caught instanceof ApiError
                              ? caught.message
                              : 'Could not turn on auto-tracking. Please try again.',
                            'error',
                          ),
                        )
                    }
                  >
                    Allow auto-tracking
                  </button>
                )}
              </>
            ) : share.trackerToken ? (
              <>
                <div className="learn-link-box learn-token-box">
                  <code>{showToken ? share.trackerToken : '•'.repeat(28)}</code>
                  <button
                    type="button"
                    className="learn-eye-btn"
                    onClick={() => setShowToken((value) => !value)}
                    aria-label={showToken ? 'Hide tracker token' : 'Show tracker token'}
                    title={showToken ? 'Hide token' : 'Show token'}
                  >
                    {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <p className="chart-note learn-token-once">
                  Copy this token now. It is shown only once and the server keeps only a hash of it.
                </p>
                <div className="learn-actions">
                  <button
                    type="button"
                    className="btn btn-clay"
                    onClick={() => void handleCopy(share.trackerToken ?? '', 'token')}
                  >
                    {copied === 'token' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                    {copied === 'token' ? 'Copied' : 'Copy token'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft"
                    onClick={() => void handleRotateToken()}
                    disabled={tokenBusy}
                  >
                    <RefreshCw size={17} className={tokenBusy ? 'spin' : undefined} aria-hidden="true" />
                    New token
                  </button>
                </div>
                <button
                  type="button"
                  className="learn-text-btn"
                  onClick={() => void handleRevokeToken()}
                  disabled={tokenBusy}
                >
                  Turn off token
                </button>
                <p className="chart-note">
                  Keep the token private. It only lets the trackers add entries to your log. You can
                  edit or delete any auto entry at any time.
                </p>
              </>
            ) : share.trackerTokenSet ? (
              <>
                <div className="learn-link-box learn-token-box">
                  <code>{'•'.repeat(28)}</code>
                </div>
                <p className="learn-share-copy">
                  A tracker token is active. For your safety it is not shown again after you leave
                  this page. Make a new token if you lost it.
                </p>
                <div className="learn-actions">
                  <button
                    type="button"
                    className="btn btn-clay"
                    onClick={() => void handleRotateToken()}
                    disabled={tokenBusy}
                  >
                    <RefreshCw size={17} className={tokenBusy ? 'spin' : undefined} aria-hidden="true" />
                    New token
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft"
                    onClick={() => void handleRevokeToken()}
                    disabled={tokenBusy}
                  >
                    Turn off token
                  </button>
                </div>
                <p className="chart-note">
                  A new token stops the old one at once. Both trackers then need the new token.
                </p>
              </>
            ) : (
              <>
                <p className="learn-share-copy">
                  The tracker token is off. Make one to let the PC tracker or browser helper add
                  time for you.
                </p>
                <button
                  type="button"
                  className="btn btn-soft learn-wide-btn"
                  onClick={() => void handleRotateToken()}
                  disabled={tokenBusy}
                >
                  {tokenBusy ? (
                    <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  ) : (
                    <Link2 size={18} aria-hidden="true" />
                  )}
                  {tokenBusy ? 'Working…' : 'Get my tracker token'}
                </button>
              </>
            )}
          </section>
        </aside>
      </div>
      {reauthDialog}
    </>
  );
}
