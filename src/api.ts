import type {
  ActivityEntry,
  ActivityKind,
  ActivityRange,
  ActivitySummary,
  ChatMessage,
  DailyStat,
  Dashboard,
  LeaderboardRow,
  PublicShareData,
  Range,
  RoomState,
  ShareInfo,
  Task,
  User,
} from './types';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }

  let data: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Something went wrong. Please try again.';
    throw new ApiError(message, response.status);
  }

  return data as T;
}

export const api = {
  me: () => request<{ user: User }>('/api/auth/me'),

  oauthProviders: () => request<{ google: boolean; github: boolean }>('/api/auth/providers'),

  register: (input: { username: string; displayName: string; password: string }) =>
    request<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: { username: string; password: string }) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  updateProfile: (input: {
    username: string;
    displayName: string;
    avatar: string | null;
    hideFromCompare?: boolean;
  }) =>
    request<{ user: User }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  dashboard: () => request<Dashboard>('/api/dashboard'),

  dailyStats: (days = 7) =>
    request<{ days: DailyStat[]; totalSeconds: number }>(`/api/stats/daily?days=${days}`),

  tasks: () => request<{ tasks: Task[] }>('/api/tasks'),

  addTask: (title: string) =>
    request<{ task: Task }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),

  setTaskDone: (id: number, done: boolean) =>
    request<{ task: Task; dashboard: Dashboard }>(`/api/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ done }),
    }),

  renameTask: (id: number, title: string) =>
    request<{ task: Task; dashboard: Dashboard }>(`/api/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),

  deleteTask: (id: number) =>
    request<{ ok: true; dashboard: Dashboard }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  logSession: (durationSeconds: number, taskId: number | null) =>
    request<{
      session: { id: number; durationSeconds: number; durationMinutes: number; endedAt: string };
      dashboard: Dashboard;
    }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ durationSeconds, taskId }),
    }),

  leaderboard: (range: Range) =>
    request<{ range: Range; rows: LeaderboardRow[] }>(`/api/leaderboard?range=${range}`),

  chatMessages: (withUserId: number | null) =>
    request<{ messages: ChatMessage[] }>(
      `/api/chat/messages?with=${withUserId == null ? 'group' : withUserId}`,
    ),

  createRoom: (name: string) =>
    request<{ room: RoomState }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  activityEntries: () => request<{ entries: ActivityEntry[] }>('/api/activity'),

  activitySummary: (range: ActivityRange) =>
    request<ActivitySummary>(`/api/activity/summary?range=${range}`),

  addActivity: (input: {
    kind: ActivityKind;
    name: string;
    topic: string;
    minutes: number;
    day?: string;
  }) =>
    request<{ entry: ActivityEntry }>('/api/activity', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /** Only metadata can change. Recorded time and day are fixed after creation. */
  updateActivity: (id: number, input: { kind: ActivityKind; name: string; topic: string }) =>
    request<{ entry: ActivityEntry }>(`/api/activity/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteActivity: (id: number) =>
    request<{ ok: true }>(`/api/activity/${id}`, { method: 'DELETE' }),

  clearAutoActivities: () =>
    request<{ ok: true; removed: number }>('/api/activity/auto', { method: 'DELETE' }),

  shareInfo: () => request<ShareInfo>('/api/share'),

  enableShare: () =>
    request<{ shareToken: string; trackerToken: string | null; trackerTokenSet: boolean }>(
      '/api/share',
      { method: 'POST' },
    ),

  disableShare: () => request<{ ok: true }>('/api/share', { method: 'DELETE' }),

  rotateTrackerToken: () =>
    request<{ trackerToken: string; trackerTokenSet: boolean }>('/api/tracker/token', {
      method: 'POST',
    }),

  revokeTrackerToken: () =>
    request<{ ok: true; trackerTokenSet: boolean }>('/api/tracker/token', { method: 'DELETE' }),

  voiceConfig: () => request<{ iceServers: RTCIceServer[] }>('/api/voice/config'),

  publicShare: (token: string) =>
    request<PublicShareData>(`/api/public/share/${encodeURIComponent(token)}`),
};
