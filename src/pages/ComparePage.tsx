import { useEffect, useState } from 'react';
import { Crown, Flame, ListChecks, LoaderCircle, Timer, Trophy } from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';
import { Avatar } from '../components/Avatar';
import { DoodleSpark, DoodleSquiggle, DoodleUnderline } from '../components/Doodles';
import { useSpecialFocus } from '../context/SpecialFocusContext';
import { SpecialFocusBlocked } from '../components/SpecialFocusPanel';
import { firstName, formatDuration, plural } from '../lib/format';
import type { LeaderboardRow, Range } from '../types';

const RANGE_OPTIONS: { id: Range; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'all', label: 'All time' },
];

function boardPhrase(range: Range): string {
  if (range === 'today') return 'today';
  if (range === 'week') return 'this week';
  return 'on the all-time board';
}

function summaryText(
  rows: LeaderboardRow[],
  you: LeaderboardRow | null,
  leader: LeaderboardRow | null,
  hasActivity: boolean,
): string {
  if (!hasActivity) {
    return 'Finish a focus round or tick off a task to put the first number on the board.';
  }
  if (!you || !leader) return '';
  if (rows.length === 1) {
    return 'Only you are on the board so far. When a friend joins, their hours and tasks show up here.';
  }
  if (leader.userId === you.userId) {
    const second = rows[1];
    if (second.focusSeconds === you.focusSeconds) {
      if (second.tasksDone === you.tasksDone) {
        return `You and ${firstName(second.displayName)} are level at the top. Finish a round or tick off a task to pull ahead.`;
      }
      return `You and ${firstName(second.displayName)} are level on focus time. You are ahead on completed tasks.`;
    }
    return `You are ${formatDuration(you.focusSeconds - second.focusSeconds)} ahead of ${firstName(second.displayName)} in second place.`;
  }
  if (leader.focusSeconds > you.focusSeconds) {
    return `You are ${formatDuration(leader.focusSeconds - you.focusSeconds)} behind ${firstName(leader.displayName)} in first place.`;
  }
  return `You are level with ${firstName(leader.displayName)} on focus time. Completed tasks break the tie.`;
}

export function ComparePage() {
  const { user } = useAuth();
  const { lastCompletedAt, notify } = useStudy();
  const specialFocus = useSpecialFocus();
  const [range, setRange] = useState<Range>('week');
  const [metric, setMetric] = useState<'focus' | 'tasks'>('focus');
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRows([]);

    api
      .leaderboard(range)
      .then((result) => {
        if (!cancelled) setRows(result.rows);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const message = caught instanceof ApiError ? caught.message : 'Could not load the comparison.';
        setError(message);
        notify(message, 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [range, lastCompletedAt, reloadKey, notify]);

  const you = rows.find((row) => row.isMe) ?? null;
  const leader = rows[0] ?? null;
  const hasActivity = rows.some((row) => row.focusSeconds > 0 || row.tasksDone > 0);
  const maxFocus = Math.max(1, ...rows.map((row) => row.focusSeconds));
  const maxTasks = Math.max(1, ...rows.map((row) => row.tasksDone));
  const maxMetric = metric === 'focus' ? maxFocus : maxTasks;
  const totalFocus = rows.reduce((sum, row) => sum + row.focusSeconds, 0);
  const totalTasks = rows.reduce((sum, row) => sum + row.tasksDone, 0);
  const rangeLabel = RANGE_OPTIONS.find((option) => option.id === range)?.label ?? 'This week';

  let headline: string;
  if (loading) {
    headline = 'Loading the study board…';
  } else if (!hasActivity) {
    headline = `The board is empty for ${range === 'all' ? 'now' : boardPhrase(range)}.`;
  } else if (you && leader && you.userId === leader.userId) {
    headline = `You are leading ${boardPhrase(range)}.`;
  } else if (leader) {
    headline = `${leader.displayName} is leading ${boardPhrase(range)}.`;
  } else {
    headline = 'No one is on the board yet.';
  }

  const chartLabel = `${
    metric === 'focus' ? 'Focus time' : 'Tasks done'
  } by friend for ${rangeLabel.toLowerCase()}: ${rows
    .map((row) =>
      metric === 'focus'
        ? `${row.displayName} ${formatDuration(row.focusSeconds)}`
        : `${row.displayName} ${row.tasksDone} ${plural(row.tasksDone, 'task')}`,
    )
    .join(', ')}`;

  if (!specialFocus.allows('compare')) return <SpecialFocusBlocked feature="Leaderboard" />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="has-scribble">
            Compare
            <DoodleUnderline className="title-scribble" />
          </h1>
          <p className="page-sub">
            See how everyone is doing. The board sorts by focus time first, then by tasks done.
            Focus time is timer-logged in Wthme. Tasks done are marked by hand.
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

      {user?.hideFromCompare && (
        <p className="compare-privacy-note" role="status">
          You are hidden from the Compare board. Your name does not appear on the board for others.
          You can change this in your profile settings.
        </p>
      )}

      <section className="compare-hero" aria-labelledby="compare-headline">
        <DoodleSpark className="doodle doodle-hero-star" />
        <DoodleSquiggle className="doodle doodle-hero-squiggle" />
        <div className="compare-hero-copy">
          <span className="hero-icon" aria-hidden="true">
            <Trophy size={24} />
          </span>
          <h2 id="compare-headline">{headline}</h2>
          <p>
            {loading
              ? 'Getting everyone’s focus hours and finished tasks.'
              : summaryText(rows, you, leader, hasActivity)}
          </p>
        </div>

        <div className="compare-you" aria-label="Your standing">
          <span className="compare-you-label">Your standing</span>
          {loading || !you ? (
            <div className="compare-you-loading">
              <LoaderCircle size={20} className="spin" aria-hidden="true" />
              <span>Loading…</span>
            </div>
          ) : (
            <>
              <div className="compare-rank">
                <span className="compare-rank-number">#{you.rank}</span>
                <span className="compare-rank-of">
                  of {rows.length} {plural(rows.length, 'friend')}
                </span>
              </div>
              <div className="compare-you-rows">
                <div>
                  <span>Focus time</span>
                  <strong>{formatDuration(you.focusSeconds)}</strong>
                </div>
                <div>
                  <span>Rounds</span>
                  <strong>{you.sessions}</strong>
                </div>
                <div>
                  <span>Tasks done</span>
                  <strong>{you.tasksDone}</strong>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <div className="compare-layout">
        <section className="card leaderboard-card" aria-labelledby="leaderboard-heading">
          <div className="leaderboard-head">
            <h2 id="leaderboard-heading">Study board</h2>
            <span className="head-note">{rangeLabel} · sorted by focus time, then tasks</span>
          </div>

          {loading ? (
            <div className="leader-loading" aria-label="Loading the study board">
              {[0, 1, 2].map((item) => (
                <div className="skeleton-row" key={item}>
                  <span className="skeleton skeleton-rank" />
                  <span className="skeleton skeleton-avatar" />
                  <span className="skeleton-lines">
                    <span className="skeleton skeleton-line" />
                    <span className="skeleton skeleton-line short" />
                  </span>
                </div>
              ))}
            </div>
          ) : error ? (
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
          ) : (
            <ol className="leader-list">
              {rows.map((row) => {
                const isTop = row.rank === 1 && hasActivity;
                const width =
                  row.focusSeconds > 0 ? Math.max(4, Math.round((row.focusSeconds / maxFocus) * 100)) : 0;
                return (
                  <li key={row.userId} className={`leader-row${row.isMe ? ' is-me' : ''}`}>
                    <span className={`leader-rank rank-${row.rank <= 3 ? row.rank : 'other'}`}>
                      {row.rank}
                    </span>
                    <Avatar
                      userId={row.userId}
                      name={row.displayName}
                      avatar={row.avatar}
                      size="md"
                    />
                    <div className="leader-main">
                      <div className="leader-line">
                        <span className="leader-name">
                          {isTop && <Crown size={17} className="crown" aria-hidden="true" />}
                          <span className="leader-name-text">{row.displayName}</span>
                          {row.isMe && <span className="you-tag">You</span>}
                        </span>
                        <span className="leader-focus">{formatDuration(row.focusSeconds)}</span>
                      </div>
                      <div className="leader-bar" aria-hidden="true">
                        <span style={{ width: `${width}%` }} />
                      </div>
                      <div className="leader-meta">
                        <span>
                          <Timer size={13} aria-hidden="true" />
                          {row.sessions} {plural(row.sessions, 'round')}
                        </span>
                        <span>
                          <ListChecks size={13} aria-hidden="true" />
                          {row.tasksDone} {plural(row.tasksDone, 'task')} done
                        </span>
                        <span>
                          <Flame size={13} aria-hidden="true" />
                          {row.streak} {plural(row.streak, 'day')} streak
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section className="card chart-card glass-card compare-chart-card" aria-labelledby="compare-chart-heading">
          <div className="card-head">
            <h2 id="compare-chart-heading">By friend</h2>
            <div className="metric-tabs" aria-label="Graph metric">
              <button
                type="button"
                aria-pressed={metric === 'focus'}
                onClick={() => setMetric('focus')}
              >
                Focus time
              </button>
              <button
                type="button"
                aria-pressed={metric === 'tasks'}
                onClick={() => setMetric('tasks')}
              >
                Tasks done
              </button>
            </div>
          </div>

          {loading ? (
            <div className="chart-loading">
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
              <span>Loading graph…</span>
            </div>
          ) : !hasActivity ? (
            <div className="empty-state chart-empty">
              <span className="empty-icon" aria-hidden="true">
                <Trophy size={21} />
              </span>
              <div>
                <strong>No numbers yet</strong>
                <p>Focus rounds and finished tasks will draw this graph.</p>
              </div>
            </div>
          ) : (
            <div className="bar-chart compare-bars" role="img" aria-label={chartLabel}>
              {rows.map((row) => {
                const value = metric === 'focus' ? row.focusSeconds : row.tasksDone;
                const height = value > 0 ? Math.max(8, Math.round((value / maxMetric) * 132)) : 0;
                return (
                  <div
                    key={row.userId}
                    className={`bar-col${row.isMe ? ' is-today' : ''}`}
                    title={
                      metric === 'focus'
                        ? `${row.displayName}: ${formatDuration(row.focusSeconds)}`
                        : `${row.displayName}: ${row.tasksDone} ${plural(row.tasksDone, 'task')} done`
                    }
                  >
                    <div className="bar-track">
                      <span className="bar-value">
                        {value > 0 ? (metric === 'focus' ? formatDuration(value) : value) : ''}
                      </span>
                      <span className="bar-fill" style={{ height: `${height}px` }} />
                    </div>
                    <span className="bar-label">{firstName(row.displayName)}</span>
                  </div>
                );
              })}
            </div>
          )}

          <p className="chart-note">
            Bars compare everyone in this range. Your bar is orange. Focus time is timer-logged;
            tasks done are self-reported.
          </p>
          <div className="chart-stats">
            <div>
              <span>Board total</span>
              <strong>{formatDuration(totalFocus)}</strong>
            </div>
            <div>
              <span>Top focus</span>
              <strong>{hasActivity && leader ? formatDuration(leader.focusSeconds) : '0m'}</strong>
            </div>
            <div>
              <span>Tasks done</span>
              <strong>{totalTasks}</strong>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
