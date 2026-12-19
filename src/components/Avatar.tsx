import { initials } from '../lib/format';

type AvatarProps = {
  userId: number;
  name: string;
  avatar?: string | null;
  size?: 'sm' | 'md' | 'lg';
};

export function Avatar({ userId, name, avatar, size = 'md' }: AvatarProps) {
  const tone = Math.abs(userId) % 5;
  return (
    <span className={`avatar avatar-${size} tone-${tone}${avatar ? ' has-photo' : ''}`} aria-hidden="true">
      {avatar ? <img className="avatar-img" src={avatar} alt="" /> : initials(name)}
    </span>
  );
}
