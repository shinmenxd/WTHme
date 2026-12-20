import { useState } from 'react';
import { Crosshair, Settings2, X } from 'lucide-react';
import { useSpecialFocus } from '../context/SpecialFocusContext';
import { SPECIAL_FOCUS_OPTIONS } from '../lib/specialFocus';

/**
 * Entry point + settings for Special Focus Mode. Lives on the Focus page:
 * one tap to enter, and a small panel to choose what stays allowed.
 */
export function SpecialFocusCard() {
  const { active, prefs, enter, exit, setPref } = useSpecialFocus();
  const [open, setOpen] = useState(false);

  return (
    <section className={`card special-focus-card${active ? ' is-active' : ''}`} aria-labelledby="special-focus-heading">
      <div className="special-focus-head">
        <span className="special-focus-icon" aria-hidden="true">
          <Crosshair size={20} />
        </span>
        <div className="special-focus-copy">
          <h2 id="special-focus-heading">Special Focus Mode</h2>
          <p>
            {active
              ? 'You are in deep focus. Only what you allowed can reach you.'
              : 'One tap to silence calls, chats and distractions — you choose what stays.'}
          </p>
        </div>
        <div className="special-focus-actions">
          <button
            type="button"
            className="btn btn-soft btn-small"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            <Settings2 size={15} aria-hidden="true" />
            Choose
          </button>
          <button
            type="button"
            className={`btn btn-small ${active ? 'btn-soft' : 'btn-clay'}`}
            onClick={active ? exit : enter}
          >
            {active ? 'Exit focus' : 'Start focusing'}
          </button>
        </div>
      </div>

      {open && (
        <div className="special-focus-panel">
          <p className="special-focus-panel-note">
            While Special Focus Mode is on, only the things you switch on here stay visible or
            can reach you. Your choices are remembered.
          </p>
          <ul className="special-focus-options">
            {SPECIAL_FOCUS_OPTIONS.map((option) => (
              <li key={option.key} className="special-focus-option">
                <span className="special-focus-option-copy">
                  <span className="special-focus-option-label">{option.label}</span>
                  <span className="special-focus-option-hint">{option.hint}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs[option.key]}
                  aria-label={`${option.label} during Special Focus Mode`}
                  className={`focus-switch${prefs[option.key] ? ' is-on' : ''}`}
                  onClick={() => setPref(option.key, !prefs[option.key])}
                >
                  <span className="focus-switch-knob" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-soft btn-small" onClick={() => setOpen(false)}>
            <X size={15} aria-hidden="true" />
            Done
          </button>
        </div>
      )}
    </section>
  );
}

/** Shown instead of a feature the user switched off in Special Focus Mode. */
export function SpecialFocusBlocked({ feature }: { feature: string }) {
  const { exit } = useSpecialFocus();
  return (
    <section className="card special-focus-blocked">
      <span className="special-focus-icon" aria-hidden="true">
        <Crosshair size={20} />
      </span>
      <h2>{feature} is off during Special Focus</h2>
      <p>You switched this off to stay focused. Exit Special Focus Mode to bring it back.</p>
      <button type="button" className="btn btn-clay btn-small" onClick={exit}>
        Exit Special Focus
      </button>
    </section>
  );
}
