import type {
  AccountSession,
  ActivityEntry,
  ActivityKind,
  ActivityRange,
  ActivitySummary,
  AdminReport,
  BlockedUser,
  ChatMessage,
  DailyStat,
  Dashboard,
  FriendsList,
  LeaderboardRow,
  PublicShareData,
  Range,
  ReportReason,
  RoomDetails,
  RoomInvite,
  RoomMemberRecord,
  RoomRole,
  ShareInfo,
  Task,
  User,
} from './types';

export class ApiError extends Error {
  status: number;
  /** Machine-readable error code from the server, when it sends one. */
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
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
    const code =
      data && typeof data === 'object' && 'code' in data && typeof data.code === 'string'
        ? data.code
        : undefined;
    throw new ApiError(message, response.status, code);
  }

  return data as T;
}

export const api = {
  me: () => request<{ user: User }>('/api/auth/me'),

  oauthProviders: () => request<{ google: boolean; github: boolean; discord: boolean }>('/api/auth/providers'),

  register: (input: {
    username: string;
    displayName: string;
    password: string;
    email?: string;
    timezone?: string;
  }) =>
    request<{ user: User; emailVerificationSent?: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  login: (input: { username: string; password: string }) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  verifyEmail: (token: string) =>
    request<{ ok: true }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  forgotPassword: (email: string) =>
    request<{ ok: true; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPasswordStatus: (token: string) =>
    request<{ valid: boolean }>(`/api/auth/reset-password/${encodeURIComponent(token)}`),

  resetPassword: (token: string, password: string) =>
    request<{ ok: true }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),

  setAccountEmail: (email: string, currentPassword: string) =>
    request<{ email: string; emailVerified: boolean; verificationSent: boolean }>('/api/account/email', {
      method: 'POST',
      body: JSON.stringify({ email, currentPassword }),
    }),

  resendEmailVerification: () =>
    request<{ ok: true; verificationSent?: boolean; alreadyVerified?: boolean }>(
      '/api/account/email/resend',
      { method: 'POST' },
    ),

  changePassword: (currentPassword: string, newPassword: string, confirmationCode?: string) =>
    request<{ ok: true; revokedOtherSessions: number }>('/api/account/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword, confirmationCode }),
    }),

  // Asks the server to email a one-time confirmation code. The server
  // answers 403 with code "confirmation_required" once the code is sent,
  // so callers treat that ApiError as "check your email".
  requestAccountConfirmation: (purpose: 'set-password' | 'delete-account') =>
    request<{ ok: true }>('/api/account/confirmation', {
      method: 'POST',
      body: JSON.stringify({ purpose }),
    }),

  accountSessions: () => request<{ sessions: AccountSession[] }>('/api/account/sessions'),

  revokeSession: (id: string, currentPassword: string) =>
    request<{ ok: true; signedOutCurrent: boolean }>(`/api/account/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ currentPassword }),
    }),

  revokeOtherSessions: (currentPassword: string) =>
    request<{ ok: true; revoked: number }>('/api/account/sessions/others', {
      method: 'DELETE',
      body: JSON.stringify({ currentPassword }),
    }),

  deleteAccount: (confirmation: string, password: string, confirmationCode?: string) =>
    request<{ ok: true }>('/api/account', {
      method: 'DELETE',
      body: JSON.stringify({ confirmation, password, confirmationCode }),
    }),

  updateProfile: (input: {
    username: string;
    displayName: string;
    avatar: string | null;
    hideFromCompare?: boolean;
    timezone?: string;
  }) =>
    request<{ user: User }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  updatePrivacy: (input: {
    autoTracking?: boolean;
    shareActivity?: boolean;
    soundsEnabled?: boolean;
  }) =>
    request<{ user: User }>('/api/account/privacy', {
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

  // Retries reuse the same idempotency key, so a timeout-then-retry (or a
  // second tab finishing the same stored timer) can never double-count,
  // and a flaky connection does not silently lose the finished round.
  logSession: async (
    durationSeconds: number,
    taskId: number | null,
    idempotencyKey?: string,
  ) => {
    const key =
      idempotencyKey ??
      `personal:${Date.now()}:${Math.random().toString(36).slice(2, 12)}`;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await request<{
          session: { id: number; durationSeconds: number; durationMinutes: number; endedAt: string };
          dashboard: Dashboard;
        }>('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ durationSeconds, taskId, idempotencyKey: key }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        lastError = error;
        const retryable =
          error instanceof ApiError && (error.status === 0 || error.status >= 500);
        if (!retryable || attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
    throw lastError;
  },

  leaderboard: (range: Range) =>
    request<{
      range: Range;
      rows: LeaderboardRow[];
      total: number;
      me: LeaderboardRow | null;
    }>(`/api/leaderboard?range=${range}`),

  chatMessages: (withUserId: number, beforeId?: number) =>
    request<{ messages: ChatMessage[]; hasMore: boolean; nextBeforeId: number | null }>(
      `/api/chat/messages?with=${withUserId}${beforeId ? `&beforeId=${beforeId}` : ''}`,
    ),

  roomMessages: (roomId: number, beforeId?: number) =>
    request<{ messages: ChatMessage[]; hasMore: boolean; nextBeforeId: number | null }>(
      `/api/rooms/${roomId}/messages${beforeId ? `?beforeId=${beforeId}` : ''}`,
    ),

  createRoom: (name: string, visibility: 'public' | 'private' = 'public') =>
    request<{ room: RoomDetails }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name, visibility }),
    }),

  room: (roomId: number) => request<{ room: RoomDetails }>(`/api/rooms/${roomId}`),

  updateRoom: (roomId: number, input: { name?: string; visibility?: 'public' | 'private' }) =>
    request<{ room: RoomDetails }>(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteRoom: (roomId: number) =>
    request<{ ok: true }>(`/api/rooms/${roomId}`, { method: 'DELETE' }),

  joinRoom: (roomId: number) =>
    request<{ room: RoomDetails; joined: boolean }>(`/api/rooms/${roomId}/join`, { method: 'POST' }),

  leaveRoomMembership: (roomId: number) =>
    request<{ ok: true }>(`/api/rooms/${roomId}/leave`, { method: 'POST' }),

  roomMembers: (roomId: number) =>
    request<{ members: RoomMemberRecord[] }>(`/api/rooms/${roomId}/members`),

  setRoomMemberRole: (roomId: number, userId: number, role: Exclude<RoomRole, 'owner'>) =>
    request<{ membership: RoomMemberRecord }>(`/api/rooms/${roomId}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  removeRoomMember: (roomId: number, userId: number) =>
    request<{ ok: true }>(`/api/rooms/${roomId}/members/${userId}`, { method: 'DELETE' }),

  setRoomMemberBan: (roomId: number, userId: number, banned: boolean) =>
    request<{ banned: boolean }>(`/api/rooms/${roomId}/members/${userId}/ban`, {
      method: 'POST',
      body: JSON.stringify({ banned }),
    }),

  transferRoom: (roomId: number, userId: number) =>
    request<{ room: RoomDetails }>(`/api/rooms/${roomId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  roomInvites: (roomId: number) =>
    request<{ invites: RoomInvite[] }>(`/api/rooms/${roomId}/invites`),

  createRoomInvite: (roomId: number, expiresInHours: number, maxUses: number | null) =>
    request<{ invite: RoomInvite; token: string }>(`/api/rooms/${roomId}/invites`, {
      method: 'POST',
      body: JSON.stringify({ expiresInHours, maxUses }),
    }),

  revokeRoomInvite: (roomId: number, inviteId: number) =>
    request<{ ok: true }>(`/api/rooms/${roomId}/invites/${inviteId}`, { method: 'DELETE' }),

  acceptRoomInvite: (token: string) =>
    request<{ room: RoomDetails; joined: boolean }>(`/api/invites/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
    }),

  blockedUsers: () => request<{ blocked: BlockedUser[] }>('/api/blocks'),

  blockUser: (userId: number) =>
    request<{ ok: true }>('/api/blocks', { method: 'POST', body: JSON.stringify({ userId }) }),

  unblockUser: (userId: number) =>
    request<{ ok: true }>(`/api/blocks/${userId}`, { method: 'DELETE' }),

  report: (input: {
    targetType: 'user' | 'message' | 'room';
    targetId: number;
    reason: ReportReason;
    details?: string;
  }) =>
    request<{ ok: true; reportId: number }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  adminReports: (status?: AdminReport['status']) =>
    request<{ reports: AdminReport[] }>(`/api/admin/reports${status ? `?status=${status}` : ''}`),

  adminReportAction: (id: number, action: string) =>
    request<{ ok: true; report: AdminReport }>(`/api/admin/reports/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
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

  enableShare: (currentPassword: string) =>
    request<{
      shareToken: string;
      shareEnabled: boolean;
      shareExpiresAt: number | null;
      trackerToken: string | null;
      trackerTokenSet: boolean;
    }>(
      '/api/share',
      { method: 'POST', body: JSON.stringify({ currentPassword }) },
    ),

  disableShare: () => request<{ ok: true }>('/api/share', { method: 'DELETE' }),

  rotateTrackerToken: (currentPassword: string) =>
    request<{ trackerToken: string; trackerTokenSet: boolean }>('/api/tracker/token', {
      method: 'POST',
      body: JSON.stringify({ currentPassword }),
    }),

  revokeTrackerToken: () =>
    request<{ ok: true; trackerTokenSet: boolean }>('/api/tracker/token', { method: 'DELETE' }),

  voiceConfig: () => request<{ iceServers: RTCIceServer[] }>('/api/voice/config'),

  friends: () => request<FriendsList>('/api/friends'),

  sendFriendRequest: (username: string) =>
    request<{ ok: true; accepted: boolean; username: string }>('/api/friends/request', {
      method: 'POST',
      body: JSON.stringify({ username }),
    }),

  respondFriendRequest: (userId: number, accept: boolean) =>
    request<{ ok: true; accepted: boolean }>('/api/friends/respond', {
      method: 'POST',
      body: JSON.stringify({ userId, accept }),
    }),

  removeFriend: (userId: number) =>
    request<{ ok: true }>(`/api/friends/${userId}`, { method: 'DELETE' }),

  publicShare: (token: string) =>
    request<PublicShareData>(`/api/public/share/${encodeURIComponent(token)}`),

  exportAccount: async (currentPassword: string) => {
    const response = await fetch('/api/account/export', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword }),
    });
    if (!response.ok) {
      let message = 'Could not export your data.';
      let code: string | undefined;
      try {
        const data = (await response.json()) as { error?: string; code?: string };
        if (data.error) message = data.error;
        code = data.code;
      } catch {
        // Keep the plain message above.
      }
      throw new ApiError(message, response.status, code);
    }
    return response.blob();
  },
};
