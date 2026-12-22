import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Ban, Flag, LoaderCircle, MessageCircle, Mic, MicOff, MonitorUp, MonitorX, Phone, PhoneOff, Send, Users, Volume2, VolumeX } from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Avatar } from '../components/Avatar';
import { ScreenQualitySelect, ScreenShareViews } from '../components/ScreenShare';
import { TypingIndicator } from '../components/TypingIndicator';
import { useSpecialFocus } from '../context/SpecialFocusContext';
import { SpecialFocusBlocked } from '../components/SpecialFocusPanel';
import { formatChatTime } from '../lib/format';
import type { BlockedUser, ChatMessage, ReportReason } from '../types';

const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'harassment', label: 'Harassment' },
  { value: 'spam', label: 'Spam' },
  { value: 'abuse', label: 'Abuse' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Other' },
];

export function ChatPage() {
  const { user } = useAuth();
  const socket = useSocket();
  const specialFocus = useSpecialFocus();
  const myId = user?.id ?? -1;
  const [searchParams] = useSearchParams();
  const [active, setActive] = useState<number | null>(() => {
    const raw = Number(searchParams.get('user'));
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  });
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({});
  const [hasMore, setHasMore] = useState<Record<string, boolean>>({});
  const [loadingOlder, setLoadingOlder] = useState(false);
  const keepScrollRef = useRef(false);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [reportReason, setReportReason] = useState<ReportReason>('harassment');
  const listRef = useRef<HTMLDivElement | null>(null);
  const typingSentAtRef = useRef(0);
  const activeRef = useRef<number | null>(null);
  activeRef.current = active;

  const others = useMemo(() => socket.directory.filter((member) => member.userId !== myId), [socket.directory, myId]);
  const activeTarget = active == null ? null : (others.find((member) => member.userId === active) ?? null);
  const activeMessages = active == null ? [] : (threads[String(active)] ?? []);
  const dmCallOn = socket.voiceOn && socket.activeCall?.scope === 'dm' && socket.activeCall.target.userId === activeTarget?.userId;
  const dmPeer = activeTarget ? socket.peers.find((peer) => peer.userId === activeTarget.userId) : undefined;

  useEffect(() => {
    if (active == null && others.length > 0) setActive(others[0].userId);
  }, [active, others]);

  useEffect(() => {
    api.blockedUsers().then((result) => setBlocked(result.blocked)).catch(() => setBlocked([]));
  }, []);

  useEffect(() => socket.subscribeChat((message) => {
    if (message.roomId != null || message.recipientId == null) return;
    const otherId = message.senderId === myId ? message.recipientId : message.senderId;
    const key = String(otherId);
    setThreads((previous) => {
      const existing = previous[key] ?? [];
      if (existing.some((item) => item.id === message.id)) return previous;
      return { ...previous, [key]: [...existing, message].sort((a, b) => a.id - b.id) };
    });
    if (activeRef.current !== otherId) setUnread((previous) => ({ ...previous, [key]: (previous[key] ?? 0) + 1 }));
  }), [socket, myId]);

  useEffect(() => {
    if (socket.voiceOn && socket.activeCall?.scope === 'dm') setActive(socket.activeCall.target.userId);
  }, [socket.voiceOn, socket.activeCall]);

  useEffect(() => {
    if (active == null) return;
    let cancelled = false;
    const key = String(active);
    setError(null);
    setLoading(true);
    setUnread((previous) => ({ ...previous, [key]: 0 }));
    api.chatMessages(active)
      .then((result) => {
        if (cancelled) return;
        setHasMore((previous) => ({ ...previous, [key]: result.hasMore }));
        setThreads((previous) => {
          const merged = [...(previous[key] ?? [])];
          for (const message of result.messages) if (!merged.some((item) => item.id === message.id)) merged.push(message);
          return { ...previous, [key]: merged.sort((a, b) => a.id - b.id) };
        });
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : 'Could not load messages.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [active]);

  useEffect(() => {
    if (keepScrollRef.current) {
      keepScrollRef.current = false;
      return;
    }
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [active, activeMessages.length, loading]);

  const loadOlder = async () => {
    if (active == null || loadingOlder || activeMessages.length === 0) return;
    const key = String(active);
    const list = listRef.current;
    const previousHeight = list?.scrollHeight ?? 0;
    const previousTop = list?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const result = await api.chatMessages(active, activeMessages[0].id);
      keepScrollRef.current = true;
      setHasMore((previous) => ({ ...previous, [key]: result.hasMore }));
      setThreads((previous) => {
        const merged = [...(previous[key] ?? [])];
        for (const message of result.messages) {
          if (!merged.some((item) => item.id === message.id)) merged.push(message);
        }
        return { ...previous, [key]: merged.sort((a, b) => a.id - b.id) };
      });
      requestAnimationFrame(() => {
        const node = listRef.current;
        if (node) node.scrollTop = previousTop + (node.scrollHeight - previousHeight);
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  if (!user) return null;

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (active == null) return;
    const now = Date.now();
    if (value.trim() && now - typingSentAtRef.current > 2000) {
      typingSentAtRef.current = now;
      socket.sendTyping({ toUserId: active }, true);
    }
    if (!value.trim()) socket.sendTyping({ toUserId: active }, false);
  };

  const handleSend = (event: FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || active == null) return;
    socket.sendTyping({ toUserId: active }, false);
    if (!socket.sendChat(active, body)) {
      setError('Chat is reconnecting. Try sending again in a moment.');
      return;
    }
    setDraft('');
    setError(null);
  };

  const handleComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const showError = (caught: unknown, fallback: string) => setError(caught instanceof ApiError ? caught.message : fallback);

  const blockActive = async () => {
    if (!activeTarget || !window.confirm(`Block ${activeTarget.displayName}? They will not be able to message or call you.`)) return;
    try {
      await api.blockUser(activeTarget.userId);
      setBlocked((previous) => [...previous, { ...activeTarget, blockedAt: new Date().toISOString() }]);
      setActive(null);
      setNotice(`${activeTarget.displayName} is blocked.`);
    } catch (caught) { showError(caught, 'Could not block this person.'); }
  };

  const report = async (targetType: 'user' | 'message', targetId: number) => {
    try {
      await api.report({ targetType, targetId, reason: reportReason });
      setNotice('Report sent. An administrator can review it.');
    } catch (caught) { showError(caught, 'Could not send the report.'); }
  };

  const unblock = async (person: BlockedUser) => {
    try {
      await api.unblockUser(person.userId);
      setBlocked((previous) => previous.filter((item) => item.userId !== person.userId));
      setNotice(`${person.displayName} is unblocked.`);
    } catch (caught) { showError(caught, 'Could not unblock this person.'); }
  };

  if (!specialFocus.allows('privateChat')) return <SpecialFocusBlocked feature="Private chat" />;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Private chat</h1>
          <p className="page-sub">Message or call one friend. Group conversation now lives inside each study room.</p>
        </div>
        <Link className="btn btn-soft" to="/rooms"><Users size={17} /> Open rooms</Link>
      </div>

      <div className="chat-shell glass-panel">
        <aside className="chat-sidebar" aria-label="Private conversations">
          <div className="chat-sidebar-title">Friends</div>
          <div className="chat-people-list">
            {others.length === 0 ? (
              <p className="chat-empty-people">Join a room with a friend first. People you share a room with will appear here.</p>
            ) : others.map((person) => (
              <div key={person.userId} className={`chat-person-row${active === person.userId ? ' is-active' : ''}`}>
                <button type="button" className="chat-person" onClick={() => { setActive(person.userId); setDraft(''); }}>
                  <span className="chat-avatar-wrap">
                    <Avatar userId={person.userId} name={person.displayName} avatar={person.avatar} size="sm" />
                    {person.online && <span className="online-dot" aria-hidden="true" />}
                  </span>
                  <span className="chat-person-info">
                    <span className="chat-person-name">{person.displayName}</span>
                    <span className="chat-person-status">{person.status?.kind === 'tracking' ? `Tracking ${person.status.taskTitle ?? 'time'}${person.online ? '' : ' · away'}` : person.online ? (person.status?.kind === 'focus' ? `Focusing${person.status.taskTitle ? ` on ${person.status.taskTitle}` : ' now'}` : person.status?.kind === 'break' ? 'On a break' : 'Online') : 'Offline'}</span>
                  </span>
                  {(unread[String(person.userId)] ?? 0) > 0 && <span className="unread-badge">{unread[String(person.userId)]}</span>}
                </button>
                <button type="button" className="chat-call-btn" onClick={() => void socket.startDirectCall(person)} disabled={!person.online || socket.voiceBusy} aria-label={`Call ${person.displayName}`}><Phone size={16} /></button>
              </div>
            ))}
          </div>
          {blocked.length > 0 && (
            <div className="blocked-list">
              <div className="chat-section-label">Blocked</div>
              {blocked.map((person) => (
                <div className="blocked-row" key={person.userId}>
                  <span>{person.displayName}</span>
                  <button type="button" className="text-button" onClick={() => void unblock(person)}>Unblock</button>
                </div>
              ))}
            </div>
          )}
        </aside>

        <section className="chat-main" aria-label={activeTarget ? `Chat with ${activeTarget.displayName}` : 'Private chat'}>
          <header className="chat-head">
            <div className="chat-head-title">
              {activeTarget && <Avatar userId={activeTarget.userId} name={activeTarget.displayName} avatar={activeTarget.avatar} size="sm" />}
              <div>
                <h2>{activeTarget?.displayName ?? 'Choose a friend'}</h2>
                <p>{activeTarget ? (activeTarget.online ? 'Online · private chat and call' : 'Offline · messages are saved for later') : 'Private messages stay between two people.'}</p>
              </div>
            </div>
            {activeTarget && (
              <div className="call-controls">
                {dmCallOn ? (
                  <>
                    <span className="call-live"><span className="live-dot" />{dmPeer?.state === 'connected' ? `In call with ${activeTarget.displayName}` : `Calling ${activeTarget.displayName}…`}{socket.speaking && <span className="speaking-pill">Speaking</span>}</span>
                    <button type="button" className="btn btn-soft btn-small" onClick={socket.toggleMute}>{socket.muted || socket.deafened ? <MicOff size={16} /> : <Mic size={16} />}{socket.muted || socket.deafened ? 'Unmute' : 'Mute'}</button>
                    <button type="button" className="btn btn-soft btn-small" onClick={socket.toggleDeafen}>{socket.deafened ? <Volume2 size={16} /> : <VolumeX size={16} />}{socket.deafened ? 'Undeafen' : 'Deafen'}</button>
                    <ScreenQualitySelect value={socket.screenQuality} onChange={socket.setScreenQuality} />
                    <button type="button" className="btn btn-soft btn-small" onClick={() => void socket.toggleScreenShare()}>{socket.sharingScreen ? <MonitorX size={16} /> : <MonitorUp size={16} />}{socket.sharingScreen ? 'Stop sharing' : 'Share screen'}</button>
                    <button type="button" className="btn btn-leave-light btn-small" onClick={socket.stopVoice}><PhoneOff size={16} />Leave</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-moss" onClick={() => void socket.startDirectCall(activeTarget)} disabled={!activeTarget.online || socket.voiceBusy || socket.connection !== 'online'}>
                    {socket.voiceBusy ? <LoaderCircle size={17} className="spin" /> : <Phone size={17} />}
                    {activeTarget.online ? `Call ${activeTarget.displayName.split(' ')[0]}` : 'Offline'}
                  </button>
                )}
              </div>
            )}
          </header>

          {activeTarget && (
            <div className="safety-bar">
              <label>Report reason
                <select className="text-input" value={reportReason} onChange={(e) => setReportReason(e.target.value as ReportReason)}>
                  {REPORT_REASONS.map((reason) => <option key={reason.value} value={reason.value}>{reason.label}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-soft btn-small" onClick={() => void report('user', activeTarget.userId)}><Flag size={15} /> Report</button>
              <button type="button" className="btn btn-soft btn-small" onClick={() => void blockActive()}><Ban size={15} /> Block</button>
            </div>
          )}

          {(socket.voiceError || error || socket.socketError) && <p className="chat-call-error" role="alert">{socket.voiceError ?? error ?? socket.socketError}</p>}
          {notice && <p className="chat-notice" role="status">{notice}</p>}

          <ScreenShareViews localStream={socket.localScreenStream} peers={socket.peers} />
          <div className="chat-messages" ref={listRef} aria-live="polite">
            {active != null && hasMore[String(active)] && (
              <button type="button" className="btn btn-soft btn-small load-older-btn" onClick={() => void loadOlder()} disabled={loadingOlder}>
                {loadingOlder ? 'Loading…' : 'Load older messages'}
              </button>
            )}
            {loading && activeMessages.length === 0 ? (
              <div className="chat-loading"><LoaderCircle size={20} className="spin" /><span>Loading messages…</span></div>
            ) : activeMessages.length === 0 ? (
              <div className="chat-empty">
                <span className="chat-empty-icon"><MessageCircle size={24} /></span>
                <strong>No messages yet</strong>
                <p>{activeTarget ? `Start a private chat with ${activeTarget.displayName}.` : 'Join a room to meet study friends.'}</p>
              </div>
            ) : activeMessages.map((message) => {
              const mine = message.senderId === myId;
              return (
                <div key={message.id} className={`chat-message${mine ? ' is-mine' : ''}`}>
                  {!mine && <Avatar userId={message.senderId} name={message.senderName} avatar={message.senderAvatar} size="sm" />}
                  <div className="chat-bubble-wrap">
                    <div className="chat-meta">
                      <span className="chat-time">{formatChatTime(message.createdAt)}</span>
                      {!mine && <button type="button" className="message-report" onClick={() => void report('message', message.id)} aria-label="Report this message"><Flag size={13} /></button>}
                    </div>
                    <div className="chat-bubble">{message.body}</div>
                  </div>
                </div>
              );
            })}
          </div>

          <TypingIndicator
            users={socket.typingUsers.filter((item) => item.roomId === null && item.userId === active)}
          />
          <form className="chat-composer" onSubmit={handleSend}>
            <label className="sr-only" htmlFor="chat-input">Type a message</label>
            <textarea id="chat-input" className="chat-input" rows={1} maxLength={1000} placeholder={socket.connection !== 'online' ? 'Reconnecting to chat…' : activeTarget ? `Message ${activeTarget.displayName}…` : 'Choose a friend first'} value={draft} onChange={(e) => handleDraftChange(e.target.value)} onKeyDown={handleComposerKey} disabled={socket.connection !== 'online' || !activeTarget} />
            <button type="submit" className="btn btn-clay chat-send-btn" disabled={!draft.trim() || socket.connection !== 'online' || !activeTarget}><Send size={17} />Send</button>
          </form>
          <p className="chat-hint">Press Enter to send. Use Shift + Enter for a new line.</p>
        </section>
      </div>
    </>
  );
}
