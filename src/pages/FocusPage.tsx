import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  ListChecks,
  LoaderCircle,
  Mic,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Target,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { MODE_LABELS, useStudy } from '../context/PomodoroContext';
import type { TimerMode } from '../context/PomodoroContext';
import {
  TIMER_PRESETS,
  focusElapsedSeconds,
  validateDurationInput,
} from '../lib/timer';
import {
  firstName,
  formatClock,
  formatDuration,
  fullDayLabel,
  plural,
  timeOfDayGreeting,
  weekdayShort,
} from '../lib/format';
import type { DailyStat } from '../types';

const MODES: { id: TimerMode; label: string }[] = [
  { id: 'focus', label: 'Focus' },
  { id: 'short', label: 'Short break' },
  { id: 'long', label: 'Long break' },
];

const RING_RADIUS = 128;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function FocusPage() {
  const { user } = useAuth();
  const { lobby } = useSocket();
  const {
    mode,
    remaining,
    totalSeconds,
    durations,
    updateDurations,
    running,
    round,
    selectedTask,
    tasks,
    dashboard,
    dataLoading,
    lastCompletedAt,
    notify,
    switchMode,
    toggleTimer,
    finishFocusEarly,
    skipTimer,
    resetTimer,
    selectTask,
    addTask,
    renameTask,
    setTaskDone,
    deleteTask,
  } = useStudy();

  const [newTask, setNewTask] = useState('');
  const [taskError, setTaskError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const [taskTitleDraft, setTaskTitleDraft] = useState('');
  const [savingTaskTitle, setSavingTaskTitle] = useState(false);
  const [weekly, setWeekly] = useState<DailyStat[]>([]);
  const [weeklyLoading, setWeeklyLoading] = useState(true);
  const [editingTimer, setEditingTimer] = useState(false);
  const [focusMin, setFocusMin] = useState('25');
  const [shortMin, setShortMin] = useState('5');
  const [longMin, setLongMin] = useState('15');
  const [timerError, setTimerError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setWeeklyLoading(true);
    api
      .dailyStats(7)
      .then((result) => {
        if (!cancelled) setWeekly(result.days);
      })
      .catch(() => {
        if (!cancelled) setWeekly([]);
      })
      .finally(() => {
        if (!cancelled) setWeeklyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lastCompletedAt]);

  if (!user) return null;

  const sortedTasks = [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id);
  const openTasks = sortedTasks.filter((task) => !task.done);
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  const progress = Math.max(0, Math.min(1, remaining / totalSeconds));
  const focusElapsed =
    mode === 'focus' ? focusElapsedSeconds(durations.focus, remaining) : 0;
  const weeklyTotal = weekly.reduce((sum, day) => sum + day.seconds, 0);
  const weeklyMax = Math.max(1, ...weekly.map((day) => day.seconds));
  const pausedMidRound = !running && remaining < totalSeconds && remaining > 0;
  const modeKicker = mode === 'focus' ? `Round ${round + 1} of 4` : MODE_LABELS[mode];
  const mainButtonLabel = running
    ? 'Pause'
    : pausedMidRound
      ? 'Resume'
      : mode === 'focus'
        ? 'Start focus'
        : 'Start break';
  const ringNote =
    mode === 'focus'
      ? round >= 3
        ? 'This is the last focus round. A long break comes next.'
        : `${3 - round} more ${plural(3 - round, 'focus round')} after this one, then a long break.`
      : `${4 - round} more ${plural(4 - round, 'focus round')} until the long break.`;

  const stats = [
    {
      label: 'Focus time',
      value: dashboard ? formatDuration(dashboard.todayFocusSeconds) : '—',
      icon: <Clock size={15} />,
    },
    {
      label: 'Rounds',
      value: dashboard ? String(dashboard.todaySessions) : '—',
      icon: <Timer size={15} />,
    },
    {
      label: 'Tasks done',
      value: dashboard ? String(dashboard.todayTasksDone) : '—',
      icon: <ListChecks size={15} />,
    },
    {
      label: 'Day streak',
      value: dashboard ? `${dashboard.streak} ${plural(dashboard.streak, 'day')}` : '—',
      icon: <Flame size={15} />,
    },
  ];

  const rooms = [...lobby]
    .sort((a, b) => b.onlineCount - a.onlineCount || a.id - b.id)
    .slice(0, 3);

  const focusMinutes = Math.round(durations.focus / 60);

  const openTimerEdit = () => {
    setFocusMin(String(Math.round(durations.focus / 60)));
    setShortMin(String(Math.round(durations.short / 60)));
    setLongMin(String(Math.round(durations.long / 60)));
    setTimerError(null);
    setEditingTimer(true);
  };

  // Presets apply straight away so the next round uses them.
  const applyPreset = (focus: number, short: number, long: number, label: string) => {
    const saved = updateDurations({ focus, short, long });
    if (!saved) {
      setTimerError('Pause the timer first, then change the times.');
      return;
    }
    setFocusMin(String(focus));
    setShortMin(String(short));
    setLongMin(String(long));
    setTimerError(null);
    setEditingTimer(false);
    notify(`Preset applied — ${label} minutes.`, 'success');
  };

  const handleTimerEditSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = validateDurationInput({ focus: focusMin, short: shortMin, long: longMin });
    if (!checked.ok) {
      setTimerError(checked.error);
      return;
    }
    const saved = updateDurations(checked.minutes);
    if (!saved) {
      setTimerError('Pause the timer first, then change the times.');
      return;
    }
    setTimerError(null);
    setEditingTimer(false);
    notify(
      `Timer saved: ${checked.minutes.focus}m focus, ${checked.minutes.short}m short break, ${checked.minutes.long}m long break.`,
      'success',
    );
  };

  const startTaskEdit = (taskId: number, title: string) => {
    setEditingTaskId(taskId);
    setTaskTitleDraft(title);
  };

  const handleRenameTask = async (event: FormEvent<HTMLFormElement>, taskId: number) => {
    event.preventDefault();
    const title = taskTitleDraft.trim();
    if (!title) {
      notify('Please enter a task.', 'error');
      return;
    }
    setSavingTaskTitle(true);
    try {
      await renameTask(taskId, title);
      setEditingTaskId(null);
      setTaskTitleDraft('');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Could not rename that task.', 'error');
    } finally {
      setSavingTaskTitle(false);
    }
  };

  const handleAddTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = newTask.trim();
    if (!title) {
      setTaskError('Please enter a task.');
      return;
    }
    setTaskError(null);
    setAdding(true);
    try {
      await addTask(title);
      setNewTask('');
    } catch (error) {
      setTaskError(error instanceof ApiError ? error.message : 'Could not add that task.');
    } finally {
      setAdding(false);
    }
  };

  const handleToggleTask = async (taskId: number, done: boolean) => {
    try {
      await setTaskDone(taskId, done);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Could not update that task.', 'error');
    }
  };

  const handleDeleteTask = async (taskId: number) => {
    try {
      await deleteTask(taskId);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Could not delete that task.', 'error');
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {timeOfDayGreeting()}, {firstName(user.displayName)}.
          </h1>
          <p className="page-sub">
            Pick one task. Start a {focusMinutes}-minute round. Let the timer hold the rest.
          </p>
        </div>
        <div className="date-pill">
          <CalendarDays size={15} aria-hidden="true" />
          <span>{dateLabel}</span>
        </div>
      </div>

      <div className="focus-grid">
        <div className="focus-col">
          <section className={`timer-card mode-${mode}`} aria-label="Pomodoro timer">
            <div className="timer-top">
              <div className="mode-tabs" aria-label="Timer mode">
                {MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={mode === item.id}
                    disabled={running && mode !== item.id}
                    title={running && mode !== item.id ? 'Pause the timer to change modes' : undefined}
                    onClick={() => switchMode(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="timer-top-side">
                <span className="timer-chime-note">Chime on finish</span>
                <button
                  type="button"
                  className={`timer-edit-btn${editingTimer ? ' is-open' : ''}`}
                  onClick={() => (editingTimer ? setEditingTimer(false) : openTimerEdit())}
                  disabled={running && !editingTimer}
                  aria-expanded={editingTimer}
                  title={running ? 'Pause the timer to edit the times' : 'Change the timer times'}
                >
                  <Pencil size={14} aria-hidden="true" />
                  {editingTimer ? 'Close' : 'Edit timer'}
                </button>
              </div>
            </div>

            {editingTimer && (
              <form className="timer-edit-panel" onSubmit={handleTimerEditSubmit} noValidate>
                <div className="timer-edit-grid">
                  <div className="form-field">
                    <label htmlFor="timer-focus-min">Focus (minutes)</label>
                    <input
                      id="timer-focus-min"
                      className="text-input"
                      type="number"
                      min={1}
                      max={180}
                      step={1}
                      value={focusMin}
                      onChange={(event) => setFocusMin(event.target.value)}
                      disabled={running}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="timer-short-min">Short break (minutes)</label>
                    <input
                      id="timer-short-min"
                      className="text-input"
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      value={shortMin}
                      onChange={(event) => setShortMin(event.target.value)}
                      disabled={running}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="timer-long-min">Long break (minutes)</label>
                    <input
                      id="timer-long-min"
                      className="text-input"
                      type="number"
                      min={1}
                      max={90}
                      step={1}
                      value={longMin}
                      onChange={(event) => setLongMin(event.target.value)}
                      disabled={running}
                    />
                  </div>
                </div>
                <div className="timer-edit-presets" aria-label="Timer presets">
                  <span>Presets (apply right away)</span>
                  {TIMER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.focus, preset.short, preset.long, preset.label)}
                      disabled={running}
                      title={`Use ${preset.focus}m focus, ${preset.short}m short break, ${preset.long}m long break`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {timerError && (
                  <p className="timer-edit-error" role="alert">
                    {timerError}
                  </p>
                )}
                <div className="timer-edit-actions">
                  <button type="submit" className="btn btn-clay" disabled={running}>
                    <Check size={17} aria-hidden="true" />
                    Save times
                  </button>
                  <button
                    type="button"
                    className="btn btn-on-dark"
                    onClick={() => setEditingTimer(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="timer-stage">
              <div className={`timer-visual${running ? ' is-running' : ''}`}>
                <svg className="timer-ring" viewBox="0 0 300 300" aria-hidden="true">
                  <circle className="timer-track" cx="150" cy="150" r={RING_RADIUS} />
                  <circle
                    className="timer-progress"
                    cx="150"
                    cy="150"
                    r={RING_RADIUS}
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress)}
                    transform="rotate(-90 150 150)"
                  />
                </svg>
                <div className="timer-center">
                  <span className="timer-kicker">
                    {pausedMidRound ? 'Paused · ' : ''}
                    {modeKicker}
                  </span>
                  <span className="timer-time" role="timer" aria-live="off">
                    {formatClock(remaining)}
                  </span>
                  <span className="timer-mode-name">{MODE_LABELS[mode]}</span>
                </div>
              </div>

              <div className="timer-task">
                <label htmlFor="focus-task">Working on</label>
                <div className="timer-task-select">
                  <select
                    id="focus-task"
                    value={selectedTask?.id ?? ''}
                    onChange={(event) =>
                      selectTask(event.target.value ? Number(event.target.value) : null)
                    }
                    disabled={openTasks.length === 0}
                  >
                    <option value="">
                      {openTasks.length === 0 ? 'No open tasks yet' : 'No task selected'}
                    </option>
                    {openTasks.map((task) => (
                      <option key={task.id} value={task.id}>
                        {task.title}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </div>
              </div>

              <div className="timer-controls">
                <button type="button" className="btn btn-clay timer-main-btn" onClick={toggleTimer}>
                  {running ? <Pause size={18} /> : <Play size={18} />}
                  {mainButtonLabel}
                </button>
                {mode === 'focus' && (
                  <button
                    type="button"
                    className="btn btn-log-time"
                    onClick={() => void finishFocusEarly()}
                    disabled={focusElapsed < 60}
                    title={
                      focusElapsed < 60
                        ? 'Focus for at least 1 minute to log time'
                        : 'Finish this work block and save the time you focused'
                    }
                  >
                    <Check size={17} />
                    Finish &amp; log
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-on-dark"
                  onClick={resetTimer}
                  disabled={!running && remaining === totalSeconds}
                >
                  <RotateCcw size={17} />
                  Reset
                </button>
                <button
                  type="button"
                  className="btn btn-on-dark"
                  onClick={skipTimer}
                  title="Skip to the next phase without logging time"
                >
                  <SkipForward size={17} />
                  Skip
                </button>
              </div>
              <p className="timer-helper">
                Finish a block early and log the exact time you focused. Skip moves to the next
                phase without logging anything.
              </p>

              <p className="timer-cycle-note">
                {mode === 'long'
                  ? 'All 4 focus rounds are done. Enjoy the long break.'
                  : ringNote}
              </p>
            </div>
          </section>

          <section className="card tasks-card" aria-labelledby="tasks-heading">
            <div className="card-head">
              <h2 id="tasks-heading">Tasks</h2>
              <span className="count-chip">
                {dataLoading ? 'Loading…' : `${openTasks.length} open`}
              </span>
            </div>

            <form className="task-form" onSubmit={handleAddTask}>
              <label className="sr-only" htmlFor="new-task">
                Add a task
              </label>
              <input
                id="new-task"
                className="text-input"
                type="text"
                placeholder="What do you want to finish?"
                value={newTask}
                onChange={(event) => setNewTask(event.target.value)}
                maxLength={120}
                disabled={adding}
              />
              <button type="submit" className="btn btn-clay task-add-btn" disabled={adding}>
                {adding ? <LoaderCircle size={18} className="spin" /> : <Plus size={18} />}
                <span>Add</span>
              </button>
            </form>
            {taskError && (
              <p className="inline-error" role="alert">
                {taskError}
              </p>
            )}

            {sortedTasks.length === 0 ? (
              <div className="empty-state">
                <span className="empty-icon" aria-hidden="true">
                  <ListChecks size={22} />
                </span>
                <div>
                  <strong>No tasks yet</strong>
                  <p>Add one thing you want to finish today.</p>
                </div>
              </div>
            ) : (
              <ul className="task-list">
                {sortedTasks.map((task) => {
                  const isSelected = selectedTask?.id === task.id;
                  const trackedLabel =
                    task.trackedSeconds > 0
                      ? task.done
                        ? `Done in ${formatDuration(task.trackedSeconds)}`
                        : `${formatDuration(task.trackedSeconds)} tracked`
                      : task.done
                        ? 'No time logged'
                        : null;
                  return (
                    <li
                      key={task.id}
                      className={`task-row${task.done ? ' is-done' : ''}${
                        isSelected ? ' is-selected' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className={`task-check${task.done ? ' is-checked' : ''}`}
                        aria-label={task.done ? `Mark "${task.title}" as not done` : `Mark "${task.title}" as done`}
                        aria-pressed={task.done}
                        onClick={() => void handleToggleTask(task.id, !task.done)}
                      >
                        {task.done && <Check size={15} strokeWidth={3} />}
                      </button>
                      {editingTaskId === task.id ? (
                        <form
                          className="task-edit-form"
                          onSubmit={(event) => void handleRenameTask(event, task.id)}
                        >
                          <label className="sr-only" htmlFor={`task-edit-${task.id}`}>
                            Edit task title
                          </label>
                          <input
                            id={`task-edit-${task.id}`}
                            className="text-input task-edit-input"
                            type="text"
                            value={taskTitleDraft}
                            maxLength={120}
                            autoFocus
                            onChange={(event) => setTaskTitleDraft(event.target.value)}
                            disabled={savingTaskTitle}
                          />
                          <button
                            type="submit"
                            className="mini-icon-btn is-active"
                            aria-label="Save task title"
                            title="Save title"
                            disabled={savingTaskTitle}
                          >
                            <Check size={17} />
                          </button>
                          <button
                            type="button"
                            className="mini-icon-btn"
                            aria-label="Cancel editing task title"
                            title="Cancel"
                            onClick={() => {
                              setEditingTaskId(null);
                              setTaskTitleDraft('');
                            }}
                            disabled={savingTaskTitle}
                          >
                            <X size={17} />
                          </button>
                        </form>
                      ) : (
                        <span className="task-text">
                          <span className="task-title">{task.title}</span>
                          {trackedLabel && (
                            <span
                              className={`task-time${task.done && task.trackedSeconds > 0 ? ' is-done' : ''}`}
                            >
                              <Clock size={12} aria-hidden="true" />
                              {trackedLabel}
                            </span>
                          )}
                        </span>
                      )}
                      {isSelected && editingTaskId !== task.id && (
                        <span className="task-focus-tag">Focus task</span>
                      )}
                      <span className="task-actions">
                        {editingTaskId !== task.id && (
                          <button
                            type="button"
                            className="mini-icon-btn"
                            aria-label={`Edit title of "${task.title}"`}
                            title="Edit title"
                            onClick={() => startTaskEdit(task.id, task.title)}
                          >
                            <Pencil size={16} />
                          </button>
                        )}
                        {!task.done && editingTaskId !== task.id && (
                          <button
                            type="button"
                            className={`mini-icon-btn${isSelected ? ' is-active' : ''}`}
                            aria-label={
                              isSelected
                                ? `Stop focusing on "${task.title}"`
                                : `Set "${task.title}" as focus task`
                            }
                            aria-pressed={isSelected}
                            title={isSelected ? 'Remove from the timer' : 'Use this task for the timer'}
                            onClick={() => selectTask(isSelected ? null : task.id)}
                          >
                            <Target size={17} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="mini-icon-btn danger"
                          aria-label={`Delete "${task.title}"`}
                          title="Delete task"
                          onClick={() => void handleDeleteTask(task.id)}
                        >
                          <Trash2 size={17} />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className="side-col">
          <section className="card stats-card glass-card" aria-labelledby="today-heading">
            <div className="card-head">
              <h2 id="today-heading">Today</h2>
              <span className="head-note">Your progress</span>
            </div>
            <div className="stats-grid">
              {stats.map((stat) => (
                <div className="stat-tile" key={stat.label}>
                  <span className="stat-label">
                    {stat.icon}
                    {stat.label}
                  </span>
                  <span className="stat-value">{stat.value}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="card rooms-mini-card glass-card" aria-labelledby="rooms-mini-heading">
            <div className="card-head">
              <h2 id="rooms-mini-heading">Rooms</h2>
              <Link to="/rooms" className="text-link">
                See all
                <ChevronRight size={15} aria-hidden="true" />
              </Link>
            </div>

            {rooms.length === 0 ? (
              <p className="mini-empty">
                No rooms yet. <Link to="/rooms">Create one</Link> so you and your friends have a
                place to meet.
              </p>
            ) : (
              <div className="room-mini-list">
                {rooms.map((room) => {
                  const voiceCount = room.members.filter((member) => member.voice).length;
                  return (
                    <Link key={room.id} to={`/rooms/${room.id}`} className="room-mini">
                      <span
                        className={`room-mini-icon${room.onlineCount > 0 ? ' is-live' : ''}`}
                        aria-hidden="true"
                      >
                        <Users size={19} />
                      </span>
                      <span className="room-mini-info">
                        <span className="room-mini-name">{room.name}</span>
                        <span className="room-mini-meta">
                          {room.onlineCount > 0
                            ? `${room.onlineCount} here now`
                            : 'Empty right now'}
                          {voiceCount > 0 && (
                            <>
                              <span className="dot-sep" aria-hidden="true">
                                ·
                              </span>
                              <Mic size={12} aria-hidden="true" />
                              {voiceCount === 1 ? '1 in a call' : `${voiceCount} in a call`}
                            </>
                          )}
                        </span>
                      </span>
                      <ChevronRight size={18} className="room-mini-arrow" aria-hidden="true" />
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card chart-card glass-card" aria-labelledby="weekly-heading">
            <div className="card-head">
              <h2 id="weekly-heading">Last 7 days</h2>
              <span className="head-note">
                {weeklyTotal > 0 ? `${formatDuration(weeklyTotal)} focused` : 'No focus yet'}
              </span>
            </div>

            {weeklyLoading ? (
              <div className="chart-loading">
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                <span>Loading graph…</span>
              </div>
            ) : (
              <div
                className="bar-chart"
                role="img"
                aria-label={`Focus time for the last 7 days: ${weekly
                  .map((day) => `${weekdayShort(day.day)} ${formatDuration(day.seconds)}`)
                  .join(', ')}`}
              >
                {weekly.map((day, index) => {
                  const height = day.seconds > 0 ? Math.max(8, Math.round((day.seconds / weeklyMax) * 132)) : 0;
                  const isToday = index === weekly.length - 1;
                  return (
                    <div
                      key={day.day}
                      className={`bar-col${isToday ? ' is-today' : ''}`}
                      title={`${fullDayLabel(day.day)}: ${formatDuration(day.seconds)}`}
                    >
                      <div className="bar-track">
                        <span className="bar-value">{day.seconds > 0 ? formatDuration(day.seconds) : ''}</span>
                        <span className="bar-fill" style={{ height: `${height}px` }} />
                      </div>
                      <span className="bar-label">{weekdayShort(day.day)}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="chart-note">Bars show the focus time you logged each day. Today is highlighted.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
