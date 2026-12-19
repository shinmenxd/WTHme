import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, LoaderCircle, Mic, Plus, Users, WifiOff } from 'lucide-react';
import { api, ApiError } from '../api';
import { useSocket } from '../context/SocketContext';
import { useStudy } from '../context/PomodoroContext';
import { Avatar } from '../components/Avatar';
import { plural } from '../lib/format';

export function RoomsPage() {
  const { lobby, connection } = useSocket();
  const { notify } = useStudy();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const sortedRooms = [...lobby].sort((a, b) => b.onlineCount - a.onlineCount || a.id - b.id);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Please enter a room name.');
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const result = await api.createRoom(cleanName);
      setName('');
      navigate(`/rooms/${result.room.id}`);
    } catch (caught) {
      const message = caught instanceof ApiError ? caught.message : 'Could not create the room.';
      setError(message);
      notify(message, 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Study rooms</h1>
          <p className="page-sub">
            Pick a room to study with your friends. Start a call when you want to talk.
          </p>
        </div>
      </div>

      {connection !== 'online' && (
        <div className="soft-banner" role="status">
          <WifiOff size={17} aria-hidden="true" />
          <span>
            {connection === 'replaced'
              ? 'This tab is disconnected because Study Nook is open in another tab.'
              : 'Live rooms are reconnecting. You can still create a room; people will appear once the connection returns.'}
          </span>
        </div>
      )}

      <section className="card create-card" aria-labelledby="create-room-heading">
        <div className="create-copy">
          <h2 id="create-room-heading">Start a new room</h2>
          <p>Give it a name your friends will recognize. Anyone with an account can enter.</p>
        </div>
        <form className="create-form" onSubmit={handleCreate}>
          <label className="sr-only" htmlFor="room-name">
            Room name
          </label>
          <input
            id="room-name"
            className="text-input"
            type="text"
            placeholder="e.g. Sunday library"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={40}
            disabled={creating}
          />
          <button type="submit" className="btn btn-clay" disabled={creating}>
            {creating ? <LoaderCircle size={18} className="spin" /> : <Plus size={18} />}
            Create room
          </button>
        </form>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section aria-labelledby="rooms-list-heading">
        <div className="section-head">
          <h2 id="rooms-list-heading">Open a room</h2>
          <span className="head-note">
            {sortedRooms.length} {plural(sortedRooms.length, 'room')}
          </span>
        </div>

        {sortedRooms.length === 0 ? (
          <div className="card empty-board">
            <span className="empty-icon" aria-hidden="true">
              <Users size={24} />
            </span>
            <h3>No rooms yet</h3>
            <p>Create the first room above. It will stay here for you and your friends.</p>
          </div>
        ) : (
          <div className="rooms-grid">
            {sortedRooms.map((room) => {
              const live = room.onlineCount > 0;
              const voiceCount = room.members.filter((member) => member.voice).length;
              const names = room.members.map((member) => member.displayName);
              const shownNames =
                names.length > 4 ? `${names.slice(0, 4).join(', ')} +${names.length - 4}` : names.join(', ');

              return (
                <article key={room.id} className={`card room-card${live ? ' is-live' : ''}`}>
                  <div className="room-card-top">
                    <h3>{room.name}</h3>
                    <span className={`live-pill${live ? ' is-live' : ''}`}>
                      {live && <span className="live-dot" aria-hidden="true" />}
                      {live
                        ? `${room.onlineCount} here now`
                        : 'Empty right now'}
                    </span>
                  </div>

                  <div className="room-people">
                    {room.members.length > 0 ? (
                      <>
                        <div className="avatar-stack" aria-hidden="true">
                          {room.members.slice(0, 4).map((member) => (
                            <Avatar
                              key={member.userId}
                              userId={member.userId}
                              name={member.displayName}
                              avatar={member.avatar}
                              size="sm"
                            />
                          ))}
                        </div>
                        <span className="room-names">{shownNames}</span>
                      </>
                    ) : (
                      <span className="room-empty-note">Be the first one here.</span>
                    )}
                  </div>

                  <div className="room-card-foot">
                    {voiceCount > 0 && (
                      <span className="room-voice-line">
                        <Mic size={14} aria-hidden="true" />
                        {voiceCount === 1
                          ? '1 person is in a call'
                          : `${voiceCount} people are in a call`}
                      </span>
                    )}
                    <Link
                      to={`/rooms/${room.id}`}
                      className={`room-enter${live ? '' : ' quiet'}`}
                    >
                      Enter room
                      <ArrowRight size={17} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
