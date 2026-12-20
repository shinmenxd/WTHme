import { useState } from 'react';
import { Eye, LoaderCircle, ShieldCheck } from 'lucide-react';
import { ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useStudy } from '../context/PomodoroContext';

/**
 * One-time permission prompts. Shown only while the matching preference is
 * still unanswered (null); Allow and Not now are equal choices, the answer
 * is saved on the account, and it can be changed anytime in profile
 * settings. Nothing is tracked or shared before Allow.
 */
export function ConsentCard({ kind }: { kind: 'autoTracking' | 'shareActivity' }) {
  const { updatePrivacy } = useAuth();
  const { notify } = useStudy();
  const [busy, setBusy] = useState<boolean | null>(null);

  const answer = async (allowed: boolean) => {
    setBusy(allowed);
    try {
      await updatePrivacy(
        kind === 'autoTracking' ? { autoTracking: allowed } : { shareActivity: allowed },
      );
      notify(
        allowed
          ? kind === 'autoTracking'
            ? 'Auto-tracking is on. You can turn it off anytime in profile settings.'
            : 'Room members can now see what you are running. Change it anytime in profile settings.'
          : 'Okay, it stays off. You can change this anytime in profile settings.',
        'info',
      );
    } catch (caught) {
      notify(
        caught instanceof ApiError ? caught.message : 'Could not save your choice. Please try again.',
        'error',
      );
      setBusy(null);
    }
  };

  const isTracking = kind === 'autoTracking';

  return (
    <section
      className="card glass-card consent-card"
      aria-labelledby={`consent-${kind}-heading`}
    >
      <div className="consent-head">
        <span className="hero-icon" aria-hidden="true">
          {isTracking ? <ShieldCheck size={20} /> : <Eye size={20} />}
        </span>
        <h2 id={`consent-${kind}-heading`}>
          {isTracking ? 'Allow auto-tracking?' : 'Share what you are running?'}
        </h2>
      </div>

      {isTracking ? (
        <>
          <p>
            With your permission, the PC tracker and browser helper can add time to your learning
            log by themselves — for example, that you spent 45 minutes in GTA 5 or on
            youtube.com.
          </p>
          <ul className="consent-points">
            <li>Only the app or website name and how long you used it.</li>
            <li>No window titles, page content, keystrokes, or screenshots by default.</li>
            <li>Counting pauses when you are idle, and entries can be edited or deleted.</li>
            <li>Timers you start yourself in Wthme work either way.</li>
          </ul>
        </>
      ) : (
        <>
          <p>
            With your permission, people in your study rooms can see what you are running right
            now — for example, &ldquo;Tracking GTA 5 · 32m&rdquo; or a focus round with its task
            name.
          </p>
          <ul className="consent-points">
            <li>Only the activity name and its timer, while it runs.</li>
            <li>If you close the tab, the running watch can stay visible until it ends.</li>
            <li>Without permission, members only see that you are online.</li>
          </ul>
        </>
      )}

      <div className="consent-actions">
        <button
          type="button"
          className="btn btn-clay"
          disabled={busy !== null}
          onClick={() => void answer(true)}
        >
          {busy === true && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
          Allow
        </button>
        <button
          type="button"
          className="btn btn-soft"
          disabled={busy !== null}
          onClick={() => void answer(false)}
        >
          {busy === false && <LoaderCircle size={17} className="spin" aria-hidden="true" />}
          Not now
        </button>
      </div>
    </section>
  );
}
