import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check,
  Copy,
  LoaderCircle,
  MessageCircle,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { Avatar } from '../components/Avatar';
import { DoodleUnderline } from '../components/Doodles';
import type { FriendsList } from '../types';

const EMPTY_FRIENDS: FriendsList = { friends: [], incoming: [], outgoing: [] };

export function FriendsPage() {
  const { user } = useAuth();
  const socket = useSocket();
  const navigate = useNavigate();
  const [data, setData] = useState<FriendsList>(EMPTY_FRIENDS);
  const [loading, setLoading] = useState(true);
  const [handleInput, setHandleInput] = useState('');
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<'all' | 'pending'>('all');

  const loadFriends = useCallback(async () => {
    try {
      const next = await api.friends();
      setData(next);
    } catch {
      // Keep current list on transient error.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFriends();
  }, [loadFriends]);

  const { directory, subscribeFriends } = socket;

  useEffect(() => subscribeFriends(() => void loadFriends()), [subscribeFriends, loadFriends]);

  const presenceById = useMemo(() => {
    const map = new Map<number, (typeof directory)[number]>();
    for (const member of directory) map.set(member.userId, member);
    return map;
  }, [directory]);

  const copyHandle = async () => {
    if (!user) return;
    try {
      await navigator.clipboard.writeText(`@${user.username}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Could not copy to clipboard.');
    }
  };

  const handleAddFriend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const clean = handleInput.trim().replace(/^@+/, '');
    if (!clean) {
      setError('Enter a unique username (e.g. priya_studies).');
      return;
    }

    setSending(true);
    try {
      const res = await api.sendFriendRequest(clean);
      setHandleInput('');
      setNotice(
        res.accepted
          ? `You and @${res.username} are now friends!`
          : `Friend request sent to @${res.username}.`,
      );
      await loadFriends();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send friend request.');
    } finally {
      setSending(false);
    }
  };

  const handleRespond = async (requesterId: number, accept: boolean) => {
    setError(null);
    setNotice(null);
    setBusyId(requesterId);
    try {
      await api.respondFriendRequest(requesterId, accept);
      setNotice(accept ? 'Friend request accepted.' : 'Friend request declined.');
      await loadFriends();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (otherId: number, wasPending = false) => {
    setError(null);
    setNotice(null);
    setBusyId(otherId);
    try {
      await api.removeFriend(otherId);
      setNotice(wasPending ? 'Friend request cancelled.' : 'Friend removed.');
      await loadFriends();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not remove friend.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = data.incoming.length + data.outgoing.length;

  return (
    <div className="friends-page">
      <div className="page-head">
        <div>
          <h1 className="has-scribble">
            Friends
            <DoodleUnderline className="title-scribble" />
          </h1>
          <p className="page-sub">
            Add study partners using their unique <code>@username</code>, just like Discord.
          </p>
        </div>
        {user && (
          <div className="friend-handle-pill">
            <span>Your handle:</span>
            <strong>@{user.username}</strong>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={copyHandle}
              aria-label="Copy your username"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
      </div>

      <section className="card add-friend-card">
        <h2>
          <UserPlus size={18} aria-hidden="true" /> Add Friend
        </h2>
        <p className="muted-copy">
          Ask your friend for their unique handle (for example <code>@alex_study</code>).
        </p>
        <form className="add-friend-form" onSubmit={handleAddFriend}>
          <input
            className="text-input"
            type="text"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            placeholder="Enter a username (e.g. @alex_study)"
            maxLength={24}
            autoCapitalize="none"
            spellCheck={false}
            disabled={sending}
          />
          <button type="submit" className="btn btn-primary" disabled={sending}>
            {sending ? <LoaderCircle size={16} className="spin" /> : <UserPlus size={16} />}
            Send Request
          </button>
        </form>
        {error && <p className="form-error">{error}</p>}
        {notice && <p className="form-success">{notice}</p>}
      </section>

      <section className="card friends-list-card">
        <div className="friends-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            className={`btn btn-sm ${tab === 'all' ? 'btn-primary' : 'btn-soft'}`}
            onClick={() => setTab('all')}
          >
            <Users size={15} />
            Friend List ({data.friends.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pending'}
            className={`btn btn-sm ${tab === 'pending' ? 'btn-primary' : 'btn-soft'}`}
            onClick={() => setTab('pending')}
          >
            Pending Requests {pendingCount > 0 ? `(${pendingCount})` : ''}
          </button>
        </div>

        {loading ? (
          <div className="friends-empty">
            <LoaderCircle size={20} className="spin" />
            <span>Loading friends…</span>
          </div>
        ) : tab === 'all' ? (
          data.friends.length === 0 ? (
            <div className="friends-empty">
              <p>No friends added yet. Send a request using their unique <code>@username</code> above!</p>
            </div>
          ) : (
            <ul className="friends-rows">
              {data.friends.map((friend) => {
                const live = presenceById.get(friend.userId);
                const liveStatus = live?.status;
                const statusLabel = live?.online
                  ? liveStatus?.kind === 'focus'
                    ? `Focusing${liveStatus.taskTitle ? ` on ${liveStatus.taskTitle}` : ''}`
                    : liveStatus?.kind === 'tracking'
                      ? `Tracking${liveStatus.taskTitle ? ` ${liveStatus.taskTitle}` : ''}`
                      : 'Online'
                  : live?.away
                    ? 'Away (timer running)'
                    : 'Offline';

                return (
                  <li key={friend.userId} className="friend-row">
                    <div className="friend-row-info">
                      <Avatar
                        userId={friend.userId}
                        name={friend.displayName}
                        avatar={friend.avatar}
                        size="md"
                      />
                      <div className="friend-row-meta">
                        <div className="friend-row-name">
                          <strong>{friend.displayName}</strong>
                          <span className="friend-handle">@{friend.username}</span>
                        </div>
                        <span className={`friend-status ${live?.online ? 'is-online' : ''}`}>
                          <span className="friend-status-dot" aria-hidden="true" />
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                    <div className="friend-row-actions">
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={() => navigate(`/chat?user=${friend.userId}`)}
                      >
                        <MessageCircle size={15} />
                        Message
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busyId === friend.userId}
                        onClick={() => handleRemove(friend.userId, false)}
                        title="Remove friend"
                      >
                        <UserMinus size={15} />
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          <div className="friends-pending">
            {data.incoming.length === 0 && data.outgoing.length === 0 ? (
              <div className="friends-empty">
                <p>No pending friend requests right now.</p>
              </div>
            ) : (
              <>
                {data.incoming.length > 0 && (
                  <div className="friends-group">
                    <h3>Incoming ({data.incoming.length})</h3>
                    <ul className="friends-rows">
                      {data.incoming.map((req) => (
                        <li key={req.userId} className="friend-row">
                          <div className="friend-row-info">
                            <Avatar
                              userId={req.userId}
                              name={req.displayName}
                              avatar={req.avatar}
                              size="md"
                            />
                            <div className="friend-row-meta">
                              <div className="friend-row-name">
                                <strong>{req.displayName}</strong>
                                <span className="friend-handle">@{req.username}</span>
                              </div>
                              <span className="friend-status">Wants to be your study friend</span>
                            </div>
                          </div>
                          <div className="friend-row-actions">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyId === req.userId}
                              onClick={() => handleRespond(req.userId, true)}
                            >
                              <Check size={15} />
                              Accept
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={busyId === req.userId}
                              onClick={() => handleRespond(req.userId, false)}
                            >
                              <X size={15} />
                              Decline
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {data.outgoing.length > 0 && (
                  <div className="friends-group">
                    <h3>Sent ({data.outgoing.length})</h3>
                    <ul className="friends-rows">
                      {data.outgoing.map((req) => (
                        <li key={req.userId} className="friend-row">
                          <div className="friend-row-info">
                            <Avatar
                              userId={req.userId}
                              name={req.displayName}
                              avatar={req.avatar}
                              size="md"
                            />
                            <div className="friend-row-meta">
                              <div className="friend-row-name">
                                <strong>{req.displayName}</strong>
                                <span className="friend-handle">@{req.username}</span>
                              </div>
                              <span className="friend-status">Request pending…</span>
                            </div>
                          </div>
                          <div className="friend-row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={busyId === req.userId}
                              onClick={() => handleRemove(req.userId, true)}
                            >
                              <X size={15} />
                              Cancel
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
