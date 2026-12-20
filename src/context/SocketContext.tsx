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
import { api } from '../api';
import { playStartChime, playStopChime } from '../lib/chime';
import { useAuth } from './AuthContext';
import type {
  ActiveCall,
  ChatMessage,
  ChatUser,
  DirectoryUser,
  IncomingCall,
  MemberStatus,
  PeerInfo,
  RoomState,
  RoomSummary,
} from '../types';

type ConnectionState = 'connecting' | 'online' | 'offline' | 'replaced';

export type TypingUser = {
  userId: number;
  displayName: string;
  avatar: string | null;
  /** Room the typing is happening in, or null for a direct chat with you. */
  roomId: number | null;
};

type SocketContextValue = {
  connection: ConnectionState;
  lobby: RoomSummary[];
  activeRoom: RoomState | null;
  socketError: string | null;
  directory: DirectoryUser[];
  incomingCall: IncomingCall | null;
  activeCall: ActiveCall | null;
  voiceOn: boolean;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  voiceBusy: boolean;
  voiceError: string | null;
  sharingScreen: boolean;
  screenQuality: ScreenQualityId;
  setScreenQuality: (quality: ScreenQualityId) => Promise<void>;
  localScreenStream: MediaStream | null;
  peers: PeerInfo[];
  joinRoom: (roomId: number) => void;
  leaveRoom: () => void;
  startVoice: () => Promise<void>;
  stopVoice: () => void;
  toggleMute: () => void;
  toggleDeafen: () => void;
  toggleScreenShare: () => Promise<void>;
  setStatus: (status: MemberStatus) => void;
  startDirectCall: (target: ChatUser) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => void;
  sendChat: (toUserId: number, body: string) => boolean;
  sendRoomChat: (roomId: number, body: string) => boolean;
  typingUsers: TypingUser[];
  sendTyping: (target: { roomId: number } | { toUserId: number }, typing: boolean) => void;
  controlRoomTimer: (roomId: number, action: string, durations?: Record<string, number>) => boolean;
  subscribeChat: (listener: (message: ChatMessage) => void) => () => void;
};

const SocketContext = createContext<SocketContextValue | null>(null);

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export type ScreenQualityId = '480p15' | '720p15' | '720p30' | '1080p30' | '1080p60';

export const SCREEN_QUALITIES: Record<
  ScreenQualityId,
  { label: string; width: number; height: number; fps: number; bitrate: number }
> = {
  '480p15': { label: '480p · 15 FPS · Light', width: 854, height: 480, fps: 15, bitrate: 500_000 },
  '720p15': { label: '720p · 15 FPS · Balanced', width: 1280, height: 720, fps: 15, bitrate: 900_000 },
  '720p30': { label: '720p · 30 FPS · Smooth', width: 1280, height: 720, fps: 30, bitrate: 1_800_000 },
  '1080p30': { label: '1080p · 30 FPS · Sharp', width: 1920, height: 1080, fps: 30, bitrate: 3_500_000 },
  '1080p60': { label: '1080p · 60 FPS · Ultra', width: 1920, height: 1080, fps: 60, bitrate: 6_000_000 },
};

type PeerIdentity = { userId: number; displayName: string; username?: string; avatar?: string | null };

function peerFrom(value: unknown): ChatUser | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<ChatUser>;
  if (typeof candidate.userId !== 'number' || typeof candidate.displayName !== 'string') return null;
  return {
    userId: candidate.userId,
    displayName: candidate.displayName,
    username: typeof candidate.username === 'string' ? candidate.username : '',
    avatar: typeof candidate.avatar === 'string' ? candidate.avatar : null,
  };
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [lobby, setLobby] = useState<RoomSummary[]>([]);
  const [activeRoom, setActiveRoom] = useState<RoomState | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [sharingScreen, setSharingScreen] = useState(false);
  const [screenQuality, setScreenQualityState] = useState<ScreenQualityId>(() => {
    try {
      const saved = window.localStorage.getItem('wthme-screen-quality');
      return saved && saved in SCREEN_QUALITIES ? (saved as ScreenQualityId) : '720p15';
    } catch {
      return '720p15';
    }
  });
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const activeRoomIntentRef = useRef<number | null>(null);
  const activeRoomRef = useRef<RoomState | null>(null);
  const statusRef = useRef<MemberStatus>({ kind: 'idle', endsAt: null, taskTitle: null });
  const voiceOnRef = useRef(false);
  const voiceBusyRef = useRef(false);
  const mutedRef = useRef(false);
  const deafenedRef = useRef(false);
  const speakingRef = useRef(false);
  const speakingCleanupRef = useRef<(() => void) | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>(ICE_SERVERS);
  const activeCallRef = useRef<ActiveCall | null>(null);
  const incomingCallRef = useRef<IncomingCall | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenQualityRef = useRef<ScreenQualityId>('720p15');
  const peerIdentitiesRef = useRef<Map<number, PeerIdentity>>(new Map());
  const peerConnsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const chatListenersRef = useRef<Set<(message: ChatMessage) => void>>(new Set());
  const prevRoomTimerRef = useRef<{ roomId: number; status: string } | null>(null);
  const prevMemberKindsRef = useRef<Map<number, string>>(new Map());
  const lastRemoteChimeRef = useRef(0);
  const typingTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => { screenQualityRef.current = screenQuality; }, [screenQuality]);

  // Sound when anyone in the room starts or stops a watch: the shared room
  // timer, or a member's own focus/break timer (their status kind flips
  // between idle and focus/break). State is seeded silently on join so
  // watches that were already running do not chime, and your own personal
  // timer is skipped because it already chimes locally.
  useEffect(() => {
    if (!activeRoom) {
      prevRoomTimerRef.current = null;
      prevMemberKindsRef.current = new Map();
      return;
    }
    const roomId = activeRoom.id;
    const status = activeRoom.timer.status;
    const kinds = new Map(activeRoom.members.map((member) => [member.userId, member.status.kind]));

    if (!prevRoomTimerRef.current || prevRoomTimerRef.current.roomId !== roomId) {
      prevRoomTimerRef.current = { roomId, status };
      prevMemberKindsRef.current = kinds;
      return;
    }

    let chime: 'start' | 'stop' | null = null;
    const prevStatus = prevRoomTimerRef.current.status;
    if (prevStatus !== 'running' && status === 'running') chime = 'start';
    else if (prevStatus === 'running' && status !== 'running') chime = 'stop';

    if (!chime) {
      for (const [memberId, kind] of kinds) {
        if (memberId === userId) continue;
        const prevKind = prevMemberKindsRef.current.get(memberId);
        if (prevKind === undefined || prevKind === kind) continue;
        if (prevKind === 'idle' && kind !== 'idle') { chime = 'start'; break; }
        if (prevKind !== 'idle' && kind === 'idle') { chime = 'stop'; break; }
        chime = 'start'; // focus <-> break: a new watch started
        break;
      }
    }

    prevRoomTimerRef.current = { roomId, status };
    prevMemberKindsRef.current = kinds;

    if (chime && Date.now() - lastRemoteChimeRef.current > 600) {
      lastRemoteChimeRef.current = Date.now();
      if (chime === 'start') playStartChime();
      else playStopChime();
    }
  }, [activeRoom, userId]);

  const updateIncoming = useCallback((call: IncomingCall | null) => {
    incomingCallRef.current = call;
    setIncomingCall(call);
  }, []);

  const send = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  // Ice servers (STUN/TURN) come from the server so production can add TURN.
  useEffect(() => {
    if (userId == null) return;
    let cancelled = false;
    api
      .voiceConfig()
      .then((result) => {
        if (cancelled) return;
        if (Array.isArray(result.iceServers) && result.iceServers.length > 0) {
          iceServersRef.current = result.iceServers;
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const publishSpeaking = useCallback(
    (active: boolean) => {
      if (speakingRef.current === active) return;
      speakingRef.current = active;
      setSpeaking(active);
      send({ type: 'voice.speaking', speaking: active });
    },
    [send],
  );

  const stopSpeakingDetection = useCallback(() => {
    const cleanup = speakingCleanupRef.current;
    speakingCleanupRef.current = null;
    if (cleanup) cleanup();
    speakingRef.current = false;
    setSpeaking(false);
  }, []);

  const startSpeakingDetection = useCallback(
    (stream: MediaStream) => {
      stopSpeakingDetection();
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const context = new AudioCtx();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.6;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const interval = window.setInterval(() => {
          if (!localStreamRef.current) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let index = 0; index < data.length; index += 1) sum += data[index];
          const average = sum / data.length;
          const active = !(mutedRef.current || deafenedRef.current) && average > 12;
          publishSpeaking(active);
        }, 200);
        speakingCleanupRef.current = () => {
          window.clearInterval(interval);
          void context.close().catch(() => undefined);
        };
      } catch {
        // Speaking detection is an extra; calls still work when it is blocked.
      }
    },
    [publishSpeaking, stopSpeakingDetection],
  );

  const applyTrackState = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const enabled = !(mutedRef.current || deafenedRef.current);
    stream.getAudioTracks().forEach((track) => {
      track.enabled = enabled;
    });
  }, []);

  const clearRingTimer = useCallback(() => {
    if (ringTimerRef.current != null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  const closePeer = useCallback((peerId: number) => {
    const pc = peerConnsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      peerConnsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    peerIdentitiesRef.current.delete(peerId);
    setPeers((previous) => previous.filter((peer) => peer.userId !== peerId));
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const peerId of [...peerConnsRef.current.keys()]) closePeer(peerId);
    pendingIceRef.current.clear();
    setPeers([]);
  }, [closePeer]);

  const flushIce = useCallback(async (peerId: number, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(peerId);
    if (!queued || queued.length === 0 || !pc.remoteDescription) return;
    pendingIceRef.current.delete(peerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // A late or duplicate candidate is safe to ignore.
      }
    }
  }, []);

  const tuneScreenSender = useCallback(async (sender: RTCRtpSender) => {
    try {
      const params = sender.getParameters();
      params.degradationPreference = 'maintain-framerate';
      params.encodings = (params.encodings?.length ? params.encodings : [{}]).map((encoding) => ({
        ...encoding,
        maxBitrate: SCREEN_QUALITIES[screenQualityRef.current].bitrate,
        maxFramerate: SCREEN_QUALITIES[screenQualityRef.current].fps,
        scaleResolutionDownBy: Math.max(1, encoding.scaleResolutionDownBy ?? 1),
      }));
      await sender.setParameters(params);
    } catch {
      // Capture constraints still cap the share when sender tuning is unavailable.
    }
  }, []);

  const ensurePeer = useCallback(
    (peer: PeerIdentity): RTCPeerConnection | null => {
      let pc = peerConnsRef.current.get(peer.userId);
      if (pc) return pc;

      const stream = localStreamRef.current;
      if (!stream) return null;
      peerIdentitiesRef.current.set(peer.userId, peer);

      pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peerConnsRef.current.set(peer.userId, pc);
      setPeers((previous) =>
        previous.some((item) => item.userId === peer.userId)
          ? previous
          : [
              ...previous,
              {
                userId: peer.userId,
                username: peer.username,
                displayName: peer.displayName,
                avatar: peer.avatar ?? null,
                stream: null,
                screenStream: null,
                state: pc!.connectionState,
                speaking: false,
              },
            ],
      );

      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      const screen = screenStreamRef.current;
      if (screen) {
        for (const track of screen.getVideoTracks()) {
          const sender = pc.addTrack(track, screen);
          void tuneScreenSender(sender);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          send({ type: 'rtc.ice', to: peer.userId, candidate: event.candidate.toJSON() });
        }
      };
      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
        const isScreen = event.track.kind === 'video';
        if (isScreen) {
          event.track.onended = () => {
            setPeers((previous) =>
              previous.map((item) =>
                item.userId === peer.userId ? { ...item, screenStream: null } : item,
              ),
            );
          };
        }
        setPeers((previous) =>
          previous.map((item) =>
            item.userId === peer.userId
              ? isScreen
                ? { ...item, screenStream: remoteStream }
                : { ...item, stream: remoteStream }
              : item,
          ),
        );
      };
      pc.onconnectionstatechange = () => {
        if (!pc) return;
        const state = pc.connectionState;
        setPeers((previous) =>
          previous.map((item) => (item.userId === peer.userId ? { ...item, state } : item)),
        );
      };

      return pc;
    },
    [send, tuneScreenSender],
  );

  const makeOffer = useCallback(
    async (peer: PeerIdentity) => {
      const pc = ensurePeer(peer);
      if (!pc) return;
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ type: 'rtc.offer', to: peer.userId, sdp: pc.localDescription });
      } catch {
        setSocketError('Could not connect the call. Leave the call and join again.');
      }
    },
    [ensurePeer, send],
  );

  const stopScreenShare = useCallback(async (renegotiate = true) => {
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    setSharingScreen(false);
    setLocalScreenStream(null);
    if (!screen) return;
    const tracks = screen.getVideoTracks();
    for (const [peerId, pc] of peerConnsRef.current) {
      for (const sender of pc.getSenders()) {
        if (sender.track && tracks.includes(sender.track)) pc.removeTrack(sender);
      }
      if (renegotiate) {
        const identity = peerIdentitiesRef.current.get(peerId);
        if (identity) void makeOffer(identity);
      }
    }
    tracks.forEach((track) => track.stop());
  }, [makeOffer]);

  const setScreenQuality = useCallback(async (qualityId: ScreenQualityId) => {
    screenQualityRef.current = qualityId;
    setScreenQualityState(qualityId);
    try { window.localStorage.setItem('wthme-screen-quality', qualityId); } catch { /* private mode */ }
    const quality = SCREEN_QUALITIES[qualityId];
    const track = screenStreamRef.current?.getVideoTracks()[0];
    if (track) {
      try {
        await track.applyConstraints({
          width: { ideal: quality.width, max: quality.width },
          height: { ideal: quality.height, max: quality.height },
          frameRate: { ideal: quality.fps, max: quality.fps },
        });
      } catch { /* Some capture sources only change quality on restart. */ }
      for (const pc of peerConnsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track === track) await tuneScreenSender(sender);
        }
      }
    }
  }, [tuneScreenSender]);

  const toggleScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      await stopScreenShare(true);
      return;
    }
    if (!voiceOnRef.current) {
      setVoiceError('Join the call before sharing your screen.');
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setVoiceError('Screen sharing is not supported in this browser.');
      return;
    }
    try {
      const quality = SCREEN_QUALITIES[screenQualityRef.current];
      const screen = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: quality.width, max: quality.width },
          height: { ideal: quality.height, max: quality.height },
          frameRate: { ideal: quality.fps, max: quality.fps },
        },
        audio: false,
      });
      const [track] = screen.getVideoTracks();
      if (!track) throw new Error('No screen track');
      track.contentHint = 'detail';
      screenStreamRef.current = screen;
      setSharingScreen(true);
      setLocalScreenStream(screen);
      track.onended = () => void stopScreenShare(true);
      for (const [peerId, pc] of peerConnsRef.current) {
        const sender = pc.addTrack(track, screen);
        await tuneScreenSender(sender);
        const identity = peerIdentitiesRef.current.get(peerId);
        if (identity) await makeOffer(identity);
      }
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        setVoiceError('Could not start screen sharing on this device.');
      }
    }
  }, [makeOffer, stopScreenShare, tuneScreenSender]);

  const stopVoice = useCallback(() => {
    clearRingTimer();
    voiceOnRef.current = false;
    voiceBusyRef.current = false;
    activeCallRef.current = null;
    setActiveCall(null);
    setVoiceOn(false);
    setVoiceBusy(false);
    setMuted(false);
    mutedRef.current = false;
    setDeafened(false);
    deafenedRef.current = false;
    stopSpeakingDetection();
    void stopScreenShare(false);
    send({ type: 'voice.leave' });
    cleanupAllPeers();
    const stream = localStreamRef.current;
    localStreamRef.current = null;
    if (stream) stream.getTracks().forEach((track) => track.stop());
  }, [cleanupAllPeers, clearRingTimer, send, stopScreenShare, stopSpeakingDetection]);

  const startRingTimer = useCallback(
    (target: ChatUser) => {
      clearRingTimer();
      ringTimerRef.current = window.setTimeout(() => {
        ringTimerRef.current = null;
        if (!voiceOnRef.current) return;
        const call = activeCallRef.current;
        if (call?.scope !== 'dm' || call.target.userId !== target.userId) return;
        if (peerConnsRef.current.has(target.userId)) return;
        setVoiceError(`No answer from ${target.displayName}.`);
        stopVoice();
      }, 40_000);
    },
    [clearRingTimer, stopVoice],
  );

  const joinCall = useCallback(
    async (payload: Record<string, unknown>, info: ActiveCall) => {
      if (voiceBusyRef.current) return;
      if (voiceOnRef.current) stopVoice();
      voiceBusyRef.current = true;
      setVoiceBusy(true);
      setVoiceError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        localStreamRef.current = stream;
        voiceOnRef.current = true;
        mutedRef.current = false;
        setMuted(false);
        deafenedRef.current = false;
        setDeafened(false);
        activeCallRef.current = info;
        setActiveCall(info);
        setVoiceOn(true);
        send({ type: 'voice.join', ...payload });
        startSpeakingDetection(stream);
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setVoiceError('Microphone access was blocked. Allow it in your browser and try again.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setVoiceError('No microphone was found on this device.');
        } else {
          setVoiceError('Could not start the microphone on this device.');
        }
        activeCallRef.current = null;
        setActiveCall(null);
      } finally {
        voiceBusyRef.current = false;
        setVoiceBusy(false);
      }
    },
    [send, startSpeakingDetection, stopVoice],
  );

  const startVoice = useCallback(async () => {
    const room = activeRoomRef.current;
    if (!room) {
      setVoiceError('Open a room before you start a call.');
      return;
    }
    await joinCall({ scope: 'room', roomId: room.id }, { scope: 'room', roomId: room.id });
  }, [joinCall]);

  const startDirectCall = useCallback(
    async (target: ChatUser) => {
      await joinCall({ scope: 'dm', toUserId: target.userId }, { scope: 'dm', target });
    },
    [joinCall],
  );

  const acceptIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (!incoming) return;
    updateIncoming(null);
    await joinCall(
      { scope: 'dm', toUserId: incoming.from.userId },
      { scope: 'dm', target: incoming.from },
    );
  }, [joinCall, updateIncoming]);

  const declineIncomingCall = useCallback(() => {
    const incoming = incomingCallRef.current;
    if (!incoming) return;
    updateIncoming(null);
    send({ type: 'call.decline', fromUserId: incoming.from.userId });
  }, [send, updateIncoming]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    applyTrackState();
    setMuted(nextMuted);
    if (nextMuted) publishSpeaking(false);
  }, [applyTrackState, publishSpeaking]);

  // Deafen turns off your mic and silences everyone else in the call.
  const toggleDeafen = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextDeafened = !deafenedRef.current;
    deafenedRef.current = nextDeafened;
    applyTrackState();
    setDeafened(nextDeafened);
    if (nextDeafened) publishSpeaking(false);
  }, [applyTrackState, publishSpeaking]);

  const handleMessage = useCallback(
    (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as Record<string, unknown>;

      switch (msg.type) {
        case 'hello': {
          if (Array.isArray(msg.rooms)) setLobby(msg.rooms as RoomSummary[]);
          break;
        }

        case 'lobby': {
          if (Array.isArray(msg.rooms)) setLobby(msg.rooms as RoomSummary[]);
          break;
        }

        case 'presence': {
          if (Array.isArray(msg.users)) setDirectory(msg.users as DirectoryUser[]);
          break;
        }

        case 'room.state': {
          const room = msg.room as RoomState | undefined;
          if (!room || typeof room.id !== 'number') break;
          if (activeRoomIntentRef.current === room.id) {
            activeRoomRef.current = room;
            setActiveRoom(room);
            setSocketError(null);
          }
          break;
        }

        case 'voice.joined': {
          const list = Array.isArray(msg.peers) ? msg.peers : [];
          const initialPeers: PeerInfo[] = list
            .map(peerFrom)
            .filter((peer): peer is ChatUser => peer !== null)
            .map((peer) => ({
              ...peer,
              stream: null,
              screenStream: null,
              state: 'new' as RTCPeerConnectionState,
              speaking: false,
            }));
          setPeers((previous) => {
            const merged = [...initialPeers];
            for (const existing of previous) {
              if (!merged.some((item) => item.userId === existing.userId)) merged.push(existing);
            }
            return merged;
          });
          const call = activeCallRef.current;
          if (call?.scope === 'dm') {
            if (initialPeers.some((peer) => peer.userId === call.target.userId)) clearRingTimer();
            else startRingTimer(call.target);
          }
          break;
        }

        case 'voice.peer-joined': {
          const peer = peerFrom(msg.peer);
          if (!peer) break;
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === peer.userId) clearRingTimer();
          if (voiceOnRef.current) void makeOffer(peer);
          break;
        }

        case 'voice.peer-left': {
          const peerId = Number(msg.userId);
          if (!Number.isInteger(peerId)) break;
          closePeer(peerId);
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === peerId && voiceOnRef.current) {
            setVoiceError(`${call.target.displayName} left the call.`);
            stopVoice();
          }
          break;
        }

        case 'voice.speaking': {
          const peerId = Number(msg.userId);
          if (!Number.isInteger(peerId)) break;
          const isSpeaking = Boolean(msg.speaking);
          setPeers((previous) =>
            previous.map((item) =>
              item.userId === peerId ? { ...item, speaking: isSpeaking } : item,
            ),
          );
          break;
        }

        case 'call.incoming': {
          const from = peerFrom(msg.from);
          if (from) updateIncoming({ callKey: String(msg.callKey ?? ''), from });
          break;
        }

        case 'call.cancelled': {
          const incoming = incomingCallRef.current;
          if (
            incoming &&
            (incoming.callKey === msg.callKey || incoming.from.userId === Number(msg.fromUserId))
          ) {
            updateIncoming(null);
          }
          break;
        }

        case 'call.declined': {
          const call = activeCallRef.current;
          const byUserId = Number(msg.byUserId);
          if (call?.scope === 'dm' && call.target.userId === byUserId) {
            clearRingTimer();
            setVoiceError(`${call.target.displayName} declined the call.`);
            stopVoice();
          }
          break;
        }

        case 'rtc.offer': {
          const from = peerFrom(msg.from);
          if (!from || !voiceOnRef.current || !localStreamRef.current) break;
          const pc = ensurePeer(from);
          if (!pc) break;
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          void (async () => {
            try {
              await pc.setRemoteDescription(sdp);
              await flushIce(from.userId, pc);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              send({ type: 'rtc.answer', to: from.userId, sdp: pc.localDescription });
            } catch {
              setSocketError('Could not answer the call. Leave the call and join again.');
            }
          })();
          break;
        }

        case 'rtc.answer': {
          const from = peerFrom(msg.from);
          if (!from) break;
          const pc = peerConnsRef.current.get(from.userId);
          if (!pc) break;
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          void (async () => {
            try {
              await pc.setRemoteDescription(sdp);
              await flushIce(from.userId, pc);
            } catch {
              setSocketError('Could not finish connecting the call. Try again.');
            }
          })();
          break;
        }

        case 'rtc.ice': {
          const from = peerFrom(msg.from);
          if (!from || msg.candidate == null) break;
          const candidate = msg.candidate as RTCIceCandidateInit;
          const pc = peerConnsRef.current.get(from.userId);
          if (pc?.remoteDescription) {
            void pc.addIceCandidate(candidate).catch(() => undefined);
          } else {
            const queued = pendingIceRef.current.get(from.userId) ?? [];
            queued.push(candidate);
            pendingIceRef.current.set(from.userId, queued);
          }
          break;
        }

        case 'chat.message': {
          const message = msg.message as ChatMessage | undefined;
          if (!message || typeof message.id !== 'number') break;
          for (const listener of [...chatListenersRef.current]) listener(message);
          break;
        }

        case 'chat.typing': {
          const fromUserId = Number(msg.fromUserId);
          if (!Number.isInteger(fromUserId) || fromUserId === userId) break;
          const roomId = typeof msg.roomId === 'number' ? msg.roomId : null;
          const key = `${roomId ?? 'dm'}:${fromUserId}`;
          const existingTimer = typingTimersRef.current.get(key);
          if (existingTimer) window.clearTimeout(existingTimer);
          if (msg.typing === false) {
            typingTimersRef.current.delete(key);
            setTypingUsers((previous) =>
              previous.filter((item) => !(item.userId === fromUserId && item.roomId === roomId)),
            );
            break;
          }
          const entry: TypingUser = {
            userId: fromUserId,
            displayName: typeof msg.fromName === 'string' ? msg.fromName : 'Someone',
            avatar: typeof msg.fromAvatar === 'string' ? msg.fromAvatar : null,
            roomId,
          };
          setTypingUsers((previous) => [
            ...previous.filter((item) => !(item.userId === fromUserId && item.roomId === roomId)),
            entry,
          ]);
          typingTimersRef.current.set(
            key,
            window.setTimeout(() => {
              typingTimersRef.current.delete(key);
              setTypingUsers((previous) =>
                previous.filter((item) => !(item.userId === fromUserId && item.roomId === roomId)),
              );
            }, 4000),
          );
          break;
        }

        case 'room.deleted': {
          if (Number(msg.roomId) === activeRoomIntentRef.current) {
            activeRoomRef.current = null;
            setActiveRoom(null);
            setSocketError('This room was deleted by its owner.');
          }
          break;
        }

        case 'error': {
          if (typeof msg.message === 'string') setSocketError(msg.message);
          break;
        }

        default:
          break;
      }
    },
    [
      userId,
      clearRingTimer,
      closePeer,
      ensurePeer,
      flushIce,
      makeOffer,
      send,
      startRingTimer,
      stopVoice,
      updateIncoming,
    ],
  );

  useEffect(() => {
    if (userId == null) return;

    let disposed = false;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      setConnection('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (disposed || !socket) return;
        reconnectAttemptRef.current = 0;
        setConnection('online');
        setSocketError(null);

        if (activeRoomIntentRef.current != null) {
          socket.send(JSON.stringify({ type: 'room.join', roomId: activeRoomIntentRef.current }));
        }
        socket.send(JSON.stringify({ type: 'status.update', ...statusRef.current }));

        const call = activeCallRef.current;
        if (voiceOnRef.current && call) {
          if (!localStreamRef.current) {
            voiceOnRef.current = false;
            activeCallRef.current = null;
            setVoiceOn(false);
            setActiveCall(null);
          } else if (call.scope === 'room') {
            socket.send(JSON.stringify({ type: 'voice.join', scope: 'room', roomId: call.roomId }));
          } else {
            socket.send(
              JSON.stringify({ type: 'voice.join', scope: 'dm', toUserId: call.target.userId }),
            );
          }
        }
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          handleMessage(JSON.parse(String(event.data)));
        } catch {
          // Ignore messages that are not valid JSON.
        }
      };

      socket.onclose = (event) => {
        if (disposed) return;
        wsRef.current = null;
        cleanupAllPeers();
        clearRingTimer();
        updateIncoming(null);

        if (event.code === 4000) {
          setConnection('replaced');
          voiceOnRef.current = false;
          voiceBusyRef.current = false;
          activeCallRef.current = null;
          setVoiceOn(false);
          setVoiceBusy(false);
          setActiveCall(null);
          setMuted(false);
          mutedRef.current = false;
          setDeafened(false);
          deafenedRef.current = false;
          stopSpeakingDetection();
          const stream = localStreamRef.current;
          localStreamRef.current = null;
          if (stream) stream.getTracks().forEach((track) => track.stop());
          return;
        }

        setConnection('offline');
        const delay = Math.min(8000, 600 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current != null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.close();
      }
      wsRef.current = null;
      cleanupAllPeers();
      clearRingTimer();
      updateIncoming(null);
      const stream = localStreamRef.current;
      localStreamRef.current = null;
      if (stream) stream.getTracks().forEach((track) => track.stop());
      stopSpeakingDetection();
      voiceOnRef.current = false;
      voiceBusyRef.current = false;
      activeCallRef.current = null;
    };
  }, [
    userId,
    handleMessage,
    cleanupAllPeers,
    clearRingTimer,
    updateIncoming,
    stopSpeakingDetection,
  ]);

  const joinRoom = useCallback(
    (roomId: number) => {
      if (
        activeRoomIntentRef.current !== roomId &&
        voiceOnRef.current &&
        activeCallRef.current?.scope === 'room'
      ) {
        stopVoice();
      }
      if (activeRoomIntentRef.current !== roomId) {
        activeRoomRef.current = null;
        setActiveRoom(null);
      }
      activeRoomIntentRef.current = roomId;
      setSocketError(null);
      send({ type: 'room.join', roomId });
    },
    [send, stopVoice],
  );

  const leaveRoom = useCallback(() => {
    if (voiceOnRef.current && activeCallRef.current?.scope === 'room') stopVoice();
    activeRoomIntentRef.current = null;
    activeRoomRef.current = null;
    setActiveRoom(null);
    setSocketError(null);
    send({ type: 'room.leave' });
  }, [send, stopVoice]);

  const setStatus = useCallback(
    (status: MemberStatus) => {
      statusRef.current = status;
      send({ type: 'status.update', ...status });
    },
    [send],
  );

  const sendChat = useCallback(
    (toUserId: number, body: string): boolean => {
      const clean = body.trim();
      if (!clean) return false;
      return send({ type: 'chat.send', toUserId, body: clean });
    },
    [send],
  );

  const sendRoomChat = useCallback(
    (roomId: number, body: string): boolean => {
      const clean = body.trim();
      if (!clean) return false;
      return send({ type: 'chat.send', roomId, body: clean });
    },
    [send],
  );

  const sendTyping = useCallback(
    (target: { roomId: number } | { toUserId: number }, typing: boolean): void => {
      send({ type: 'chat.typing', ...target, typing });
    },
    [send],
  );

  const controlRoomTimer = useCallback(
    (roomId: number, action: string, durations?: Record<string, number>): boolean =>
      send({ type: 'room.timer', roomId, action, durations }),
    [send],
  );

  const subscribeChat = useCallback((listener: (message: ChatMessage) => void) => {
    chatListenersRef.current.add(listener);
    return () => {
      chatListenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo<SocketContextValue>(
    () => ({
      connection,
      lobby,
      activeRoom,
      socketError,
      directory,
      incomingCall,
      activeCall,
      voiceOn,
      muted,
      deafened,
      speaking,
      voiceBusy,
      voiceError,
      sharingScreen,
      screenQuality,
      setScreenQuality,
      localScreenStream,
      peers,
      joinRoom,
      leaveRoom,
      startVoice,
      stopVoice,
      toggleMute,
      toggleDeafen,
      toggleScreenShare,
      setStatus,
      startDirectCall,
      acceptIncomingCall,
      declineIncomingCall,
      sendChat,
      sendRoomChat,
      typingUsers,
      sendTyping,
      controlRoomTimer,
      subscribeChat,
    }),
    [
      connection,
      lobby,
      activeRoom,
      socketError,
      directory,
      incomingCall,
      activeCall,
      voiceOn,
      muted,
      deafened,
      speaking,
      voiceBusy,
      voiceError,
      sharingScreen,
      screenQuality,
      setScreenQuality,
      localScreenStream,
      peers,
      joinRoom,
      leaveRoom,
      startVoice,
      stopVoice,
      toggleMute,
      toggleDeafen,
      toggleScreenShare,
      setStatus,
      startDirectCall,
      acceptIncomingCall,
      declineIncomingCall,
      sendChat,
      sendRoomChat,
      typingUsers,
      sendTyping,
      controlRoomTimer,
      subscribeChat,
    ],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used inside SocketProvider');
  return context;
}
