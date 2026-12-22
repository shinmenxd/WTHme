import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Copy,
  Flag,
  Info,
  LoaderCircle,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  MonitorX,
  Pause,
  Phone,
  PhoneOff,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ApiError, api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { MODE_LABELS, useStudy } from '../context/PomodoroContext';
import { Avatar } from '../components/Avatar';
import { ScreenQualitySelect, ScreenShareViews } from '../components/ScreenShare';
import { TypingIndicator } from '../components/TypingIndicator';
import { ConsentCard } from '../components/ConsentCard';
import { useSpecialFocus } from '../context/SpecialFocusContext';
import { AppIcon } from '../components/AppIcon';
import { formatChatTime, formatClock, formatStopwatch, plural } from '../lib/format';
import type { ChatMessage, RoomDetails, RoomInvite, RoomMember, RoomMemberRecord, RoomTimer } from '../types';
import { useStartStopPulse } from '../lib/pulse';

type StatusTone = 'focus' | 'break' | 'idle';

function memberStatusLabel(member: RoomMember, now: number, inCall: boolean): { text: string; tone: StatusTone } {
  const { kind, endsAt, startedAt, taskTitle } = member.status;
  const away = member.away ? ' · away' : '';
  if (kind === 'tracking') {
    const elapsed = startedAt != null ? Math.max(0, Math.floor((now - startedAt) / 1000)) : null;
    const what = taskTitle ? `Tracking ${taskTitle}` : 'Tracking time';
    return { text: elapsed != null ? `${what} · ${formatStopwatch(elapsed)}${away}` : `${what}${away}`, tone: 'focus' };
  }
  if (kind === 'focus' || kind === 'break') {
    const left = endsAt != null ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null;
    if (left != null && left <= 0) return { text: kind === 'focus' ? 'Finishing a focus round' : 'Break is ending', tone: kind };
    const what = kind === 'focus' ? (taskTitle ? `Focusing on ${taskTitle}` : 'Focusing') : 'Break';
    return { text: left != null ? `${what} · ${formatClock(left)} left${away}` : `${what}${away}`, tone: kind };
  }
  return { text: inCall ? 'In the call' : 'Here', tone: 'idle' };
}

const PHASE_LABELS = { focus: 'Focus', short_break: 'Short break', long_break: 'Long break' } as const;

/**
 * One member tile. It ticks its own status countdown so the whole room page
 * (video tiles included) does not re-render every second, and it pulses
 * when this member starts or stops their watch.
 */
const MemberTile = memo(function MemberTile({
  member,
  isSelf,
  inCall,
  speaking,
}: {
  member: RoomMember;
  isSelf: boolean;
  inCall: boolean;
  speaking: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const watching = member.status.kind !== 'idle';
  const { pulseId, pulseKind } = useStartStopPulse(watching);

  useEffect(() => {
    if (!watching) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [watching]);

  const status = memberStatusLabel(member, now, inCall);
  return (
    <div
      className={`member-tile${inCall ? ' in-call' : ''}${status.tone === 'focus' ? ' is-focusing' : ''}${speaking ? ' is-speaking' : ''}${member.away ? ' is-away' : ''}`}
    >
      {pulseKind && (
        <span key={pulseId} className={`pulse-ring is-${pulseKind}`} aria-hidden="true" />
      )}
      {inCall && <span className="voice-badge" aria-label="In the call"><Mic size={13} /></span>}
      <Avatar userId={member.userId} name={member.displayName} avatar={member.avatar} size="lg" />
      <span className="member-name">{member.displayName}</span>
      {isSelf && <span className="member-you">You</span>}
      {member.role && <span className="role-pill">{member.role}</span>}
      {speaking && <span className="speaking-pill">Speaking</span>}
      <span className={`member-status status-${status.tone}`}>
        {member.status.taskTitle && member.status.kind !== 'idle' && (
          <AppIcon name={member.status.taskTitle} size={16} className="member-status-icon" />
        )}
        {status.text}
      </span>
    </div>
  );
});

/**
 * Shared room timer clock with a smooth progress bar. The bar is driven by
 * requestAnimationFrame onto a transform, so it glides at 60fps without
 * re-rendering the page; the digits update once a second.
 */
function SharedTimerClock({ timer }: { timer: RoomTimer }) {
  const [now, setNow] = useState(() => Date.now());
  const barRef = useRef<HTMLSpanElement | null>(null);
  const running = timer.status === 'running' && timer.endsAt != null;

  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [running]);

  useEffect(() => {
    const setBar = (fraction: number) => {
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
      }
    };
    const total = Math.max(1, timer.durationSeconds);
    if (!running || timer.endsAt == null) {
      setBar(timer.remainingSeconds / total);
      return;
    }
    const endsAt = timer.endsAt;
    let frame = 0;
    const step = () => {
      const left = Math.max(0, (endsAt - Date.now()) / 1000);
      setBar(left / total);
      if (left > 0) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [running, timer.endsAt, timer.remainingSeconds, timer.durationSeconds]);

  const remaining = running && timer.endsAt != null
    ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
    : timer.remainingSeconds;

  return (
    <>
      <div className="your-timer-time">{formatClock(remaining)}</div>
      <div className="shared-progress" aria-hidden="true">
        <span ref={barRef} className="shared-progress-fill" />
      </div>
    </>
  );
}


/** Your running stopwatch, shown in the room so you can stop it from here. */
function StopwatchMini({
  activity,
  startedAt,
  onStop,
}: {
  activity: string;
  startedAt: number;
  onStop: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <div className="stopwatch-mini">
      <AppIcon name={activity} size={22} />
      <span className="stopwatch-mini-dot" aria-hidden="true" />
      <span className="stopwatch-mini-text">
        Tracking <strong>{activity}</strong> · {formatStopwatch(elapsed)}
      </span>
      <button type="button" className="btn btn-soft btn-small" onClick={onStop}>
        Stop &amp; log
      </button>
    </div>
  );
}

export function RoomPage() {
  const roomId = Number(useParams().roomId);
  const navigate = useNavigate();
  const { user } = useAuth();
  const socket = useSocket();
  const study = useStudy();
  const specialFocus = useSpecialFocus();
  const [details, setDetails] = useState<RoomDetails | null>(null);
  const [memberRecords, setMemberRecords] = useState<RoomMemberRecord[]>([]);
  const [invites, setInvites] = useState<RoomInvite[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const keepScrollRef = useRef(false);
  const [draft, setDraft] = useState('');
  const typingSentAtRef = useRef(0);
  const [roomName, setRoomName] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [inviteHours, setInviteHours] = useState(24);
  const [inviteUses, setInviteUses] = useState('');
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [shortMinutes, setShortMinutes] = useState(5);
  const [longMinutes, setLongMinutes] = useState(15);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notificationsOn, setNotificationsOn] = useState(() => 'Notification' in window && Notification.permission === 'granted');
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const previousTimerRef = useRef<string>('');

  const activeRoom = socket.activeRoom?.id === roomId ? socket.activeRoom : null;
  const sharedPulse = useStartStopPulse(activeRoom?.timer.status === 'running');
  const personalPulse = useStartStopPulse(study.running);
  const role = details?.role ?? activeRoom?.role ?? null;
  const canModerate = role === 'owner' || role === 'moderator';
  const canControlTimer =
    canModerate || ((details?.ownerId ?? activeRoom?.ownerId) === null && role != null);
  const isOwner = role === 'owner';

  const refreshMembers = useCallback(async () => {
    try {
      const result = await api.roomMembers(roomId);
      setMemberRecords(result.members);
    } catch {
      // Presence still shows who is in the room if the member list cannot load.
    }
  }, [roomId]);

  const refreshInvites = useCallback(async () => {
    try {
      const result = await api.roomInvites(roomId);
      setInvites(result.invites);
    } catch {
      setInvites([]);
    }
  }, [roomId]);

  useEffect(() => {
    if (!Number.isInteger(roomId) || roomId < 1) {
      navigate('/rooms', { replace: true });
      return;
    }
    let cancelled = false;
    const open = async () => {
      try {
        let result = await api.room(roomId);
        if (!result.room.isMember) {
          if (result.room.visibility !== 'public') throw new ApiError('This room is private. Use an invite link to join.', 403);
          await api.joinRoom(roomId);
          result = await api.room(roomId);
        }
        if (cancelled) return;
        setDetails(result.room);
        setRoomName(result.room.name);
        setVisibility(result.room.visibility);
        setFocusMinutes(Math.round(result.room.timer.durations.focusSeconds / 60));
        setShortMinutes(Math.round(result.room.timer.durations.shortBreakSeconds / 60));
        setLongMinutes(Math.round(result.room.timer.durations.longBreakSeconds / 60));
        socket.joinRoom(roomId);
        const [messageResult] = await Promise.all([
          api.roomMessages(roomId),
          refreshMembers(),
          result.room.role === 'owner' || result.room.role === 'moderator' ? refreshInvites() : Promise.resolve(),
        ]);
        if (!cancelled) {
          setMessages(messageResult.messages);
          setHasMoreMessages(messageResult.hasMore);
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : 'Could not open this room.');
      }
    };
    void open();
    return () => {
      cancelled = true;
      socket.leaveRoom();
    };
    // Socket actions are stable callbacks; opening depends on the room id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, navigate, refreshMembers, refreshInvites]);

  useEffect(() => socket.subscribeChat((message) => {
    if (message.roomId !== roomId) return;
    setMessages((previous) => previous.some((item) => item.id === message.id) ? previous : [...previous, message].sort((a, b) => a.id - b.id));
  }), [socket, roomId]);

  useEffect(() => {
    if (keepScrollRef.current) {
      keepScrollRef.current = false;
      return;
    }
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const loadOlderMessages = async () => {
    if (loadingOlder || messages.length === 0) return;
    const list = messagesRef.current;
    const previousHeight = list?.scrollHeight ?? 0;
    const previousTop = list?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const result = await api.roomMessages(roomId, messages[0].id);
      keepScrollRef.current = true;
      setHasMoreMessages(result.hasMore);
      setMessages((previous) => {
        const merged = [...previous];
        for (const message of result.messages) {
          if (!merged.some((item) => item.id === message.id)) merged.push(message);
        }
        return merged.sort((a, b) => a.id - b.id);
      });
      requestAnimationFrame(() => {
        const node = messagesRef.current;
        if (node) node.scrollTop = previousTop + (node.scrollHeight - previousHeight);
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    if (!activeRoom) return;
    const timer = activeRoom.timer;
    const key = `${timer.phase}:${timer.status}:${timer.round}:${timer.runId ?? ''}`;
    if (previousTimerRef.current && previousTimerRef.current !== key && notificationsOn) {
      const title = timer.status === 'running' ? `${PHASE_LABELS[timer.phase]} started` : timer.status === 'paused' ? 'Shared timer paused' : 'Shared timer updated';
      try {
        new Notification(`Wthme · ${activeRoom.name}`, { body: title });
      } catch {
        // Browser notifications are optional.
      }
    }
    previousTimerRef.current = key;
  }, [activeRoom, notificationsOn]);

  if (!user) return null;

  if (!activeRoom) {
    return (
      <div className={`room-page${specialFocus.allows('roomChat') ? '' : ' sf-hide-room-chat'}${specialFocus.allows('voicePrompts') ? '' : ' sf-hide-voice'}${specialFocus.allows('presenceFeed') ? '' : ' sf-hide-presence'}`}>
        <Link to="/rooms" className="back-link"><ArrowLeft size={16} /> All rooms</Link>
        <section className="card room-loading-card">
          {error || socket.socketError ? (
            <>
              <span className="empty-icon is-error"><AlertCircle size={24} /></span>
              <h1>Could not open this room.</h1>
              <p>{error ?? socket.socketError}</p>
              <Link to="/rooms" className="btn btn-moss">Back to rooms</Link>
            </>
          ) : (
            <>
              <LoaderCircle size={26} className="spin" />
              <h1>Opening room…</h1>
              <p>{socket.connection === 'online' ? 'Checking membership and who is here.' : 'Waiting for the live connection.'}</p>
            </>
          )}
        </section>
      </div>
    );
  }

  const members = activeRoom.members;
  const others = members.filter((member) => member.userId !== user.id);
  const roomCallOn = socket.voiceOn && socket.activeCall?.scope === 'room' && socket.activeCall.roomId === roomId;
  const voiceMemberCount = members.filter((member) => member.voice).length;
  const connectedPeers = socket.peers.filter((peer) => peer.state === 'connected').length;
  const timer = activeRoom.timer;
  const personalLabel = study.running ? 'Pause' : study.remaining < study.totalSeconds && study.remaining > 0 ? 'Resume' : 'Start';

  const callStatus = roomCallOn
    ? socket.connection !== 'online'
      ? 'Reconnecting to the call…'
      : socket.peers.length === 0
        ? 'You are in the call. Friends who join this room will connect to you.'
        : connectedPeers === socket.peers.length
          ? `You are in the call with ${connectedPeers} ${plural(connectedPeers, 'friend')}.`
          : `Connecting to ${socket.peers.length} ${plural(socket.peers.length, 'friend')}…`
    : voiceMemberCount === 0
      ? 'No one is in the call yet. Start it when you want to talk.'
      : `${voiceMemberCount} ${plural(voiceMemberCount, 'person', 'people')} in the call. Join to talk.`;

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (caught) {
      const message = caught instanceof ApiError ? caught.message : 'Something went wrong. Please try again.';
      setError(message);
      study.notify(message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      study.notify(message, 'success');
    } catch {
      study.notify(`Copy this link: ${text}`, 'info');
    }
  };

  const createInvite = () => void run('invite', async () => {
    const maxUses = inviteUses.trim() ? Number(inviteUses) : null;
    const result = await api.createRoomInvite(roomId, inviteHours, maxUses);
    await refreshInvites();
    await copyText(`${window.location.origin}/invite/${result.token}`, 'Invite link copied. It is shown only once, so send it now.');
  });

  const saveSettings = (event: FormEvent) => {
    event.preventDefault();
    void run('settings', async () => {
      const result = await api.updateRoom(roomId, { name: roomName.trim(), visibility });
      setDetails((previous) => previous ? { ...previous, ...result.room } : result.room);
      study.notify('Room settings saved.', 'success');
    });
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const now = Date.now();
    if (value.trim() && now - typingSentAtRef.current > 2000) {
      typingSentAtRef.current = now;
      socket.sendTyping({ roomId }, true);
    }
    if (!value.trim()) socket.sendTyping({ roomId }, false);
  };

  const sendRoomMessage = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    socket.sendTyping({ roomId }, false);
    if (!socket.sendRoomChat(roomId, body)) {
      setError('Room chat is reconnecting. Try again in a moment.');
      return;
    }
    setDraft('');
  };

  const composerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const enableNotifications = async () => {
    if (!('Notification' in window)) {
      study.notify('This browser does not support notifications.', 'info');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationsOn(permission === 'granted');
    study.notify(permission === 'granted' ? 'Shared timer notifications are on.' : 'Notifications were not allowed.', permission === 'granted' ? 'success' : 'info');
  };

  const reportRoom = () => void run('report-room', async () => {
    await api.report({ targetType: 'room', targetId: roomId, reason: 'other' });
    study.notify('Room reported for review.', 'success');
  });

  return (
    <div className={`room-page${specialFocus.allows('roomChat') ? '' : ' sf-hide-room-chat'}${specialFocus.allows('voicePrompts') ? '' : ' sf-hide-voice'}${specialFocus.allows('presenceFeed') ? '' : ' sf-hide-presence'}`}>
      <div className="room-head">
        <div>
          <h1>{activeRoom.visibility === 'private' && <Lock size={22} aria-label="Private room" />} {activeRoom.name}</h1>
          <p className="page-sub">
            {activeRoom.visibility === 'private' ? 'Private room' : 'Public room'} · {members.length} {plural(members.length, 'person', 'people')} here now
            {role ? ` · you are ${role}` : ''}.
          </p>
        </div>
        <div className="room-head-actions">
          {canModerate && <button type="button" className="btn btn-soft" onClick={createInvite} disabled={busy !== null}><Copy size={17} /> Copy invite link</button>}
          <Link to="/rooms" className="btn btn-soft"><ArrowLeft size={17} /> Leave room</Link>
        </div>
      </div>

      {(error || socket.socketError || socket.voiceError) && <p className="voice-error" role="alert">{error ?? socket.voiceError ?? socket.socketError}</p>}

      {user.shareActivity == null && <ConsentCard kind="shareActivity" />}
      {user.shareActivity === false && (
        <p className="consent-off-note">
          Your activity is private: members only see that you are here, not what you are running.
          You can share it from profile settings anytime.
        </p>
      )}

      <div className="room-layout">
        <div className="room-main-col">
          <section className="voice-stage" aria-labelledby="voice-heading">
            <div className="voice-head">
              <span className={`voice-icon${roomCallOn ? ' is-live' : ''}`}><Mic size={26} /></span>
              <div><h2 id="voice-heading">Voice call</h2><p className="voice-status">{callStatus}</p></div>
            </div>
            <div className="voice-actions">
              {!roomCallOn ? (
                <button type="button" className="btn btn-clay" onClick={() => void socket.startVoice()} disabled={socket.voiceBusy || socket.connection !== 'online'}>
                  {socket.voiceBusy ? <LoaderCircle size={18} className="spin" /> : <Phone size={18} />}
                  {socket.voiceBusy ? 'Starting…' : 'Start call'}
                </button>
              ) : (
                <>
                  <button type="button" className="btn btn-on-dark" onClick={socket.toggleMute}>{socket.muted || socket.deafened ? <MicOff size={18} /> : <Mic size={18} />}{socket.muted || socket.deafened ? 'Unmute' : 'Mute'}</button>
                  <button type="button" className="btn btn-on-dark" onClick={socket.toggleDeafen}>{socket.deafened ? <Volume2 size={18} /> : <VolumeX size={18} />}{socket.deafened ? 'Undeafen' : 'Deafen'}</button>
                  <ScreenQualitySelect value={socket.screenQuality} onChange={socket.setScreenQuality} />
                  <button type="button" className="btn btn-on-dark" onClick={() => void socket.toggleScreenShare()}>{socket.sharingScreen ? <MonitorX size={18} /> : <MonitorUp size={18} />}{socket.sharingScreen ? 'Stop sharing' : 'Share screen'}</button>
                  <button type="button" className="btn btn-leave-call" onClick={socket.stopVoice}><PhoneOff size={18} />Leave call</button>
                </>
              )}
            </div>
            <ScreenShareViews localStream={socket.localScreenStream} peers={socket.peers} />
            <div className="member-grid">
              {members.map((member) => {
                const isSelf = member.userId === user.id;
                const inCall = isSelf ? roomCallOn : member.voice;
                const memberSpeaking = inCall && (isSelf ? socket.speaking : Boolean(member.speaking));
                return (
                  <MemberTile
                    key={member.userId}
                    member={member}
                    isSelf={isSelf}
                    inCall={inCall}
                    speaking={memberSpeaking}
                  />
                );
              })}
              {others.length === 0 && (
                <div className="member-tile empty-tile">
                  <span className="empty-tile-icon"><Users size={24} /></span>
                  <span className="empty-tile-title">No one else yet</span>
                  <span className="member-status">{canModerate ? 'Copy an invite link so a friend can join.' : 'Ask the room owner for an invite link to share.'}</span>
                </div>
              )}
            </div>
            <p className="voice-note"><Info size={15} /><span>Only members of this room can join its call. Voice and screen share are peer-to-peer and are not recorded. Default screen share is 720p at 15 FPS to keep your PC light; higher quality is available in the selector.</span></p>
          </section>

          <section className="card room-chat-card" aria-labelledby="room-chat-heading">
            <div className="card-head"><h2 id="room-chat-heading">Room chat</h2><span className="mode-chip">Members only</span></div>
            <div className="room-messages" ref={messagesRef} aria-live="polite">
              {hasMoreMessages && (
                <button type="button" className="btn btn-soft btn-small load-older-btn" onClick={() => void loadOlderMessages()} disabled={loadingOlder}>
                  {loadingOlder ? 'Loading…' : 'Load older messages'}
                </button>
              )}
              {messages.length === 0 ? <p className="side-note">No messages yet. Say hello to the room.</p> : messages.map((message) => {
                const mine = message.senderId === user.id;
                return (
                  <div key={message.id} className={`chat-message${mine ? ' is-mine' : ''}`}>
                    {!mine && <Avatar userId={message.senderId} name={message.senderName} avatar={message.senderAvatar} size="sm" />}
                    <div className="chat-bubble-wrap">
                      <div className="chat-meta">
                        {!mine && <span className="chat-sender">{message.senderName}</span>}
                        <span className="chat-time">{formatChatTime(message.createdAt)}</span>
                        {!mine && <button type="button" className="message-report" aria-label="Report this message" onClick={() => void run(`report-${message.id}`, async () => { await api.report({ targetType: 'message', targetId: message.id, reason: 'other' }); study.notify('Message reported.', 'success'); })}><Flag size={13} /></button>}
                      </div>
                      <div className="chat-bubble">{message.body}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            <TypingIndicator users={socket.typingUsers.filter((item) => item.roomId === roomId)} />
            <form className="chat-composer" onSubmit={sendRoomMessage}>
              <label className="sr-only" htmlFor="room-chat-input">Message this room</label>
              <textarea id="room-chat-input" className="chat-input" rows={1} maxLength={1000} placeholder="Message this room…" value={draft} onChange={(e) => handleDraftChange(e.target.value)} onKeyDown={composerKey} disabled={socket.connection !== 'online'} />
              <button type="submit" className="btn btn-clay chat-send-btn" disabled={!draft.trim() || socket.connection !== 'online'}><Send size={17} />Send</button>
            </form>
          </section>
        </div>

        <aside className="side-col">
          <section className="card shared-timer-card pulse-host" aria-labelledby="shared-timer-heading">
            {sharedPulse.pulseKind && (
              <span key={sharedPulse.pulseId} className={`pulse-ring is-${sharedPulse.pulseKind}`} aria-hidden="true" />
            )}
            <div className="card-head"><h2 id="shared-timer-heading">Shared room timer</h2><span className="mode-chip">{PHASE_LABELS[timer.phase]}</span></div>
            <SharedTimerClock timer={timer} />
            <p className="side-note">
              {timer.status === 'running' ? 'Running for everyone in this room.' : timer.status === 'paused' ? 'Paused for everyone in this room.' : 'Ready when someone starts it.'}
              {timer.phase === 'focus' ? ` Round ${timer.round + 1}.` : ''}
            </p>
            {canControlTimer ? (
              <div className="timer-actions">
                {timer.status === 'idle' && <button className="btn btn-clay btn-small" onClick={() => socket.controlRoomTimer(roomId, 'start')}><Play size={16} />Start</button>}
                {timer.status === 'running' && <button className="btn btn-soft btn-small" onClick={() => socket.controlRoomTimer(roomId, 'pause')}><Pause size={16} />Pause</button>}
                {timer.status === 'paused' && <button className="btn btn-clay btn-small" onClick={() => socket.controlRoomTimer(roomId, 'resume')}><Play size={16} />Resume</button>}
                {timer.status !== 'idle' && <button className="btn btn-soft btn-small" onClick={() => socket.controlRoomTimer(roomId, 'finish')}>Finish</button>}
                {timer.status !== 'idle' && <button className="btn btn-soft btn-small" onClick={() => socket.controlRoomTimer(roomId, 'skip')}><SkipForward size={16} />Skip</button>}
                <button className="btn btn-soft btn-small" onClick={() => socket.controlRoomTimer(roomId, 'reset')}><RotateCcw size={16} />Reset</button>
              </div>
            ) : <p className="side-note">Only the owner or a moderator can control this timer.</p>}
            {canModerate && (
              <div className="timer-config">
                <label>Focus min<input className="text-input" type="number" min="1" max="180" value={focusMinutes} onChange={(e) => setFocusMinutes(Number(e.target.value))} /></label>
                <label>Short min<input className="text-input" type="number" min="1" max="60" value={shortMinutes} onChange={(e) => setShortMinutes(Number(e.target.value))} /></label>
                <label>Long min<input className="text-input" type="number" min="1" max="90" value={longMinutes} onChange={(e) => setLongMinutes(Number(e.target.value))} /></label>
                <button type="button" className="btn btn-soft btn-small" disabled={timer.status === 'running'} onClick={() => socket.controlRoomTimer(roomId, 'config', { focusSeconds: focusMinutes * 60, shortBreakSeconds: shortMinutes * 60, longBreakSeconds: longMinutes * 60 })}>Save lengths</button>
              </div>
            )}
            <button type="button" className="btn btn-soft btn-small" onClick={() => void enableNotifications()}><Bell size={16} />{notificationsOn ? 'Notifications on' : 'Enable notifications'}</button>
          </section>

          <section className="card your-timer-card pulse-host" aria-labelledby="your-timer-heading">
            {personalPulse.pulseKind && (
              <span key={personalPulse.pulseId} className={`pulse-ring is-${personalPulse.pulseKind}`} aria-hidden="true" />
            )}
            <div className="card-head"><h2 id="your-timer-heading">Your focus timer</h2><span className="mode-chip">{MODE_LABELS[study.mode]}</span></div>
            <div className="your-timer-time">{formatClock(study.remaining)}</div>
            <p className="your-timer-task">{study.selectedTask ? `Working on: ${study.selectedTask.title}` : study.mode === 'focus' ? 'No task selected' : 'Take a real break away from the screen.'}</p>
            {study.stopwatch && (
              <StopwatchMini
                activity={study.stopwatch.activity}
                startedAt={study.stopwatch.startedAt}
                onStop={() => void study.stopStopwatch()}
              />
            )}
            <button type="button" className={`btn your-timer-btn ${study.running ? 'btn-soft' : 'btn-clay'}`} onClick={study.toggleTimer}>
              <span key={study.running ? 'pause' : 'play'} className="btn-icon-swap" aria-hidden="true">
                {study.running ? <Pause size={18} /> : <Play size={18} />}
              </span>
              {personalLabel}
            </button>
          </section>

          <section className="card room-members-card" aria-labelledby="members-heading">
            <div className="card-head"><h2 id="members-heading">Members</h2><span className="mode-chip">{memberRecords.filter((m) => !m.banned).length}</span></div>
            <ul className="member-record-list">
              {memberRecords.map((member) => (
                <li key={member.userId}>
                  <Avatar userId={member.userId} name={member.displayName} avatar={member.avatar} size="sm" />
                  <span className="member-record-main">
                    <strong>{member.displayName}{member.userId === user.id ? ' (you)' : ''}</strong>
                    <small>@{member.username} · {member.banned ? 'banned' : member.role}</small>
                  </span>
                  {member.userId !== user.id && (
                    <span className="member-actions">
                      {isOwner && !member.banned && member.role !== 'owner' && (
                        <button className="text-button" disabled={busy !== null} onClick={() => void run(`role-${member.userId}`, async () => { await api.setRoomMemberRole(roomId, member.userId, member.role === 'moderator' ? 'member' : 'moderator'); await refreshMembers(); })}>
                          {member.role === 'moderator' ? 'Demote' : 'Moderator'}
                        </button>
                      )}
                      {isOwner && !member.banned && member.role !== 'owner' && (
                        <button className="text-button" disabled={busy !== null} onClick={() => void run(`transfer-${member.userId}`, async () => { await api.transferRoom(roomId, member.userId); const result = await api.room(roomId); setDetails(result.room); await refreshMembers(); study.notify('Room ownership transferred.', 'success'); })}>Make owner</button>
                      )}
                      {canModerate && !member.banned && member.role !== 'owner' && (isOwner || member.role === 'member') && (
                        <>
                          <button className="text-button" disabled={busy !== null} onClick={() => void run(`remove-${member.userId}`, async () => { await api.removeRoomMember(roomId, member.userId); await refreshMembers(); })}>Remove</button>
                          <button className="text-button danger-text" disabled={busy !== null} onClick={() => void run(`ban-${member.userId}`, async () => { await api.setRoomMemberBan(roomId, member.userId, true); await refreshMembers(); })}>Ban</button>
                        </>
                      )}
                      {canModerate && member.banned && (
                        <button className="text-button" disabled={busy !== null} onClick={() => void run(`unban-${member.userId}`, async () => { await api.setRoomMemberBan(roomId, member.userId, false); await refreshMembers(); })}>Unban</button>
                      )}
                      <button className="text-button" disabled={busy !== null} onClick={() => void run(`report-user-${member.userId}`, async () => { await api.report({ targetType: 'user', targetId: member.userId, reason: 'other' }); study.notify('User reported.', 'success'); })}>Report</button>
                      <button className="text-button" disabled={busy !== null} onClick={() => void run(`block-${member.userId}`, async () => { await api.blockUser(member.userId); study.notify(`${member.displayName} is blocked.`, 'success'); })}>Block</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {canModerate && (
            <section className="card room-settings-card" aria-labelledby="room-settings-heading">
              <h2 id="room-settings-heading">Room settings</h2>
              <form onSubmit={saveSettings}>
                <div className="form-field">
                  <label htmlFor="room-settings-name">Room name</label>
                  <input id="room-settings-name" className="text-input" value={roomName} onChange={(e) => setRoomName(e.target.value)} maxLength={40} />
                </div>
                <div className="form-field">
                  <label htmlFor="room-settings-visibility">Visibility</label>
                  <select id="room-settings-visibility" className="text-input" value={visibility} onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}>
                    <option value="public">Public</option>
                    <option value="private">Private · invite only</option>
                  </select>
                </div>
                <button className="btn btn-moss btn-small" type="submit" disabled={busy !== null}>Save settings</button>
              </form>

              <div className="invite-box">
                <h3>Invite links</h3>
                <div className="account-grid">
                  <label>Expires in hours<input className="text-input" type="number" min="1" max="720" value={inviteHours} onChange={(e) => setInviteHours(Number(e.target.value))} /></label>
                  <label>Max uses<input className="text-input" type="number" min="1" max="1000" value={inviteUses} onChange={(e) => setInviteUses(e.target.value)} placeholder="Unlimited" /></label>
                </div>
                <button className="btn btn-soft btn-small" onClick={createInvite} disabled={busy !== null}><Copy size={15} />Create and copy invite</button>
                {invites.length > 0 && (
                  <ul className="invite-list">
                    {invites.map((invite) => (
                      <li key={invite.id}>
                        <span>#{invite.id} · {invite.active ? 'active' : 'inactive'} · {invite.uses}{invite.maxUses ? `/${invite.maxUses}` : ''} uses{invite.expiresAt ? ` · expires ${new Date(invite.expiresAt).toLocaleString()}` : ''}</span>
                        {invite.active && <button className="text-button danger-text" disabled={busy !== null} onClick={() => void run(`revoke-${invite.id}`, async () => { await api.revokeRoomInvite(roomId, invite.id); await refreshInvites(); })}>Revoke</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          <section className="card room-danger-card">
            <h2>Room actions</h2>
            <div className="timer-actions">
              <button className="btn btn-soft btn-small" onClick={reportRoom} disabled={busy !== null}><Flag size={15} />Report room</button>
              {!isOwner && (
                <button className="btn btn-soft btn-small" disabled={busy !== null} onClick={() => void run('leave', async () => { await api.leaveRoomMembership(roomId); navigate('/rooms'); })}>Leave membership</button>
              )}
              {isOwner && (
                <button className="btn btn-danger btn-small" disabled={busy !== null} onClick={() => {
                  if (!window.confirm('Delete this room, its messages and invites? This cannot be undone.')) return;
                  void run('delete', async () => { await api.deleteRoom(roomId); navigate('/rooms'); });
                }}><Trash2 size={15} />Delete room</button>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
