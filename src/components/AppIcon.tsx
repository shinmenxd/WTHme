import { useState } from 'react';
import { appIconUrl, appTile } from '../lib/appIcon';

/**
 * Logo for a tracked app/game/website: real favicon when known, otherwise a
 * styled initial-letter tile. Never renders a broken image.
 */
export function AppIcon({
  name,
  size = 28,
  className = '',
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const url = appIconUrl(name);
  const [failed, setFailed] = useState(false);
  const tile = appTile(name);

  if (!url || failed) {
    return (
      <span
        className={`app-icon app-icon-tile ${className}`}
        style={{ width: size, height: size, backgroundColor: tile.color, fontSize: Math.round(size * 0.48) }}
        aria-hidden="true"
      >
        {tile.letter}
      </span>
    );
  }

  return (
    <span className={`app-icon ${className}`} style={{ width: size, height: size }} aria-hidden="true">
      <img
        src={url}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
