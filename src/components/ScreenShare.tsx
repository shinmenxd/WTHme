import { MonitorUp } from 'lucide-react';
import type { PeerInfo } from '../types';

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
          <figcaption><MonitorUp size={14} /> You are sharing · 720p · 15 FPS</figcaption>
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
