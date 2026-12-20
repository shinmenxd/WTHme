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

type ConnectionState = 'connecting' | 'online' | 'offline' | 'replaced' | 'suspended';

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
  subscribeFriends: (listener: () => void) => () => void;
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
      return saved && Object.hasOwn(SCREEN_QUALITIES, saved) ? (saved as ScreenQualityId) : '720p15';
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
  const friendListenersRef = useRef<Set<() => void>>(new Set());
  const prevRoomTimerRef = useRef<{ roomId: number; status: string } | null>(null);
  const prevMemberKindsRef = useRef<Map<number, string>>(new Map());
  const lastRemoteChimeRef = useRef(0);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  // Bumped whenever a call is torn down or a new join starts, so an async
  // join/share that resolves after the user already left can tell it is
  // stale and release whatever it acquired instead of going live.
  const callGenerationRef = useRef(0);
  const joinAttemptRef = useRef<{ generation: number; info: ActiveCall } | null>(null);
  const pendingJoinRef = useRef<{
    generation: number;
    info: ActiveCall;
    timer: number;
  } | null>(null);
  const screenBusyRef = useRef<number | null>(null);
  const iceConfigFetchedAtRef = useRef(0);
  const makingOfferRef = useRef<Map<number, boolean>>(new Map());
  const iceRestartedRef = useRef<Set<number>>(new Set());
  const disconnectTimersRef = useRef<Map<number, number>>(new Map());
  const makeOfferRef = useRef<((peer: PeerIdentity) => Promise<void>) | null>(null);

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
  // TURN credentials can expire, so a join re-fetches when the last successful
  // fetch is over 30 minutes old (or never happened).
  const refreshVoiceConfig = useCallback(async () => {
    if (Date.now() - iceConfigFetchedAtRef.current < 30 * 60 * 1000) return;
    try {
      const result = await api.voiceConfig();
      if (Array.isArray(result.iceServers) && result.iceServers.length > 0) {
        iceServersRef.current = result.iceServers;
      }
      iceConfigFetchedAtRef.current = Date.now();
    } catch {
      // Keep the previous servers; the next join retries the fetch.
    }
  }, []);

  useEffect(() => {
    if (userId == null) return;
    void refreshVoiceConfig();
  }, [userId, refreshVoiceConfig]);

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
      let context: AudioContext | null = null;
      try {
        context = new AudioCtx();
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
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
        const activeContext = context;
        speakingCleanupRef.current = () => {
          window.clearInterval(interval);
          void activeContext.close().catch(() => undefined);
        };
      } catch {
        // Speaking detection is an extra; calls still work when it is blocked.
        if (context) void context.close().catch(() => undefined);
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
    makingOfferRef.current.delete(peerId);
    iceRestartedRef.current.delete(peerId);
    const disconnectTimer = disconnectTimersRef.current.get(peerId);
    if (disconnectTimer != null) {
      window.clearTimeout(disconnectTimer);
      disconnectTimersRef.current.delete(peerId);
    }
    setPeers((previous) => previous.filter((peer) => peer.userId !== peerId));
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const peerId of [...peerConnsRef.current.keys()]) closePeer(peerId);
    pendingIceRef.current.clear();
    setPeers([]);
  }, [closePeer]);

  const clearPendingJoin = useCallback(() => {
    if (pendingJoinRef.current) {
      window.clearTimeout(pendingJoinRef.current.timer);
      pendingJoinRef.current = null;
    }
  }, []);

  // Single teardown for every way a call can end locally: leaving, the tab
  // being replaced (4000), suspension (4003), provider unmount, a rejected
  // or unacknowledged join. Stops screen + mic + speaking detection, closes
  // peers and resets call state. Does not tell the server; stopVoice does.
  const teardownMedia = useCallback(() => {
    callGenerationRef.current += 1;
    joinAttemptRef.current = null;
    clearPendingJoin();
    clearRingTimer();
    screenBusyRef.current = null;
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
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    setSharingScreen(false);
    setLocalScreenStream(null);
    if (screen) screen.getTracks().forEach((track) => track.stop());
    cleanupAllPeers();
    const stream = localStreamRef.current;
    localStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
    }
  }, [cleanupAllPeers, clearPendingJoin, clearRingTimer, stopSpeakingDetection]);

  const stopVoice = useCallback(() => {
    teardownMedia();
    setVoiceError(null);
    send({ type: 'voice.leave' });
  }, [send, teardownMedia]);

  // A join is only real once the server acks with voice.joined. If the ack
  // never arrives (or the server answers with a generic error, handled in
  // handleMessage), roll the mic back instead of sitting in a phantom call.
  const armPendingJoin = useCallback(
    (generation: number, info: ActiveCall) => {
      clearPendingJoin();
      const timer = window.setTimeout(() => {
        if (pendingJoinRef.current?.generation !== generation) return;
        pendingJoinRef.current = null;
        if (callGenerationRef.current !== generation || !voiceOnRef.current) return;
        stopVoice();
        setVoiceError('Could not join the call. Check your connection and try again.');
      }, 10_000);
      pendingJoinRef.current = { generation, info, timer };
    },
    [clearPendingJoin, stopVoice],
  );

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
          const clearScreen = () => {
            setPeers((previous) =>
              previous.map((item) =>
                item.userId === peer.userId && item.screenStream === remoteStream
                  ? { ...item, screenStream: null }
                  : item,
              ),
            );
          };
          // A stopped share usually arrives as mute/removetrack, not ended;
          // clear the tile then, and restore it if the track unmutes.
          event.track.onmute = clearScreen;
          event.track.onended = clearScreen;
          event.track.onunmute = () => {
            setPeers((previous) =>
              previous.map((item) =>
                item.userId === peer.userId ? { ...item, screenStream: remoteStream } : item,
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
      pc.addEventListener('removetrack', (rawEvent) => {
        const event = rawEvent as RTCTrackEvent;
        if (event.track.kind !== 'video') return;
        if (peerConnsRef.current.get(peer.userId) !== pc) return;
        setPeers((previous) =>
          previous.map((item) =>
            item.userId === peer.userId ? { ...item, screenStream: null } : item,
          ),
        );
      });
      pc.onconnectionstatechange = () => {
        if (!pc) return;
        const state = pc.connectionState;
        setPeers((previous) =>
          previous.map((item) => (item.userId === peer.userId ? { ...item, state } : item)),
        );

        const clearDisconnectTimer = () => {
          const timer = disconnectTimersRef.current.get(peer.userId);
          if (timer != null) {
            window.clearTimeout(timer);
            disconnectTimersRef.current.delete(peer.userId);
          }
        };
        // One ICE restart per failure episode; 'connected' re-arms it.
        const restartIceOnce = () => {
          if (iceRestartedRef.current.has(peer.userId)) return;
          if (peerConnsRef.current.get(peer.userId) !== pc || pc.connectionState === 'closed') return;
          iceRestartedRef.current.add(peer.userId);
          try {
            pc.restartIce();
          } catch {
            // Older engines renegotiate without an explicit restart flag.
          }
          const identity = peerIdentitiesRef.current.get(peer.userId);
          if (identity) void makeOfferRef.current?.(identity);
        };

        if (state === 'connected') {
          clearDisconnectTimer();
          iceRestartedRef.current.delete(peer.userId);
        } else if (state === 'failed') {
          clearDisconnectTimer();
          restartIceOnce();
        } else if (state === 'disconnected') {
          clearDisconnectTimer();
          disconnectTimersRef.current.set(
            peer.userId,
            window.setTimeout(() => {
              disconnectTimersRef.current.delete(peer.userId);
              if (pc.connectionState === 'disconnected') restartIceOnce();
            }, 8_000),
          );
        } else if (state === 'closed') {
          clearDisconnectTimer();
        }
      };

      return pc;
    },
    [send, tuneScreenSender],
  );

  const makeOffer = useCallback(
    async (peer: PeerIdentity) => {
      makingOfferRef.current.set(peer.userId, true);
      try {
        const pc = ensurePeer(peer);
        if (!pc || pc.connectionState === 'closed') return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ type: 'rtc.offer', to: peer.userId, sdp: pc.localDescription });
      } catch {
        setSocketError('Could not connect the call. Leave the call and join again.');
      } finally {
        makingOfferRef.current.set(peer.userId, false);
      }
    },
    [ensurePeer, send],
  );

  useEffect(() => {
    makeOfferRef.current = makeOffer;
  }, [makeOffer]);

  const stopScreenShare = useCallback(async (renegotiate = true) => {
    const screen = screenStreamRef.current;
    screenStreamRef.current = null;
    setSharingScreen(false);
    setLocalScreenStream(null);
    if (!screen) return;
    const tracks = screen.getVideoTracks();
    for (const [peerId, pc] of [...peerConnsRef.current.entries()]) {
      if (pc.connectionState === 'closed' || pc.signalingState === 'closed') continue;
      for (const sender of pc.getSenders()) {
        if (sender.track && tracks.includes(sender.track)) {
          try {
            pc.removeTrack(sender);
          } catch {
            // Peer closed mid-teardown; its senders are gone anyway.
          }
        }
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
    if (screenBusyRef.current != null) return;
    if (!voiceOnRef.current) {
      setVoiceError('Join the call before sharing your screen.');
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setVoiceError('Screen sharing is not supported in this browser.');
      return;
    }
    const generation = callGenerationRef.current;
    screenBusyRef.current = generation;
    let screen: MediaStream | null = null;
    try {
      const quality = SCREEN_QUALITIES[screenQualityRef.current];
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: quality.width, max: quality.width },
          height: { ideal: quality.height, max: quality.height },
          frameRate: { ideal: quality.fps, max: quality.fps },
        },
        audio: false,
      });
      // Left the call while the picker was open: release the capture.
      if (callGenerationRef.current !== generation || !voiceOnRef.current) {
        screen.getTracks().forEach((track) => track.stop());
        return;
      }
      const [track] = screen.getVideoTracks();
      if (!track) throw new Error('No screen track');
      track.contentHint = 'detail';
      screenStreamRef.current = screen;
      setSharingScreen(true);
      setLocalScreenStream(screen);
      track.onended = () => {
        if (screenStreamRef.current === screen) void stopScreenShare(true);
      };
      // Snapshot: peers can join/leave while offers are in flight. Alone in
      // the call is fine (future peers get the track in ensurePeer), but if
      // peers exist and none could take the track, roll the share back.
      const snapshot = [...peerConnsRef.current.entries()];
      let added = 0;
      for (const [peerId, pc] of snapshot) {
        if (callGenerationRef.current !== generation) return;
        if (pc.connectionState === 'closed' || pc.signalingState === 'closed') continue;
        if (pc.getSenders().some((sender) => sender.track === track)) {
          added += 1;
          continue;
        }
        const sender = pc.addTrack(track, screen);
        added += 1;
        await tuneScreenSender(sender);
        const identity = peerIdentitiesRef.current.get(peerId);
        if (identity) await makeOffer(identity);
      }
      if (snapshot.length > 0 && added === 0) {
        throw new Error('No peer could take the screen track');
      }
      setVoiceError(null);
    } catch (error) {
      // Roll back a half-started share so the UI never claims to share a
      // track nobody received.
      if (screen && screenStreamRef.current === screen) {
        await stopScreenShare(true);
      } else if (screen) {
        screen.getTracks().forEach((track) => track.stop());
      }
      const name = error instanceof DOMException ? error.name : '';
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        setVoiceError('Could not start screen sharing on this device.');
      }
    } finally {
      if (screenBusyRef.current === generation) screenBusyRef.current = null;
    }
  }, [makeOffer, stopScreenShare, tuneScreenSender]);

  const startRingTimer = useCallback(
    (target: ChatUser) => {
      clearRingTimer();
      ringTimerRef.current = window.setTimeout(() => {
        ringTimerRef.current = null;
        if (!voiceOnRef.current) return;
        const call = activeCallRef.current;
        if (call?.scope !== 'dm' || call.target.userId !== target.userId) return;
        if (peerConnsRef.current.has(target.userId)) return;
        stopVoice();
        setVoiceError(`No answer from ${target.displayName}.`);
      }, 40_000);
    },
    [clearRingTimer, stopVoice],
  );

  const joinCall = useCallback(
    async (payload: Record<string, unknown>, info: ActiveCall) => {
      if (voiceBusyRef.current) return;
      if (voiceOnRef.current || pendingJoinRef.current) stopVoice();
      const generation = callGenerationRef.current + 1;
      callGenerationRef.current = generation;
      joinAttemptRef.current = { generation, info };
      voiceBusyRef.current = true;
      setVoiceBusy(true);
      setVoiceError(null);
      // Mutual call: joining a DM with the person already ringing us
      // answers it, so the incoming prompt goes away.
      if (info.scope === 'dm' && incomingCallRef.current?.from.userId === info.target.userId) {
        updateIncoming(null);
      }
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        // Refresh stale ICE/TURN config alongside the mic prompt, but never
        // let a slow config fetch hold the join hostage.
        const configRefresh = Promise.race([
          refreshVoiceConfig(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4_000)),
        ]);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        await configRefresh;
        // Left (or a newer join started) while waiting: release the mic.
        if (callGenerationRef.current !== generation) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        localStreamRef.current = stream;
        voiceOnRef.current = true;
        mutedRef.current = false;
        setMuted(false);
        deafenedRef.current = false;
        setDeafened(false);
        activeCallRef.current = info;
        setActiveCall(info);
        setVoiceOn(true);
        for (const track of stream.getAudioTracks()) {
          track.onended = () => {
            if (localStreamRef.current !== stream) return;
            stopVoice();
            setVoiceError('Your microphone stopped. Check the device and join again.');
          };
        }
        if (!send({ type: 'voice.join', ...payload })) {
          stopVoice();
          setVoiceError('Could not join the call. Check your connection and try again.');
          return;
        }
        armPendingJoin(generation, info);
        startSpeakingDetection(stream);
      } catch (error) {
        if (callGenerationRef.current !== generation) return;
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
        if (joinAttemptRef.current?.generation === generation) joinAttemptRef.current = null;
        // A stale attempt must not clear the busy flag a newer join owns.
        if (callGenerationRef.current === generation) {
          voiceBusyRef.current = false;
          setVoiceBusy(false);
        }
      }
    },
    [armPendingJoin, refreshVoiceConfig, send, startSpeakingDetection, stopVoice, updateIncoming],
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

  // Deafen implies mute. Unmuting while deafened clears both (Discord-style);
  // undeafening alone leaves the mic muted until an explicit unmute.
  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    if (deafenedRef.current) {
      deafenedRef.current = false;
      setDeafened(false);
      mutedRef.current = false;
      setMuted(false);
    } else {
      const nextMuted = !mutedRef.current;
      mutedRef.current = nextMuted;
      setMuted(nextMuted);
      if (nextMuted) publishSpeaking(false);
    }
    applyTrackState();
  }, [applyTrackState, publishSpeaking]);

  // Deafen turns off your mic and silences everyone else in the call.
  const toggleDeafen = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextDeafened = !deafenedRef.current;
    deafenedRef.current = nextDeafened;
    setDeafened(nextDeafened);
    if (nextDeafened) {
      mutedRef.current = true;
      setMuted(true);
      publishSpeaking(false);
    }
    applyTrackState();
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
          clearPendingJoin();
          setVoiceError(null);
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
            if (incomingCallRef.current?.from.userId === call.target.userId) updateIncoming(null);
            if (initialPeers.some((peer) => peer.userId === call.target.userId)) clearRingTimer();
            else startRingTimer(call.target);
          }
          break;
        }

        case 'voice.peer-joined': {
          const peer = peerFrom(msg.peer);
          if (!peer) break;
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === peer.userId) {
            clearRingTimer();
            if (incomingCallRef.current?.from.userId === peer.userId) updateIncoming(null);
          }
          if (voiceOnRef.current) void makeOffer(peer);
          break;
        }

        case 'voice.peer-left': {
          const peerId = Number(msg.userId);
          if (!Number.isInteger(peerId)) break;
          closePeer(peerId);
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === peerId && voiceOnRef.current) {
            stopVoice();
            setVoiceError(`${call.target.displayName} left the call.`);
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
          if (!from) break;
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === from.userId && voiceOnRef.current) {
            // Already in (or joining) a DM call with the caller: mutual call.
            if (incomingCallRef.current?.from.userId === from.userId) updateIncoming(null);
            break;
          }
          const existing = incomingCallRef.current;
          if (existing && existing.from.userId !== from.userId) {
            // Already ringing: decline the newcomer, keep the first call.
            send({ type: 'call.decline', fromUserId: from.userId });
            break;
          }
          updateIncoming({ callKey: String(msg.callKey ?? ''), from });
          break;
        }

        case 'call.cancelled': {
          const fromUserId = Number(msg.fromUserId);
          const incoming = incomingCallRef.current;
          if (
            incoming &&
            (incoming.callKey === msg.callKey || incoming.from.userId === fromUserId)
          ) {
            updateIncoming(null);
          }
          const call = activeCallRef.current;
          if (call?.scope === 'dm' && call.target.userId === fromUserId && voiceOnRef.current) {
            stopVoice();
            setVoiceError(`${call.target.displayName} ended the call.`);
          }
          break;
        }

        case 'call.declined': {
          const call = activeCallRef.current;
          const byUserId = Number(msg.byUserId);
          if (call?.scope === 'dm' && call.target.userId === byUserId) {
            clearRingTimer();
            stopVoice();
            setVoiceError(`${call.target.displayName} declined the call.`);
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
              const collision =
                makingOfferRef.current.get(from.userId) === true ||
                pc.signalingState === 'have-local-offer';
              if (collision) {
                const polite = userId != null && userId < from.userId;
                if (!polite) return; // Impolite peer: our offer wins, ignore theirs.
                try {
                  await pc.setLocalDescription({ type: 'rollback' });
                } catch {
                  // Rollback unsupported: fall through and let setRemote try.
                }
              }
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
              if (pc.signalingState !== 'have-local-offer') return;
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

        case 'friends.update': {
          for (const listener of [...friendListenersRef.current]) listener();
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

        case 'room.removed': {
          const removedRoomId = Number(msg.roomId);
          const call = activeCallRef.current;
          const attempt = joinAttemptRef.current?.info ?? pendingJoinRef.current?.info;
          if (
            (call?.scope === 'room' && call.roomId === removedRoomId) ||
            (attempt?.scope === 'room' && attempt.roomId === removedRoomId)
          ) {
            stopVoice();
          }
          if (removedRoomId === activeRoomIntentRef.current) {
            activeRoomIntentRef.current = null;
            activeRoomRef.current = null;
            setActiveRoom(null);
            setSocketError(
              typeof msg.reason === 'string' && msg.reason
                ? msg.reason
                : 'You were removed from this room.',
            );
          }
          break;
        }

        case 'room.deleted': {
          const deletedRoomId = Number(msg.roomId);
          const call = activeCallRef.current;
          const attempt = joinAttemptRef.current?.info ?? pendingJoinRef.current?.info;
          if (
            (call?.scope === 'room' && call.roomId === deletedRoomId) ||
            (attempt?.scope === 'room' && attempt.roomId === deletedRoomId)
          ) {
            stopVoice();
          }
          if (deletedRoomId === activeRoomIntentRef.current) {
            activeRoomIntentRef.current = null;
            activeRoomRef.current = null;
            setActiveRoom(null);
            setSocketError('This room was deleted by its owner.');
          }
          break;
        }

        case 'error': {
          if (typeof msg.message !== 'string') break;
          if (pendingJoinRef.current) {
            stopVoice();
            setVoiceError(msg.message);
          } else {
            setSocketError(msg.message);
          }
          break;
        }

        default:
          break;
      }
    },
    [
      userId,
      clearPendingJoin,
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
            teardownMedia();
          } else if (call.scope === 'room') {
            socket.send(JSON.stringify({ type: 'voice.join', scope: 'room', roomId: call.roomId }));
            armPendingJoin(callGenerationRef.current, call);
          } else {
            socket.send(
              JSON.stringify({ type: 'voice.join', scope: 'dm', toUserId: call.target.userId }),
            );
            armPendingJoin(callGenerationRef.current, call);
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
        updateIncoming(null);

        // Replaced by another tab (4000) or suspended (4003): terminal.
        // Tear all media down (screen included) and never reconnect.
        if (event.code === 4000 || event.code === 4003) {
          setConnection(event.code === 4000 ? 'replaced' : 'suspended');
          teardownMedia();
          return;
        }

        cleanupAllPeers();
        clearRingTimer();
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
      updateIncoming(null);
      teardownMedia();
    };
  }, [userId, handleMessage, cleanupAllPeers, clearRingTimer, updateIncoming, teardownMedia, armPendingJoin]);

  const joinRoom = useCallback(
    (roomId: number) => {
      const attempt = joinAttemptRef.current?.info ?? pendingJoinRef.current?.info;
      if (
        activeRoomIntentRef.current !== roomId &&
        ((voiceOnRef.current && activeCallRef.current?.scope === 'room') ||
          attempt?.scope === 'room')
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
    // Cancel a room call that is live, awaiting its ack, or still acquiring
    // the mic — leaving must not let a pending join go live afterwards.
    const attempt = joinAttemptRef.current?.info ?? pendingJoinRef.current?.info;
    if (
      (voiceOnRef.current && activeCallRef.current?.scope === 'room') ||
      attempt?.scope === 'room'
    ) {
      stopVoice();
    }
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

  const subscribeFriends = useCallback((listener: () => void) => {
    friendListenersRef.current.add(listener);
    return () => {
      friendListenersRef.current.delete(listener);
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
      subscribeFriends,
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
      subscribeFriends,
    ],
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket(): SocketContextValue {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used inside SocketProvider');
  return context;
}
