import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  LoaderCircle,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Avatar } from '../components/Avatar';
import { formatChatTime, plural } from '../lib/format';
import type { ChatMessage } from '../types';

type ThreadKey = 'group' | number;

function keyFor(active: ThreadKey): string {
  return active === 'group' ? 'group' : String(active);
}

export function ChatPage() {
  const { user } = useAuth();
  const {
    connection,
    directory,
    groupCall,
    activeCall,
    voiceOn,
    muted,
    deafened,
    speaking,
    voiceBusy,
    voiceError,
    peers,
    startGroupVoice,
    startDirectCall,
    stopVoice,
    toggleMute,
    toggleDeafen,
    sendChat,
    subscribeChat,
  } = useSocket();

  const myId = user?.id ?? -1;
  const [active, setActive] = useState<ThreadKey>('group');
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<ThreadKey>('group');
  activeRef.current = active;

  const others = useMemo(
    () => directory.filter((member) => member.userId !== myId),
    [directory, myId],
  );
  const activeTarget = active === 'group' ? null : (others.find((member) => member.userId === active) ?? null);
  const currentKey = keyFor(active);
  const activeMessages = threads[currentKey] ?? [];
  const onlineCount = directory.filter((member) => member.online).length;

  const groupCallOn = voiceOn && activeCall?.scope === 'group';
  const dmCallOn =
    voiceOn && activeCall?.scope === 'dm' && activeCall.target.userId === activeTarget?.userId;
  const dmPeer = activeTarget ? peers.find((peer) => peer.userId === activeTarget.userId) : undefined;
  const connectedPeers = peers.filter((peer) => peer.state === 'connected').length;

  let groupCallStatus = '';
  if (groupCallOn) {
    if (peers.length === 0) groupCallStatus = 'You are the only one in the call.';
    else if (connectedPeers === peers.length) {
      groupCallStatus = `In the call with ${connectedPeers} ${plural(connectedPeers, 'friend')}.`;
    } else groupCallStatus = `Connecting to ${peers.length} ${plural(peers.length, 'friend')}…`;
  }

  let dmCallStatus = '';
  if (dmCallOn && activeTarget) {
    if (!dmPeer) dmCallStatus = `Calling ${activeTarget.displayName}…`;
    else if (dmPeer.state === 'connected') dmCallStatus = `In call with ${activeTarget.displayName}.`;
    else dmCallStatus = `Connecting to ${activeTarget.displayName}…`;
  }

  // New messages from the live socket go into the right thread.
  useEffect(() => {
    return subscribeChat((message) => {
      const key =
        message.recipientId == null
          ? 'group'
          : String(message.senderId === myId ? message.recipientId : message.senderId);

      setThreads((previous) => {
        const existing = previous[key] ?? [];
        if (existing.some((item) => item.id === message.id)) return previous;
        return {
          ...previous,
          [key]: [...existing, message].sort((a, b) => a.id - b.id),
        };
      });

      const viewing = keyFor(activeRef.current);
      if (viewing !== key) {
        setUnread((previous) => ({ ...previous, [key]: (previous[key] ?? 0) + 1 }));
      }
    });
  }, [subscribeChat, myId]);

  // Show the right conversation when a private call starts or is accepted.
  useEffect(() => {
    if (!voiceOn || activeCall?.scope !== 'dm') return;
    const targetId = activeCall.target.userId;
    if (active === targetId) return;
    setActive(targetId);
    setUnread((previous) => ({ ...previous, [String(targetId)]: 0 }));
  }, [voiceOn, activeCall, active]);

  // Load saved history when a conversation is opened.
  useEffect(() => {
    let cancelled = false;
    const key = keyFor(active);
    setError(null);
    setLoadingKey(key);
    setUnread((previous) => ({ ...previous, [key]: 0 }));

    api
      .chatMessages(active === 'group' ? null : active)
      .then((result) => {
        if (cancelled) return;
        setThreads((previous) => {
          const merged = [...(previous[key] ?? [])];
          for (const message of result.messages) {
            if (!merged.some((item) => item.id === message.id)) merged.push(message);
          }
          merged.sort((a, b) => a.id - b.id);
          return { ...previous, [key]: merged };
        });
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load messages.');
      })
      .finally(() => {
        if (!cancelled) setLoadingKey((current) => (current === key ? null : current));
      });

    return () => {
      cancelled = true;
    };
  }, [active, myId]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [currentKey, activeMessages.length, loadingKey]);

  if (!user) return null;

  const handleSend = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    if (active !== 'group' && !activeTarget) return;

    const sent = sendChat(active === 'group' ? null : active, body);
    if (!sent) {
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

  const openThread = (next: ThreadKey) => {
    setActive(next);
    setDraft('');
    setError(null);
    setUnread((previous) => ({ ...previous, [keyFor(next)]: 0 }));
  };

  const callLabel = activeTarget
    ? activeTarget.online
      ? `Call ${activeTarget.displayName}`
      : `${activeTarget.displayName} is offline`
    : 'Private chat';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Chat</h1>
          <p className="page-sub">
            Talk with everyone in one room or send a private message. Start a group call, or call
            one friend directly.
          </p>
        </div>
      </div>

      <div className="chat-shell glass-panel">
        <aside className="chat-sidebar" aria-label="Conversations">
          <div className="chat-sidebar-title">Conversations</div>

          <button
            type="button"
            className={`chat-thread${active === 'group' ? ' is-active' : ''}`}
            onClick={() => openThread('group')}
          >
            <span className="chat-group-avatar" aria-hidden="true">
              <Users size={19} />
            </span>
            <span className="chat-thread-info">
              <span className="chat-thread-name">Everyone</span>
              <span className="chat-thread-sub">Group chat · {onlineCount} online</span>
            </span>
            {groupCall.count > 0 && (
              <span className="call-dot" title="Group call is live" aria-label="Group call is live">
                <Mic size={12} aria-hidden="true" />
              </span>
            )}
            {(unread.group ?? 0) > 0 && <span className="unread-badge">{unread.group}</span>}
          </button>

          <div className="chat-section-label">Private chats</div>
          <div className="chat-people-list">
            {others.length === 0 ? (
              <p className="chat-empty-people">
                No one else is here yet. When a friend creates an account, they show up here.
              </p>
            ) : (
              others.map((person) => {
                const unreadCount = unread[String(person.userId)] ?? 0;
                return (
                  <div
                    key={person.userId}
                    className={`chat-person-row${active === person.userId ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="chat-person"
                      onClick={() => openThread(person.userId)}
                    >
                      <span className="chat-avatar-wrap">
                        <Avatar
                          userId={person.userId}
                          name={person.displayName}
                          avatar={person.avatar}
                          size="sm"
                        />
                        {person.online && <span className="online-dot" aria-hidden="true" />}
                      </span>
                      <span className="chat-person-info">
                        <span className="chat-person-name">{person.displayName}</span>
                        <span className="chat-person-status">
                          {person.online
                            ? person.status?.kind === 'focus'
                              ? person.status.taskTitle
                                ? `Focusing: ${person.status.taskTitle}`
                                : 'Focusing now'
                              : person.status?.kind === 'break'
                                ? 'On a break'
                                : 'Online'
                            : 'Offline'}
                        </span>
                      </span>
                      {unreadCount > 0 && <span className="unread-badge">{unreadCount}</span>}
                    </button>
                    <button
                      type="button"
                      className="chat-call-btn"
                      onClick={() => void startDirectCall(person)}
                      disabled={!person.online || voiceBusy}
                      aria-label={`Call ${person.displayName}`}
                      title={person.online ? `Call ${person.displayName}` : `${person.displayName} is offline`}
                    >
                      <Phone size={16} aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <section className="chat-main" aria-label={active === 'group' ? 'Group chat' : callLabel}>
          <header className="chat-head">
            <div className="chat-head-title">
              {active === 'group' ? (
                <span className="chat-group-avatar small" aria-hidden="true">
                  <Users size={17} />
                </span>
              ) : (
                activeTarget && (
                  <Avatar
                    userId={activeTarget.userId}
                    name={activeTarget.displayName}
                    avatar={activeTarget.avatar}
                    size="sm"
                  />
                )
              )}
              <div>
                <h2>{active === 'group' ? 'Everyone' : (activeTarget?.displayName ?? 'Private chat')}</h2>
                <p>
                  {active === 'group'
                    ? 'A group chat for every Wthme member.'
                    : activeTarget
                      ? activeTarget.online
                        ? 'Online · private chat and call'
                        : 'Offline · messages are saved for later'
                      : 'Choose a friend from the list.'}
                </p>
              </div>
            </div>

            {active === 'group' ? (
              groupCallOn ? (
                <div className="call-controls">
                  <span className="call-live">
                    <span className="live-dot" aria-hidden="true" />
                    {groupCallStatus}
                    {speaking && <span className="speaking-pill">Speaking</span>}
                  </span>
                  <button type="button" className="btn btn-soft btn-small" onClick={toggleMute}>
                    {muted || deafened ? (
                      <MicOff size={16} aria-hidden="true" />
                    ) : (
                      <Mic size={16} aria-hidden="true" />
                    )}
                    {muted || deafened ? 'Unmute' : 'Mute'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft btn-small"
                    onClick={toggleDeafen}
                    aria-pressed={deafened}
                  >
                    {deafened ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
                    {deafened ? 'Undeafen' : 'Deafen'}
                  </button>
                  <button type="button" className="btn btn-leave-light btn-small" onClick={stopVoice}>
                    <PhoneOff size={16} aria-hidden="true" />
                    Leave
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-moss"
                  onClick={() => void startGroupVoice()}
                  disabled={voiceBusy || connection !== 'online'}
                >
                  {voiceBusy ? (
                    <LoaderCircle size={17} className="spin" aria-hidden="true" />
                  ) : (
                    <Phone size={17} aria-hidden="true" />
                  )}
                  {groupCall.count > 0 ? `Join group call (${groupCall.count})` : 'Start group call'}
                </button>
              )
            ) : activeTarget ? (
              dmCallOn ? (
                <div className="call-controls">
                  <span className="call-live">
                    <span className="live-dot" aria-hidden="true" />
                    {dmCallStatus}
                    {speaking && <span className="speaking-pill">Speaking</span>}
                    {dmPeer?.speaking && (
                      <span className="speaking-pill is-other">
                        {activeTarget?.displayName.split(' ')[0]} is speaking
                      </span>
                    )}
                  </span>
                  <button type="button" className="btn btn-soft btn-small" onClick={toggleMute}>
                    {muted || deafened ? (
                      <MicOff size={16} aria-hidden="true" />
                    ) : (
                      <Mic size={16} aria-hidden="true" />
                    )}
                    {muted || deafened ? 'Unmute' : 'Mute'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft btn-small"
                    onClick={toggleDeafen}
                    aria-pressed={deafened}
                  >
                    {deafened ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
                    {deafened ? 'Undeafen' : 'Deafen'}
                  </button>
                  <button type="button" className="btn btn-leave-light btn-small" onClick={stopVoice}>
                    <PhoneOff size={16} aria-hidden="true" />
                    Leave
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-moss"
                  onClick={() => void startDirectCall(activeTarget)}
                  disabled={!activeTarget.online || voiceBusy || connection !== 'online'}
                  title={
                    activeTarget.online ? `Call ${activeTarget.displayName}` : `${activeTarget.displayName} is offline`
                  }
                >
                  {voiceBusy ? (
                    <LoaderCircle size={17} className="spin" aria-hidden="true" />
                  ) : (
                    <Phone size={17} aria-hidden="true" />
                  )}
                  {activeTarget.online ? `Call ${activeTarget.displayName.split(' ')[0]}` : 'Offline'}
                </button>
              )
            ) : null}
          </header>

          {(voiceError || error) && (
            <p className="chat-call-error" role="alert">
              {voiceError ?? error}
            </p>
          )}

          {active === 'group' && groupCall.count > 0 && !groupCallOn && (
            <div className="group-call-banner">
              <span className="live-dot" aria-hidden="true" />
              <span>
                {groupCall.members.length > 0
                  ? groupCall.members.map((member) => member.displayName).join(', ')
                  : `${groupCall.count} ${plural(groupCall.count, 'person', 'people')}`}{' '}
                {groupCall.count === 1 ? 'is' : 'are'} in the group call.
                {peers
                  .filter((peer) => peer.speaking)
                  .map((peer) => ` · ${peer.displayName} is speaking`)
                  .join('')}
              </span>
              <button
                type="button"
                className="btn btn-soft btn-small"
                onClick={() => void startGroupVoice()}
                disabled={voiceBusy || connection !== 'online'}
              >
                <Phone size={15} aria-hidden="true" />
                Join
              </button>
            </div>
          )}

          <div className="chat-messages" ref={listRef} aria-live="polite">
            {loadingKey === currentKey && activeMessages.length === 0 ? (
              <div className="chat-loading">
                <LoaderCircle size={20} className="spin" aria-hidden="true" />
                <span>Loading messages…</span>
              </div>
            ) : activeMessages.length === 0 ? (
              <div className="chat-empty">
                <span className="chat-empty-icon" aria-hidden="true">
                  <MessageCircle size={24} />
                </span>
                <strong>No messages yet</strong>
                <p>
                  {active === 'group'
                    ? 'Say hello to everyone.'
                    : activeTarget
                      ? `Start a private chat with ${activeTarget.displayName}.`
                      : 'Start the conversation.'}
                </p>
              </div>
            ) : (
              activeMessages.map((message) => {
                const mine = message.senderId === myId;
                const showSender = active === 'group' && !mine;
                return (
                  <div key={message.id} className={`chat-message${mine ? ' is-mine' : ''}`}>
                    {!mine && (
                      <Avatar
                        userId={message.senderId}
                        name={message.senderName}
                        avatar={message.senderAvatar}
                        size="sm"
                      />
                    )}
                    <div className="chat-bubble-wrap">
                      <div className="chat-meta">
                        {showSender && <span className="chat-sender">{message.senderName}</span>}
                        <span className="chat-time">{formatChatTime(message.createdAt)}</span>
                      </div>
                      <div className="chat-bubble">{message.body}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form className="chat-composer" onSubmit={handleSend}>
            <label className="sr-only" htmlFor="chat-input">
              Type a message
            </label>
            <textarea
              id="chat-input"
              className="chat-input"
              rows={1}
              maxLength={1000}
              placeholder={
                connection !== 'online'
                  ? 'Reconnecting to chat…'
                  : active === 'group'
                    ? 'Message everyone…'
                    : `Message ${activeTarget?.displayName ?? 'your friend'}…`
              }
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKey}
              disabled={connection !== 'online'}
            />
            <button
              type="submit"
              className="btn btn-clay chat-send-btn"
              disabled={!draft.trim() || connection !== 'online'}
            >
              <Send size={17} aria-hidden="true" />
              Send
            </button>
          </form>
          <p className="chat-hint">Press Enter to send. Use Shift + Enter for a new line.</p>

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
      </div>
    </>
  );
}
