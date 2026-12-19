import { Timer } from 'lucide-react';

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <Timer size={22} strokeWidth={2.2} />
      </span>
      <span className="brand-word">Wthme</span>
    </span>
  );
}
