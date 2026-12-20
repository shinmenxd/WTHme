import { Avatar } from './Avatar';
import type { TypingUser } from '../context/SocketContext';

/** Small avatar + animated dots while someone is typing. */
export function TypingIndicator({ users }: { users: TypingUser[] }) {
  if (users.length === 0) return null;
  const label =
    users.length === 1
      ? `${users[0].displayName} is typing`
      : `${users.map((user) => user.displayName).join(', ')} are typing`;
  return (
    <div className="typing-indicator" role="status" aria-label={label}>
      <span className="typing-avatars" aria-hidden="true">
        {users.slice(0, 3).map((user) => (
          <Avatar key={user.userId} userId={user.userId} name={user.displayName} avatar={user.avatar} size="sm" />
        ))}
      </span>
      <span className="typing-bubble" aria-hidden="true">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </span>
      <span className="typing-label">{label}…</span>
    </div>
  );
}
