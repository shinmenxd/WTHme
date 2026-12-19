export type User = {
  id: number;
  username: string;
  displayName: string;
  avatar: string | null;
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
  rank: number;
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

export type FocusKind = 'idle' | 'focus' | 'break';

export type MemberStatus = {
  kind: FocusKind;
  endsAt: number | null;
  taskTitle: string | null;
};

export type RoomMember = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
  voice: boolean;
  status: MemberStatus;
};

export type RoomState = {
  id: number;
  name: string;
  createdBy: number | null;
  createdAt: string;
  members: RoomMember[];
};

export type RoomSummary = {
  id: number;
  name: string;
  createdBy: number | null;
  createdAt: string;
  onlineCount: number;
  members: RoomMember[];
};

export type ChatUser = {
  userId: number;
  username: string;
  displayName: string;
  avatar: string | null;
};

export type DirectoryUser = ChatUser & { online: boolean };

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
  | { scope: 'group' }
  | { scope: 'dm'; target: ChatUser };

export type ChatMessage = {
  id: number;
  senderId: number;
  senderName: string;
  senderAvatar: string | null;
  recipientId: number | null;
  body: string;
  createdAt: string;
};

export type PeerInfo = {
  userId: number;
  username?: string;
  displayName: string;
  avatar?: string | null;
  stream: MediaStream | null;
  state: RTCPeerConnectionState;
};

export type ActivityKind = 'tool' | 'website' | 'course' | 'book' | 'other';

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
  entries: number;
  toolsCount: number;
  topicsCount: number;
  byKind: { kind: ActivityKind; seconds: number; entries: number }[];
  byName: { name: string; kind: ActivityKind; seconds: number; entries: number }[];
  topics: { topic: string; seconds: number; entries: number }[];
  byDay: { day: string; seconds: number }[];
};

export type ShareInfo = {
  shareToken: string | null;
  trackerToken: string | null;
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
