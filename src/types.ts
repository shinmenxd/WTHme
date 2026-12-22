export type User = {
  id: number;
  username: string;
  displayName: string;
  avatar: string | null;
  hideFromCompare?: boolean;
  /** Consent: PC tracker / browser helper recording. Null until asked. */
  autoTracking?: boolean | null;
  /** Consent: room members see what I am running. Null until asked. */
  shareActivity?: boolean | null;
  soundsEnabled?: boolean;
  email?: string | null;
  emailVerified?: boolean;
  timezone?: string;
  isAdmin?: boolean;
  hasPassword?: boolean;
};

export type AccountSession = {
  id: string;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
};

export type Task = {
  id: number;
  title: string;
  done: boolean;
  createdAt: string;
  completedAt: string | null;
  trackedSeconds: number;
};

export type Dashboard = {
  todayFocusSeconds: number;
  todayFocusMinutes: number;
  todaySessions: number;
  todayTasksDone: number;
  streak: number;
};

export type DailyStat = {
  day: string;
  seconds: number;
  minutes: number;
  sessions: number;
  tasksDone: number;
};

export type Range = 'today' | 'week' | 'all';

export type LeaderboardRow = {
  rank: number | null;
  hidden?: boolean;
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
  focusSeconds: number;
  focusMinutes: number;
  sessions: number;
  tasksDone: number;
  streak: number;
  isMe: boolean;
};

export type FocusKind = 'idle' | 'focus' | 'break' | 'tracking';

export type MemberStatus = {
  kind: FocusKind;
  endsAt: number | null;
  /** Count-up (stopwatch) start time when kind is 'tracking'. */
  startedAt?: number | null;
  taskTitle: string | null;
};

export type RoomRole = 'owner' | 'moderator' | 'member';

export type RoomMember = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
  role?: RoomRole;
  voice: boolean;
  speaking?: boolean;
  /** True when the tab/app is closed but their watch is still running. */
  away?: boolean;
  status: MemberStatus;
};

export type RoomMemberRecord = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
  role: RoomRole;
  joinedAt: string;
  banned: boolean;
  bannedAt: string | null;
  banReason: string | null;
};

export type RoomTimer = {
  status: 'idle' | 'running' | 'paused';
  phase: 'focus' | 'short_break' | 'long_break';
  round: number;
  durationSeconds: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  endsAt: number | null;
  durations: {
    focusSeconds: number;
    shortBreakSeconds: number;
    longBreakSeconds: number;
    longBreakEvery: number;
  };
  runId: string | null;
  updatedAt: number | null;
};

export type RoomInvite = {
  id: number;
  roomId: number;
  createdBy: number | null;
  createdAt: string;
  expiresAt: number | null;
  maxUses: number | null;
  uses: number;
  revokedAt: string | null;
  active?: boolean;
};

export type RoomState = {
  id: number;
  name: string;
  visibility: 'public' | 'private';
  createdBy: number | null;
  ownerId: number | null;
  createdAt: string;
  memberCount: number;
  timer: RoomTimer;
  members: RoomMember[];
  role?: RoomRole | null;
  isMember?: boolean;
};

export type RoomSummary = Omit<RoomState, 'members'> & {
  onlineCount: number;
  members: RoomMember[];
  banned?: boolean;
};

export type RoomDetails = Omit<RoomState, 'members'> & {
  members?: RoomMemberRecord[];
};

export type ChatUser = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
};

export type DirectoryUser = ChatUser & {
  online: boolean;
  away?: boolean;
  status?: MemberStatus;
};

export type GroupCallInfo = {
  count: number;
  members: ChatUser[];
};

export type IncomingCall = {
  callKey: string;
  from: ChatUser;
};

export type ActiveCall =
  | { scope: 'room'; roomId: number }
  | { scope: 'dm'; target: ChatUser };

export type ChatMessage = {
  id: number;
  senderId: number;
  senderName: string;
  senderAvatar: string | null;
  recipientId: number | null;
  roomId: number | null;
  body: string;
  createdAt: string;
};

export type PeerInfo = {
  userId: number;
  username?: string;
  displayName: string;
  avatar?: string | null;
  stream: MediaStream | null;
  screenStream?: MediaStream | null;
  state: RTCPeerConnectionState;
  speaking?: boolean;
};

export type ActivityKind = 'tool' | 'website' | 'course' | 'book' | 'game' | 'other';

export type ActivityEntry = {
  id: number;
  kind: ActivityKind;
  name: string;
  topic: string;
  seconds: number;
  day: string;
  source: 'manual' | 'tracker';
  createdAt: string;
};

export type ActivityRange = 'week' | 'month' | 'all';

export type ActivitySummary = {
  range: ActivityRange;
  totalSeconds: number;
  manualSeconds: number;
  autoSeconds: number;
  entries: number;
  toolsCount: number;
  topicsCount: number;
  byKind: { kind: ActivityKind; seconds: number; entries: number }[];
  byName: {
    name: string;
    kind: ActivityKind;
    seconds: number;
    manualSeconds: number;
    autoSeconds: number;
    entries: number;
  }[];
  topics: { topic: string; seconds: number; entries: number }[];
  byDay: { day: string; seconds: number }[];
};

export type ShareInfo = {
  /** Plain-text link token, only present right after it is created. */
  shareToken: string | null;
  shareEnabled?: boolean;
  shareExpiresAt?: number | null;
  trackerTokenSet: boolean;
  /** Plain-text token. Only present right after it was made, never on reload. */
  trackerToken?: string | null;
};

export type PublicShareData = {
  profile: { displayName: string; username: string; avatar: string | null; joinedAt: string };
  focus: {
    totalSeconds: number;
    sessions: number;
    tasksDone: number;
    streak: number;
    weekSeconds: number;
    weekByDay: { day: string; seconds: number }[];
  };
  learning: {
    totalSeconds: number;
    manualSeconds: number;
    autoSeconds: number;
    entries: number;
    toolsCount: number;
    byKind: { kind: ActivityKind; seconds: number; entries: number }[];
    byName: { name: string; kind: ActivityKind; seconds: number; entries: number }[];
    topics: { topic: string; seconds: number; entries: number }[];
    byDay: { day: string; seconds: number }[];
  };
  recent: ActivityEntry[];
};

export type NoticeTone = 'success' | 'error' | 'info';

export type Notice = {
  id: number;
  text: string;
  tone: NoticeTone;
};


export type BlockedUser = ChatUser & { blockedAt: string };

export type FriendEntry = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
  since: string;
};

export type FriendsList = {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
};

export type ReportReason = 'spam' | 'harassment' | 'abuse' | 'inappropriate' | 'impersonation' | 'other';

export type AdminReport = {
  id: number;
  reporterId: number | null;
  reporterName: string | null;
  targetType: 'user' | 'message' | 'room';
  targetId: string;
  reason: ReportReason;
  details: string | null;
  status: 'open' | 'actioned' | 'dismissed';
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: number | null;
  resolution: string | null;
};
