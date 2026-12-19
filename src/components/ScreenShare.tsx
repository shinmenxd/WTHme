import { MonitorUp } from 'lucide-react';
import type { PeerInfo } from '../types';
import { SCREEN_QUALITIES } from '../context/SocketContext';
import type { ScreenQualityId } from '../context/SocketContext';

export function ScreenShareViews({
  localStream,
  peers,
}: {
  localStream: MediaStream | null;
  peers: PeerInfo[];
}) {
  const remote = peers.filter((peer) => peer.screenStream);
  if (!localStream && remote.length === 0) return null;
  return (
    <div className="screen-share-grid" aria-label="Shared screens">
      {localStream && (
        <figure className="screen-share-tile">
          <video
            autoPlay
            muted
            playsInline
            ref={(element) => {
              if (element && element.srcObject !== localStream) element.srcObject = localStream;
            }}
          />
          <figcaption><MonitorUp size={14} /> You are sharing</figcaption>
        </figure>
      )}
      {remote.map((peer) => (
        <figure className="screen-share-tile" key={peer.userId}>
          <video
            autoPlay
            muted
            playsInline
            ref={(element) => {
              if (element && element.srcObject !== peer.screenStream) element.srcObject = peer.screenStream ?? null;
            }}
          />
          <figcaption><MonitorUp size={14} /> {peer.displayName} is sharing</figcaption>
        </figure>
      ))}
    </div>
  );
}


export function ScreenQualitySelect({
  value,
  onChange,
  className = '',
}: {
  value: ScreenQualityId;
  onChange: (quality: ScreenQualityId) => Promise<void>;
  className?: string;
}) {
  return (
    <label className={`screen-quality ${className}`}>
      <span className="sr-only">Screen share quality</span>
      <select
        className="text-input screen-quality-select"
        value={value}
        onChange={(event) => void onChange(event.target.value as ScreenQualityId)}
        title="Higher quality uses more CPU, GPU and internet"
      >
        {Object.entries(SCREEN_QUALITIES).map(([id, quality]) => (
          <option key={id} value={id}>{quality.label}</option>
        ))}
      </select>
    </label>
  );
}
