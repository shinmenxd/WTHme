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
  // Keyed by URL so a failure/loaded state never sticks to the next app
  // shown in this slot when the name changes.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const tile = appTile(name);

  if (!url || failedUrl === url) {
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
    <span
      className={`app-icon ${className}`}
      style={{ width: size, height: size, position: 'relative' }}
      aria-hidden="true"
    >
      {loadedUrl !== url && (
        // Initial tile behind the favicon while it loads, so the slot is
        // never a blank flash; removed once the logo arrives.
        <span
          className="app-icon-tile"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            backgroundColor: tile.color,
            fontSize: Math.round(size * 0.48),
          }}
        >
          {tile.letter}
        </span>
      )}
      <img
        key={url}
        src={url}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        style={{ position: 'relative' }}
        onLoad={() => setLoadedUrl(url)}
        onError={() => setFailedUrl(url)}
      />
    </span>
  );
}
