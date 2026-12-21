import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  BookOpen,
  Clock,
  Flame,
  Globe,
  GraduationCap,
  ListChecks,
  LoaderCircle,
  Printer,
  Timer,
  Wrench,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { Avatar } from '../components/Avatar';
import { DoodleSpark, DoodleSwirl } from '../components/Doodles';
import { Brand } from '../components/Logo';
import { AppIcon } from '../components/AppIcon';
import {
  formatDuration,
  fullDayLabel,
  plural,
  weekdayShort,
} from '../lib/format';
import type { ActivityKind, PublicShareData } from '../types';

const KIND_LABEL: Record<ActivityKind, string> = {
  tool: 'Tool',
  website: 'Website',
  course: 'Course',
  book: 'Book',
  game: 'Gaming',
  other: 'Other',
};

function joinedLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(date);
}

function monthLabel(monthKey: string): string {
  const date = new Date(`${monthKey}-01T12:00:00`);
  if (Number.isNaN(date.getTime())) return monthKey;
  return new Intl.DateTimeFormat(undefined, { month: 'short' }).format(date);
}

function toneFor(text: string): number {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) sum += text.charCodeAt(index);
  return sum;
}

export function PublicSharePage() {
  const { token = '' } = useParams();
  const [data, setData] = useState<PublicShareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);

    api
      .publicShare(token)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load these stats.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="share-page">
        <div className="ambient ambient-one" aria-hidden="true" />
        <div className="ambient ambient-two" aria-hidden="true" />
        <div className="share-loading card glass-card">
          <LoaderCircle size={22} className="spin" aria-hidden="true" />
          <p>Opening this learning profile…</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="share-page">
        <div className="ambient ambient-one" aria-hidden="true" />
        <div className="ambient ambient-two" aria-hidden="true" />
        <div className="share-loading card glass-card">
          <span className="empty-icon" aria-hidden="true">
            <Globe size={22} />
          </span>
          <h1>This link is not active</h1>
          <p>{error ?? 'This stats link is not active.'} Ask your friend for a new link.</p>
          <Link to="/" className="btn btn-clay">
            Open Wthme
          </Link>
        </div>
      </div>
    );
  }

  const { profile, focus, learning, recent } = data;
  const maxFocusDay = Math.max(1, ...focus.weekByDay.map((item) => item.seconds));
  const maxTool = Math.max(1, ...learning.byName.map((item) => item.seconds));
  const maxTopic = Math.max(1, ...learning.topics.map((item) => item.seconds));
  const hasFocus = focus.totalSeconds > 0 || focus.tasksDone > 0;
  const hasLearning = learning.totalSeconds > 0;

  return (
    <div className="share-page">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />

      <header className="share-top">
        <Link to="/" className="brand-link" aria-label="Wthme home">
          <Brand />
        </Link>
        <span className="share-top-note">Public learning profile</span>
      </header>

      <main className="share-main">
        <section className="card glass-card share-hero">
          <DoodleSpark className="doodle doodle-share-hero-star" />
          <DoodleSwirl className="doodle doodle-share-hero-swirl" />
          <div className="share-identity">
            <Avatar
              userId={toneFor(profile.username)}
              name={profile.displayName}
              avatar={profile.avatar}
              size="lg"
            />
            <div>
              <p className="share-kicker">Learning profile</p>
              <h1>{profile.displayName}</h1>
              <p className="share-handle">
                @{profile.username}
                {joinedLabel(profile.joinedAt) ? ` · Joined ${joinedLabel(profile.joinedAt)}` : ''}
              </p>
            </div>
          </div>
          <div className="share-actions">
            {hasLearning || hasFocus ? (
              <button type="button" className="btn btn-clay" onClick={() => window.print()}>
                <Printer size={17} aria-hidden="true" />
                Print / Save PDF
              </button>
            ) : null}
          </div>
        </section>

        <section className="share-stats" aria-label="Headline numbers">
          <div className="share-stat card glass-card">
            <span className="share-stat-icon" aria-hidden="true">
              <BookOpen size={17} />
            </span>
            <strong>{formatDuration(learning.totalSeconds)}</strong>
            <span>learning logged</span>
          </div>
          <div className="share-stat card glass-card">
            <span className="share-stat-icon" aria-hidden="true">
              <Timer size={17} />
            </span>
            <strong>{formatDuration(focus.totalSeconds)}</strong>
            <span>focus time</span>
          </div>
          <div className="share-stat card glass-card">
            <span className="share-stat-icon" aria-hidden="true">
              <Clock size={17} />
            </span>
            <strong>{focus.sessions}</strong>
            <span>{plural(focus.sessions, 'focus round')}</span>
          </div>
          <div className="share-stat card glass-card">
            <span className="share-stat-icon" aria-hidden="true">
              <ListChecks size={17} />
            </span>
            <strong>{focus.tasksDone}</strong>
            <span>{plural(focus.tasksDone, 'task')} done</span>
          </div>
          <div className="share-stat card glass-card">
            <span className="share-stat-icon" aria-hidden="true">
              <Flame size={17} />
            </span>
            <strong>{focus.streak}</strong>
            <span>day streak</span>
          </div>
        </section>

        {hasLearning && (
          <p className="chart-note share-source-note">
            Auto-tracked learning time comes from the PC tracker or browser helper:{' '}
            {formatDuration(learning.autoSeconds)}. Self-logged time is typed in by hand:{' '}
            {formatDuration(learning.manualSeconds)}. Auto-tracked time is not independently
            verified.
          </p>
        )}

        {!hasLearning && !hasFocus ? (
          <section className="card glass-card share-empty">
            <span className="empty-icon" aria-hidden="true">
              <GraduationCap size={22} />
            </span>
            <h2>No numbers yet</h2>
            <p>This student has not logged any focus time or learning time yet. Check back later.</p>
          </section>
        ) : (
          <div className="share-grid">
            <section className="card glass-card share-card" aria-labelledby="share-week-heading">
              <div className="card-head">
                <h2 id="share-week-heading">Focus time, last 7 days</h2>
                <span className="head-note">{formatDuration(focus.weekSeconds)} this week</span>
              </div>
              {focus.weekSeconds === 0 ? (
                <p className="chart-note">No focus rounds in the last 7 days.</p>
              ) : (
                <div
                  className="bar-chart share-bars"
                  role="img"
                  aria-label={`Focus time in the last 7 days: ${focus.weekByDay
                    .map((item) => `${weekdayShort(item.day)} ${formatDuration(item.seconds)}`)
                    .join(', ')}`}
                >
                  {focus.weekByDay.map((item, index) => {
                    const height =
                      item.seconds > 0 ? Math.max(8, Math.round((item.seconds / maxFocusDay) * 120)) : 0;
                    return (
                      <div
                        key={item.day}
                        className={`bar-col${index === focus.weekByDay.length - 1 ? ' is-today' : ''}`}
                        title={`${fullDayLabel(item.day)}: ${formatDuration(item.seconds)}`}
                      >
                        <div className="bar-track">
                          <span className="bar-value">
                            {item.seconds > 0 ? formatDuration(item.seconds) : ''}
                          </span>
                          <span className="bar-fill" style={{ height: `${height}px` }} />
                        </div>
                        <span className="bar-label">{weekdayShort(item.day)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="card glass-card share-card" aria-labelledby="share-tools-heading">
              <div className="card-head">
                <h2 id="share-tools-heading">Time by tool and website</h2>
                <span className="head-note">All time</span>
              </div>
              {learning.byName.length === 0 ? (
                <p className="chart-note">No learning entries yet.</p>
              ) : (
                <ul className="learn-bars">
                  {learning.byName.map((item) => (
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
              <p className="chart-note">
                <Wrench size={13} aria-hidden="true" /> {learning.toolsCount}{' '}
                {plural(learning.toolsCount, 'tool or website', 'tools and websites')} ·{' '}
                {learning.entries} {plural(learning.entries, 'entry', 'entries')}
              </p>
              <p className="chart-note learn-source-split">
                Auto-tracked {formatDuration(learning.autoSeconds)} · Self-logged{' '}
                {formatDuration(learning.manualSeconds)}
              </p>
            </section>

            <section className="card glass-card share-card" aria-labelledby="share-topics-heading">
              <div className="card-head">
                <h2 id="share-topics-heading">What they learned</h2>
                <span className="head-note">Top topics</span>
              </div>
              {learning.topics.length === 0 ? (
                <p className="chart-note">No topics written down yet.</p>
              ) : (
                <ul className="learn-bars">
                  {learning.topics.map((item) => (
                    <li key={item.topic}>
                      <div className="learn-bar-head">
                        <span className="learn-bar-name">
                          <GraduationCap size={14} aria-hidden="true" /> {item.topic}
                        </span>
                        <strong>{formatDuration(item.seconds)}</strong>
                      </div>
                      <div className="learn-bar-track" aria-hidden="true">
                        <span
                          style={{
                            width: `${Math.max(4, Math.round((item.seconds / maxTopic) * 100))}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {learning.byDay.length > 0 && hasLearning ? (
              <section className="card glass-card share-card" aria-labelledby="share-months-heading">
                <div className="card-head">
                  <h2 id="share-months-heading">Learning by month</h2>
                  <span className="head-note">All time</span>
                </div>
                <div
                  className="bar-chart share-bars"
                  role="img"
                  aria-label={`Learning time by month: ${learning.byDay
                    .map((item) => `${monthLabel(item.day)} ${formatDuration(item.seconds)}`)
                    .join(', ')}`}
                >
                  {learning.byDay.map((item) => {
                    const maxMonth = Math.max(1, ...learning.byDay.map((row) => row.seconds));
                    const height =
                      item.seconds > 0 ? Math.max(8, Math.round((item.seconds / maxMonth) * 120)) : 0;
                    return (
                      <div key={item.day} className="bar-col" title={`${monthLabel(item.day)}: ${formatDuration(item.seconds)}`}>
                        <div className="bar-track">
                          <span className="bar-value">
                            {item.seconds > 0 ? formatDuration(item.seconds) : ''}
                          </span>
                          <span className="bar-fill" style={{ height: `${height}px` }} />
                        </div>
                        <span className="bar-label">{monthLabel(item.day)}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {recent.length > 0 && (
              <section className="card glass-card share-card share-recent" aria-labelledby="share-recent-heading">
                <div className="card-head">
                  <h2 id="share-recent-heading">Recent learning</h2>
                  <span className="head-note">Latest {recent.length}</span>
                </div>
                <ul className="learn-entries">
                  {recent.map((entry) => (
                    <li key={entry.id} className="learn-entry">
                      <AppIcon name={entry.name} size={34} className="learn-entry-app-icon" />
                      <div className="learn-entry-main">
                        <div className="learn-entry-title">
                          <strong>{entry.name}</strong>
                          <span className="learn-kind-tag">{KIND_LABEL[entry.kind]}</span>
                          {entry.source === 'tracker' && (
                            <span className="learn-kind-tag is-auto">Auto</span>
                          )}
                        </div>
                        <p className="learn-entry-topic">{entry.topic}</p>
                        <span className="learn-entry-meta">
                          {fullDayLabel(entry.day)} · {formatDuration(entry.seconds)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        <footer className="share-footer">
          <span>Made with Wthme.</span>
          <Link to="/" className="learn-text-btn">
            Open Wthme
          </Link>
        </footer>
      </main>
    </div>
  );
}
