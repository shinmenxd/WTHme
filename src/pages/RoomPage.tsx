import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Copy,
  Info,
  LoaderCircle,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneOff,
  Play,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { MODE_LABELS, useStudy } from '../context/PomodoroContext';
import { Avatar } from '../components/Avatar';
import { formatClock, plural } from '../lib/format';
import type { RoomMember } from '../types';

type StatusTone = 'focus' | 'break' | 'idle';

function memberStatusLabel(
  member: RoomMember,
  now: number,
  inCall: boolean,
): { text: string; tone: StatusTone } {
  const { kind, endsAt } = member.status;
  if (kind === 'focus') {
    const left = endsAt != null ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null;
    if (left != null && left <= 0) return { text: 'Finishing a focus round', tone: 'focus' };
    return { text: left != null ? `Focusing · ${formatClock(left)}` : 'Focusing', tone: 'focus' };
  }
  if (kind === 'break') {
    const left = endsAt != null ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null;
    if (left != null && left <= 0) return { text: 'Break is ending', tone: 'break' };
    return { text: left != null ? `Break · ${formatClock(left)}` : 'On a break', tone: 'break' };
  }
  return { text: inCall ? 'In the call' : 'Here', tone: 'idle' };
}

export function RoomPage() {
  const params = useParams();
  const roomId = Number(params.roomId);
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    activeRoom,
    joinRoom,
    leaveRoom,
    connection,
    socketError,
    voiceOn,
    muted,
    deafened,
    speaking,
    voiceBusy,
    voiceError,
    activeCall,
    peers,
    startVoice,
    stopVoice,
    toggleMute,
    toggleDeafen,
  } = useSocket();
  const {
    mode,
    remaining,
    totalSeconds,
    running,
    selectedTask,
    toggleTimer,
    notify,
  } = useStudy();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!Number.isInteger(roomId) || roomId < 1) {
      navigate('/rooms', { replace: true });
      return;
    }
    joinRoom(roomId);
    return () => leaveRoom();
  }, [roomId, joinRoom, leaveRoom, navigate]);

  if (!user) return null;

  if (!activeRoom || activeRoom.id !== roomId) {
    return (
      <div className="room-page">
        <Link to="/rooms" className="back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          All rooms
        </Link>
        <section className="card room-loading-card">
          {socketError ? (
            <>
              <span className="empty-icon is-error" aria-hidden="true">
                <AlertCircle size={24} />
              </span>
              <h1>Could not open this room.</h1>
              <p>{socketError}</p>
              <Link to="/rooms" className="btn btn-moss">
                Back to rooms
              </Link>
            </>
          ) : (
            <>
              <LoaderCircle size={26} className="spin" aria-hidden="true" />
              <h1>Opening room…</h1>
              <p>
                {connection === 'online'
                  ? 'Checking who is here.'
                  : 'Waiting for the live connection.'}
              </p>
            </>
          )}
        </section>
      </div>
    );
  }

  const members = activeRoom.members;
  const others = members.filter((member) => member.userId !== user.id);
  const roomCallOn =
    voiceOn && activeCall?.scope === 'room' && activeCall.roomId === activeRoom.id;
  const voiceMemberCount = members.filter((member) => member.voice).length;
  const connectedPeers = peers.filter((peer) => peer.state === 'connected').length;
  const activeError = voiceError ?? socketError;
  const timerButtonLabel = running
    ? 'Pause'
    : remaining < totalSeconds && remaining > 0
      ? 'Resume'
      : 'Start';

  let callStatus: string;
  if (roomCallOn) {
    if (connection !== 'online') {
      callStatus = 'Reconnecting to the call…';
    } else if (peers.length === 0) {
      callStatus = 'You are in the call. Friends who join this room will connect to you.';
    } else if (connectedPeers === peers.length) {
      callStatus = `You are in the call with ${connectedPeers} ${plural(connectedPeers, 'friend')}.`;
    } else {
      callStatus = `Connecting to ${peers.length} ${plural(peers.length, 'friend')}…`;
    }
  } else if (voiceMemberCount === 0) {
    callStatus = 'No one is in the call yet. Start it when you want to talk.';
  } else {
    callStatus = `${voiceMemberCount} ${plural(voiceMemberCount, 'person', 'people')} in the call. Join to talk.`;
  }

  const copyInvite = async () => {
    const link = `${window.location.origin}/rooms/${roomId}`;
    try {
      await navigator.clipboard.writeText(link);
      notify('Invite link copied. Send it to a friend.', 'success');
    } catch {
      notify(`Could not copy the link. Copy this address instead: ${link}`, 'info');
    }
  };

  return (
    <div className="room-page">
      <div className="room-head">
        <div>
          <h1>{activeRoom.name}</h1>
          <p className="page-sub">
            {members.length} {plural(members.length, 'person', 'people')} in the room right now.
            {others.length > 0
              ? ' Everyone here can see who is focusing and who is in the call.'
              : ' Share the invite link so a friend can join you.'}
          </p>
        </div>
        <div className="room-head-actions">
          <button type="button" className="btn btn-soft" onClick={() => void copyInvite()}>
            <Copy size={17} aria-hidden="true" />
            Copy invite link
          </button>
          <Link to="/rooms" className="btn btn-soft">
            <ArrowLeft size={17} aria-hidden="true" />
            Leave room
          </Link>
        </div>
      </div>

      <div className="room-layout">
        <section className="voice-stage" aria-labelledby="voice-heading">
          <div className="voice-head">
            <span className={`voice-icon${roomCallOn ? ' is-live' : ''}`} aria-hidden="true">
              <Mic size={26} />
            </span>
            <div>
              <h2 id="voice-heading">Voice call</h2>
              <p className="voice-status">{callStatus}</p>
            </div>
          </div>

          {activeError && (
            <p className="voice-error" role="alert">
              {activeError}
            </p>
          )}

          <div className="voice-actions">
            {!roomCallOn ? (
              <button
                type="button"
                className="btn btn-clay"
                onClick={() => void startVoice()}
                disabled={voiceBusy || connection !== 'online'}
                title={connection !== 'online' ? 'Waiting for the live connection' : undefined}
              >
                {voiceBusy ? (
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                ) : (
                  <Phone size={18} aria-hidden="true" />
                )}
                {voiceBusy ? 'Starting…' : 'Start call'}
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-on-dark" onClick={toggleMute}>
                  {muted || deafened ? (
                    <MicOff size={18} aria-hidden="true" />
                  ) : (
                    <Mic size={18} aria-hidden="true" />
                  )}
                  {muted || deafened ? 'Unmute' : 'Mute'}
                </button>
                <button
                  type="button"
                  className="btn btn-on-dark"
                  onClick={toggleDeafen}
                  aria-pressed={deafened}
                  title={deafened ? 'Hear the call again' : 'Turn off your mic and silence the call'}
                >
                  {deafened ? (
                    <Volume2 size={18} aria-hidden="true" />
                  ) : (
                    <VolumeX size={18} aria-hidden="true" />
                  )}
                  {deafened ? 'Undeafen' : 'Deafen'}
                </button>
                <button type="button" className="btn btn-leave-call" onClick={stopVoice}>
                  <PhoneOff size={18} aria-hidden="true" />
                  Leave call
                </button>
              </>
            )}
          </div>

          <div className="member-grid">
            {members.map((member) => {
              const isSelf = member.userId === user.id;
              const inCall = isSelf ? roomCallOn : member.voice;
              const memberSpeaking = inCall && (isSelf ? speaking : Boolean(member.speaking));
              const status = memberStatusLabel(member, now, inCall);
              return (
                <div
                  key={member.userId}
                  className={`member-tile${inCall ? ' in-call' : ''}${
                    status.tone === 'focus' ? ' is-focusing' : ''
                  }${memberSpeaking ? ' is-speaking' : ''}`}
                >
                  {inCall && (
                    <span className="voice-badge" title="In the call" aria-label="In the call">
                      <Mic size={13} aria-hidden="true" />
                    </span>
                  )}
                  <Avatar
                    userId={member.userId}
                    name={member.displayName}
                    avatar={member.avatar}
                    size="lg"
                  />
                  <span className="member-name">{member.displayName}</span>
                  {isSelf && <span className="member-you">You</span>}
                  {memberSpeaking && <span className="speaking-pill">Speaking</span>}
                  <span className={`member-status status-${status.tone}`}>{status.text}</span>
                </div>
              );
            })}

            {others.length === 0 && (
              <div className="member-tile empty-tile">
                <span className="empty-tile-icon" aria-hidden="true">
                  <Users size={24} />
                </span>
                <span className="empty-tile-title">No one else yet</span>
                <span className="member-status">Copy the invite link so a friend can join.</span>
              </div>
            )}
          </div>

          <p className="voice-note">
            <Info size={15} aria-hidden="true" />
            <span>
              Voice uses your microphone. Your browser may ask for permission the first time.
              Everyone in this room can join the same call. Mute turns off your mic; deafen also
              silences everyone else for you.
            </span>
          </p>

          <div className="remote-audio" aria-hidden="true">
            {peers.map((peer) =>
              peer.stream ? (
                <audio
                  key={peer.userId}
                  autoPlay
                  playsInline
                  muted={deafened}
                  ref={(element) => {
                    if (element && element.srcObject !== peer.stream) {
                      element.srcObject = peer.stream;
                    }
                  }}
                />
              ) : null,
            )}
          </div>
        </section>

        <aside className="side-col">
          <section className="card your-timer-card" aria-labelledby="your-timer-heading">
            <div className="card-head">
              <h2 id="your-timer-heading">Your focus timer</h2>
              <span className="mode-chip">{MODE_LABELS[mode]}</span>
            </div>
            <div className="your-timer-time">{formatClock(remaining)}</div>
            <p className="your-timer-task">
              {selectedTask
                ? `Working on: ${selectedTask.title}`
                : mode === 'focus'
                  ? 'No task selected'
                  : 'Take a real break away from the screen.'}
            </p>
            <button
              type="button"
              className={`btn your-timer-btn ${running ? 'btn-soft' : 'btn-clay'}`}
              onClick={toggleTimer}
            >
              {running ? (
                <Pause size={18} aria-hidden="true" />
              ) : (
                <Play size={18} aria-hidden="true" />
              )}
              {timerButtonLabel}
            </button>
            <p className="side-note">
              The timer keeps running while you are in a room. Finished focus time is saved to
              your stats.
            </p>
          </section>

          <div className="room-tip">
            <Info size={17} aria-hidden="true" />
            <span>
              The tiles show each person’s status from their timer. Start a focus round on the
              Focus page or beside this room to show friends what you are working on.
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
