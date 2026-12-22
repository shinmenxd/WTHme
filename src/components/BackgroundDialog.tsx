import { useDialogFocus } from '../lib/useDialogFocus';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ImagePlus, LoaderCircle, RotateCcw, Trash2, X } from 'lucide-react';
import {
  applyBgAdjustments,
  applyBackground,
  BG_PRESETS,
  clearBackground,
  DEFAULT_BG_ADJUSTMENTS,
  fileToBackgroundDataUrl,
  loadBgAdjustments,
  loadBackground,
  saveBgAdjustments,
  saveBackground,
} from '../lib/background';
import type { BgAdjustments } from '../lib/background';
import { useStudy } from '../context/PomodoroContext';

interface SliderDef {
  key: keyof BgAdjustments;
  label: string;
  min: number;
  max: number;
  unit: string;
}

const SLIDERS: SliderDef[] = [
  { key: 'blur', label: 'Blur', min: 0, max: 50, unit: 'px' },
  { key: 'brightness', label: 'Brightness', min: 30, max: 150, unit: '%' },
  { key: 'contrast', label: 'Contrast', min: 60, max: 160, unit: '%' },
  { key: 'saturate', label: 'Saturation', min: 0, max: 200, unit: '%' },
  { key: 'warmth', label: 'Warmth', min: 0, max: 60, unit: '%' },
  { key: 'dim', label: 'Dim overlay', min: 0, max: 85, unit: '%' },
];

export function BackgroundDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLElement>(open);
  const { notify } = useStudy();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [background, setBackground] = useState<string | null>(null);
  const [adj, setAdj] = useState<BgAdjustments>(() => loadBgAdjustments());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadBackground().then((saved) => {
      if (!cancelled) setBackground(saved);
    });
    setAdj(loadBgAdjustments());
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updateSlider = (key: keyof BgAdjustments, value: number) => {
    const next = { ...adj, [key]: value };
    setAdj(next);
    saveBgAdjustments(next);
  };

  const resetSliders = () => {
    const next = { ...DEFAULT_BG_ADJUSTMENTS };
    setAdj(next);
    saveBgAdjustments(next);
  };

  const pickPreset = async (dataUrl: string | null) => {
    setBusy(true);
    try {
      if (dataUrl === null) {
        await clearBackground();
        setBackground(null);
        applyBackground(null);
      } else {
        await saveBackground(dataUrl);
        setBackground(dataUrl);
        applyBackground(dataUrl);
      }
      applyBgAdjustments(adj);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not apply background.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await fileToBackgroundDataUrl(file);
      await saveBackground(dataUrl);
      setBackground(dataUrl);
      applyBackground(dataUrl);
      applyBgAdjustments(adj);
      notify('Custom background set.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not use that picture.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section ref={dialogRef} className="profile-dialog bg-studio-dialog" role="dialog" aria-modal="true" aria-label="Background & Lightroom Studio">
        <div className="profile-dialog-head">
          <div>
            <h2>Background Studio</h2>
            <p className="bg-studio-sub">Pick a backdrop or upload your own, then tune blur, brightness, contrast &amp; saturation.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="bg-studio-body">
          <div className="bg-preset-row" role="group" aria-label="Background presets">
            {BG_PRESETS.map((preset) => {
              const active = preset.dataUrl === null ? background === null : background === preset.dataUrl;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`bg-preset-chip${active ? ' is-active' : ''}`}
                  onClick={() => void pickPreset(preset.dataUrl)}
                  disabled={busy}
                >
                  <span
                    className="bg-preset-swatch"
                    style={
                      preset.dataUrl
                        ? { backgroundImage: `url("${preset.dataUrl}")` }
                        : { background: 'radial-gradient(circle at 75% 20%, rgba(229,153,101,0.55), #090b0f 70%)' }
                    }
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          <div className="bg-upload-actions">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handleFile}
            />
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              {busy ? <LoaderCircle size={16} className="spin" /> : <ImagePlus size={16} />}
              <span>Upload custom photo</span>
            </button>
            {background && (
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => void pickPreset(null)}
                disabled={busy}
              >
                <Trash2 size={16} />
                <span>Reset to Smoked Dusk</span>
              </button>
            )}
          </div>

          <div className="bg-sliders-grid">
            {SLIDERS.map((s) => (
              <label key={s.key} className="bg-slider-row">
                <div className="bg-slider-head">
                  <span>{s.label}</span>
                  <span className="bg-slider-val">
                    {adj[s.key]}
                    {s.unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  value={adj[s.key]}
                  onChange={(e) => updateSlider(s.key, Number(e.target.value))}
                />
              </label>
            ))}
          </div>

          <div className="bg-studio-footer">
            <button type="button" className="btn btn-soft" onClick={resetSliders}>
              <RotateCcw size={15} />
              <span>Reset adjustments</span>
            </button>
            <button type="button" className="btn btn-clay" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
