import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from './AuthContext';
import { useSocket } from './SocketContext';
import { playChime } from '../lib/chime';
import { formatDuration } from '../lib/format';
import {
  DEFAULT_DURATION_MINUTES,
  DURATION_LIMITS,
  clampMinutes,
  durationsToSeconds,
  focusElapsedSeconds,
  nextPhase,
  sanitizeDurations,
} from '../lib/timer';
import type { Dashboard, MemberStatus, Notice, NoticeTone, Task } from '../types';

export type TimerMode = 'focus' | 'short' | 'long';

export const DEFAULT_DURATIONS: Record<TimerMode, number> = durationsToSeconds(DEFAULT_DURATION_MINUTES);

export { DURATION_LIMITS };

const DURATIONS_STORAGE_KEY = 'wthme-durations';

function loadDurations(): Record<TimerMode, number> {
  let minutes: Partial<Record<TimerMode, unknown>> = {};
  try {
    const raw = window.localStorage.getItem(DURATIONS_STORAGE_KEY);
    if (raw) minutes = JSON.parse(raw) as Partial<Record<TimerMode, unknown>>;
  } catch {
    minutes = {};
  }
  return durationsToSeconds(sanitizeDurations(minutes));
}

export const MODE_LABELS: Record<TimerMode, string> = {
  focus: 'Focus',
  short: 'Short break',
  long: 'Long break',
};

type SelectedTask = { id: number; title: string };

type TimerSnapshot = {
  mode: TimerMode;
  remaining: number;
  running: boolean;
  endAt: number | null;
  round: number;
  selectedTask: SelectedTask | null;
};

type StudyContextValue = {
  mode: TimerMode;
  remaining: number;
  totalSeconds: number;
  durations: Record<TimerMode, number>;
  updateDurations: (minutes: Record<TimerMode, number>) => boolean;
  running: boolean;
  round: number;
  selectedTask: SelectedTask | null;
  tasks: Task[];
  dashboard: Dashboard | null;
  dataLoading: boolean;
  lastCompletedAt: number;
  notice: Notice | null;
  notify: (text: string, tone?: NoticeTone) => void;
  dismissNotice: (id: number) => void;
  switchMode: (mode: TimerMode) => void;
  toggleTimer: () => void;
  finishFocusEarly: () => Promise<void>;
  skipTimer: () => void;
  resetTimer: () => void;
  selectTask: (taskId: number | null) => void;
  addTask: (title: string) => Promise<void>;
  renameTask: (taskId: number, title: string) => Promise<void>;
  setTaskDone: (taskId: number, done: boolean) => Promise<void>;
  deleteTask: (taskId: number) => Promise<void>;
};

const StudyContext = createContext<StudyContextValue | null>(null);

function defaultTimer(durations: Record<TimerMode, number>): TimerSnapshot {
  return {
    mode: 'focus',
    remaining: durations.focus,
    running: false,
    endAt: null,
    round: 0,
    selectedTask: null,
  };
}

function loadTimer(storageKey: string, durations: Record<TimerMode, number>): TimerSnapshot {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return defaultTimer(durations);
    const parsed = JSON.parse(raw) as Partial<TimerSnapshot>;
    const mode: TimerMode =
      parsed.mode === 'focus' || parsed.mode === 'short' || parsed.mode === 'long'
        ? parsed.mode
        : 'focus';
    const remaining =
      typeof parsed.remaining === 'number' &&
      Number.isFinite(parsed.remaining) &&
      parsed.remaining > 0 &&
      parsed.remaining <= durations[mode]
        ? Math.floor(parsed.remaining)
        : durations[mode];
    const running =
      Boolean(parsed.running) && typeof parsed.endAt === 'number' && Number.isFinite(parsed.endAt);
    const round =
      typeof parsed.round === 'number' && Number.isInteger(parsed.round) && parsed.round >= 0 && parsed.round <= 3
        ? parsed.round
        : 0;
    const selectedTask =
      parsed.selectedTask &&
      typeof parsed.selectedTask.id === 'number' &&
      typeof parsed.selectedTask.title === 'string'
        ? { id: parsed.selectedTask.id, title: parsed.selectedTask.title }
        : null;

    return {
      mode,
      remaining,
      running,
      endAt: running ? (parsed.endAt as number) : null,
      round,
      selectedTask,
    };
  } catch {
    return defaultTimer(durations);
  }
}

function sortTasks(list: Task[]): Task[] {
  return [...list].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id);
}

export function PomodoroProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { setStatus: setSocketStatus } = useSocket();
  const storageKey = `wthme-timer-${user?.id ?? 'guest'}`;

  const [durations, setDurations] = useState<Record<TimerMode, number>>(loadDurations);
  const [timer, setTimer] = useState<TimerSnapshot>(() => loadTimer(storageKey, loadDurations()));
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [lastCompletedAt, setLastCompletedAt] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const completingRef = useRef(false);
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const durationsRef = useRef(durations);
  durationsRef.current = durations;

  const notify = useCallback((text: string, tone: NoticeTone = 'info') => {
    setNotice({ id: Date.now() + Math.random(), text, tone });
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotice((previous) => (previous && previous.id === id ? null : previous));
  }, []);

  useEffect(() => {
    if (!notice) return;
    const noticeId = notice.id;
    const timeout = window.setTimeout(() => {
      setNotice((previous) => (previous && previous.id === noticeId ? null : previous));
    }, 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  // Load tasks and today's numbers when the signed-in workspace opens.
  useEffect(() => {
    let cancelled = false;
    Promise.all([api.dashboard(), api.tasks()])
      .then(([dashboardResult, tasksResult]) => {
        if (cancelled) return;
        setDashboard(dashboardResult);
        setTasks(sortTasks(tasksResult.tasks));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        notify(
          error instanceof ApiError ? error.message : 'Could not load your study data.',
          'error',
        );
      })
      .finally(() => {
        if (!cancelled) setDataLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [notify]);

  // Keep the timer across page changes and refreshes.
  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(timer));
    } catch {
      // Private browsing can block local storage. The timer still works for this visit.
    }
  }, [timer, storageKey]);

  // Keep the chosen timer lengths across visits.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        DURATIONS_STORAGE_KEY,
        JSON.stringify({
          focus: Math.round(durations.focus / 60),
          short: Math.round(durations.short / 60),
          long: Math.round(durations.long / 60),
        }),
      );
    } catch {
      // Private browsing can block local storage. The chosen times still work for this visit.
    }
  }, [durations]);

  const updateDurations = useCallback((minutes: Record<TimerMode, number>): boolean => {
    if (timerRef.current.running) return false;
    const next: Record<TimerMode, number> = {
      focus: clampMinutes('focus', minutes.focus) * 60,
      short: clampMinutes('short', minutes.short) * 60,
      long: clampMinutes('long', minutes.long) * 60,
    };
    setDurations(next);
    setTimer((previous) => ({
      ...previous,
      remaining: next[previous.mode],
      endAt: null,
    }));
    return true;
  }, []);

  // Show other people in the room what you are doing.
  useEffect(() => {
    let kind: MemberStatus['kind'] = 'idle';
    if (timer.running) kind = timer.mode === 'focus' ? 'focus' : 'break';
    setSocketStatus({
      kind,
      endsAt: kind === 'idle' ? null : timer.endAt,
      taskTitle: kind === 'focus' ? (timer.selectedTask?.title ?? null) : null,
    });
  }, [timer.mode, timer.running, timer.endAt, timer.selectedTask, setSocketStatus]);

  // If a selected task was completed or removed, stop showing it as the focus task.
  useEffect(() => {
    if (dataLoading) return;
    const selected = timer.selectedTask;
    if (!selected) return;
    if (!tasks.some((task) => task.id === selected.id && !task.done)) {
      setTimer((previous) =>
        previous.selectedTask?.id === selected.id ? { ...previous, selectedTask: null } : previous,
      );
    }
  }, [tasks, timer.selectedTask, dataLoading]);

  const finishRound = useCallback(
    async (finishedMode: TimerMode, finishedRound: number, finishedTask: SelectedTask | null) => {
      playChime();

      if (finishedMode === 'focus') {
        const next = nextPhase('focus', finishedRound);
        const nextRound = next.round;
        const nextMode = next.mode;
        setTimer((previous) => ({
          ...previous,
          mode: nextMode,
          remaining: durationsRef.current[nextMode],
          running: false,
          endAt: null,
          round: nextRound,
        }));

        try {
          const result = await api.logSession(durationsRef.current.focus, finishedTask?.id ?? null);
          setDashboard(result.dashboard);
          setLastCompletedAt(Date.now());
          // Keep the task time labels in step with the new round.
          api
            .tasks()
            .then((tasksResult) => setTasks(sortTasks(tasksResult.tasks)))
            .catch(() => undefined);
          notify(
            nextRound === 0
              ? 'Focus round saved. Take a long break.'
              : 'Focus round saved. Take a short break.',
            'success',
          );
        } catch (error) {
          notify(
            error instanceof ApiError ? error.message : 'The round finished, but it could not be saved.',
            'error',
          );
        }
        return;
      }

      setTimer((previous) => ({
        ...previous,
        mode: 'focus',
        remaining: durationsRef.current.focus,
        running: false,
        endAt: null,
      }));
      notify('Break is over. Start a focus round when you are ready.', 'info');
    },
    [notify],
  );

  // Use an end timestamp instead of counting down state, so the timer stays accurate.
  useEffect(() => {
    if (!timer.running || timer.endAt == null) return;
    const endAt = timer.endAt;
    const finishedMode = timer.mode;
    const finishedRound = timer.round;
    const finishedTask = timer.selectedTask;

    const tick = () => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      if (left <= 0) {
        if (completingRef.current) return;
        completingRef.current = true;
        void finishRound(finishedMode, finishedRound, finishedTask).finally(() => {
          completingRef.current = false;
        });
        return;
      }
      setTimer((previous) => (previous.remaining === left ? previous : { ...previous, remaining: left }));
    };

    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [timer.running, timer.endAt, timer.mode, timer.round, timer.selectedTask, finishRound]);

  const switchMode = useCallback((mode: TimerMode) => {
    setTimer((previous) => {
      if (previous.running || previous.mode === mode) return previous;
      return { ...previous, mode, remaining: durationsRef.current[mode], endAt: null };
    });
  }, []);

  const toggleTimer = useCallback(() => {
    setTimer((previous) => {
      if (previous.running) {
        const left = previous.endAt
          ? Math.max(1, Math.ceil((previous.endAt - Date.now()) / 1000))
          : previous.remaining;
        return { ...previous, remaining: left, running: false, endAt: null };
      }
      const seconds = previous.remaining > 0 ? previous.remaining : durationsRef.current[previous.mode];
      return { ...previous, remaining: seconds, running: true, endAt: Date.now() + seconds * 1000 };
    });
  }, []);

  const resetTimer = useCallback(() => {
    setTimer((previous) => ({
      ...previous,
      remaining: durationsRef.current[previous.mode],
      running: false,
      endAt: null,
    }));
  }, []);

  // Move to the next phase without logging any time.
  const skipTimer = useCallback(() => {
    const current = timerRef.current;
    if (completingRef.current) return;
    const next = nextPhase(current.mode, current.round);
    setTimer((previous) => ({
      ...previous,
      mode: next.mode,
      remaining: durationsRef.current[next.mode],
      running: false,
      endAt: null,
      round: next.round,
    }));
    notify(
      current.mode === 'focus'
        ? `Focus round skipped. Nothing was logged. Next up: ${next.mode === 'long' ? 'long break' : 'short break'}.`
        : 'Break skipped. Ready for a focus round.',
      'info',
    );
  }, [notify]);

  // End a focus block early and save the real focused time to the selected task.
  const finishFocusEarly = useCallback(async () => {
    const current = timerRef.current;
    if (current.mode !== 'focus' || completingRef.current) return;
    // Use the live end time when running so the saved seconds are exact.
    const liveRemaining =
      current.running && current.endAt != null
        ? Math.max(0, Math.ceil((current.endAt - Date.now()) / 1000))
        : current.remaining;
    const elapsed = focusElapsedSeconds(durationsRef.current.focus, liveRemaining);
    if (elapsed < 60) {
      notify('Focus for at least one minute before you log time.', 'info');
      return;
    }

    completingRef.current = true;
    const next = nextPhase('focus', current.round);
    const nextRound = next.round;
    const nextMode = next.mode;
    const task = current.selectedTask;
    setTimer((previous) => ({
      ...previous,
      mode: nextMode,
      remaining: durationsRef.current[nextMode],
      running: false,
      endAt: null,
      round: nextRound,
    }));

    try {
      const result = await api.logSession(elapsed, task?.id ?? null);
      setDashboard(result.dashboard);
      setLastCompletedAt(Date.now());
      // Keep the task time labels in step with the new round.
      api
        .tasks()
        .then((tasksResult) => setTasks(sortTasks(tasksResult.tasks)))
        .catch(() => undefined);
      notify(
        `Logged ${formatDuration(elapsed)}${task ? ` on "${task.title}"` : ''}. Take a break.`,
        'success',
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : 'Could not save that focus time.',
        'error',
      );
    } finally {
      completingRef.current = false;
    }
  }, [notify]);

  const selectTask = useCallback(
    (taskId: number | null) => {
      setTimer((previous) => {
        if (taskId === null) return { ...previous, selectedTask: null };
        const task = tasks.find((item) => item.id === taskId && !item.done);
        if (!task) return previous;
        return { ...previous, selectedTask: { id: task.id, title: task.title } };
      });
    },
    [tasks],
  );

  const addTask = useCallback(async (title: string) => {
    const result = await api.addTask(title);
    setTasks((previous) => sortTasks([result.task, ...previous]));
  }, []);

  const renameTask = useCallback(async (taskId: number, title: string) => {
    const result = await api.renameTask(taskId, title);
    setTasks((previous) => sortTasks(previous.map((task) => (task.id === taskId ? result.task : task))));
    setDashboard(result.dashboard);
    setTimer((previous) =>
      previous.selectedTask?.id === taskId
        ? { ...previous, selectedTask: { id: result.task.id, title: result.task.title } }
        : previous,
    );
  }, []);

  const setTaskDone = useCallback(
    async (taskId: number, done: boolean) => {
      const result = await api.setTaskDone(taskId, done);
      setTasks((previous) => sortTasks(previous.map((task) => (task.id === taskId ? result.task : task))));
      setDashboard(result.dashboard);
      if (done) {
        setTimer((previous) =>
          previous.selectedTask?.id === taskId ? { ...previous, selectedTask: null } : previous,
        );
        const took = result.task.trackedSeconds;
        notify(
          took > 0
            ? `"${result.task.title}" done in ${formatDuration(took)}.`
            : `"${result.task.title}" marked done.`,
          'success',
        );
      }
    },
    [notify],
  );

  const deleteTask = useCallback(async (taskId: number) => {
    const result = await api.deleteTask(taskId);
    setTasks((previous) => previous.filter((task) => task.id !== taskId));
    setDashboard(result.dashboard);
    setTimer((previous) =>
      previous.selectedTask?.id === taskId ? { ...previous, selectedTask: null } : previous,
    );
  }, []);

  const value = useMemo<StudyContextValue>(
    () => ({
      mode: timer.mode,
      remaining: timer.remaining,
      totalSeconds: durations[timer.mode],
      durations,
      updateDurations,
      running: timer.running,
      round: timer.round,
      selectedTask: timer.selectedTask,
      tasks,
      dashboard,
      dataLoading,
      lastCompletedAt,
      notice,
      notify,
      dismissNotice,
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
    }),
    [
      timer.mode,
      timer.remaining,
      timer.running,
      timer.round,
      timer.selectedTask,
      durations,
      updateDurations,
      tasks,
      dashboard,
      dataLoading,
      lastCompletedAt,
      notice,
      notify,
      dismissNotice,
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
    ],
  );

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}

export function useStudy(): StudyContextValue {
  const context = useContext(StudyContext);
  if (!context) throw new Error('useStudy must be used inside PomodoroProvider');
  return context;
}
