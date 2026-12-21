/*
 * Custom background picture.
 *
 * The picture is kept on this device only (IndexedDB, with a localStorage
 * fallback). It is never uploaded to the server, so each device can have its
 * own background. When a picture is set, the app switches to translucent
 * "glass" surfaces — see the `has-custom-bg` rules in styles.css.
 */

const DB_NAME = 'wthme-appearance';
const STORE_NAME = 'kv';
const BG_KEY = 'background-image';
const LS_KEY = 'wthme-background-image';
const ADJ_LS_KEY = 'wthme-bg-adjustments';
export const BACKGROUND_CHANGED_EVENT = 'wthme:background-changed';

export interface BgAdjustments {
  blur: number;
  brightness: number;
  contrast: number;
  saturate: number;
  warmth: number;
  dim: number;
}

export const DEFAULT_BG_ADJUSTMENTS: BgAdjustments = {
  blur: 14,
  brightness: 88,
  contrast: 106,
  saturate: 112,
  warmth: 0,
  dim: 42,
};

export interface BgPreset {
  id: string;
  label: string;
  dataUrl: string | null;
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.replace(/\s+/g, ' ').trim())}`;
}

export const BG_PRESETS: BgPreset[] = [
  { id: 'smoked-dusk', label: 'Smoked Dusk', dataUrl: null },
  {
    id: 'amber-nebula',
    label: 'Amber Nebula',
    dataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><defs><radialGradient id="a" cx="76%" cy="18%" r="58%"><stop offset="0%" stop-color="#e59965" stop-opacity="0.72"/><stop offset="55%" stop-color="#6b3d28" stop-opacity="0.32"/><stop offset="100%" stop-color="#090b0f" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="18%" cy="82%" r="56%"><stop offset="0%" stop-color="#6f87c9" stop-opacity="0.52"/><stop offset="100%" stop-color="#090b0f" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="#090b0f"/><rect width="1600" height="900" fill="url(#a)"/><rect width="1600" height="900" fill="url(#b)"/></svg>',
    ),
  },
  {
    id: 'twilight-aurora',
    label: 'Twilight',
    dataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><defs><radialGradient id="a" cx="24%" cy="22%" r="55%"><stop offset="0%" stop-color="#7aa2f7" stop-opacity="0.68"/><stop offset="100%" stop-color="#090b12" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="82%" cy="76%" r="58%"><stop offset="0%" stop-color="#e59965" stop-opacity="0.62"/><stop offset="100%" stop-color="#090b12" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="#090b12"/><rect width="1600" height="900" fill="url(#a)"/><rect width="1600" height="900" fill="url(#b)"/></svg>',
    ),
  },
  {
    id: 'rose-ember',
    label: 'Rose Ember',
    dataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><defs><radialGradient id="a" cx="80%" cy="20%" r="58%"><stop offset="0%" stop-color="#e88b7d" stop-opacity="0.68"/><stop offset="100%" stop-color="#0a090e" stop-opacity="0"/></radialGradient><radialGradient id="b" cx="16%" cy="80%" r="55%"><stop offset="0%" stop-color="#e59965" stop-opacity="0.54"/><stop offset="100%" stop-color="#0a090e" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="#0a090e"/><rect width="1600" height="900" fill="url(#a)"/><rect width="1600" height="900" fill="url(#b)"/></svg>',
    ),
  },
  {
    id: 'copper-velvet',
    label: 'Copper',
    dataUrl: svgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><defs><radialGradient id="a" cx="50%" cy="28%" r="62%"><stop offset="0%" stop-color="#d98254" stop-opacity="0.7"/><stop offset="100%" stop-color="#08090c" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="#08090c"/><rect width="1600" height="900" fill="url(#a)"/></svg>',
    ),
  },
];

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_DIMENSION = 1920;

let clearTimer: number | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

async function idbGet(): Promise<string | null> {
  const db = await openDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(BG_KEY);
      request.onsuccess = () =>
        resolve(typeof request.result === 'string' ? request.result : null);
      request.onerror = () => reject(request.error ?? new Error('Could not read background'));
    });
  } finally {
    db.close();
  }
}

async function idbSet(value: string | null): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const store = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME);
      const request = value === null ? store.delete(BG_KEY) : store.put(value, BG_KEY);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('Could not save background'));
    });
  } finally {
    db.close();
  }
}

export async function loadBackground(): Promise<string | null> {
  try {
    const fromDb = await idbGet();
    if (fromDb) return fromDb;
  } catch {
    // Fall through to localStorage.
  }
  try {
    return window.localStorage.getItem(LS_KEY);
  } catch {
    return null;
  }
}

export async function saveBackground(dataUrl: string): Promise<void> {
  try {
    await idbSet(dataUrl);
    try {
      window.localStorage.removeItem(LS_KEY);
    } catch {
      // Nothing to clean up.
    }
    return;
  } catch {
    // IndexedDB blocked or full — try localStorage before giving up.
  }
  try {
    window.localStorage.setItem(LS_KEY, dataUrl);
  } catch {
    throw new Error(
      'This device does not have room to save that picture. Try a smaller image.',
    );
  }
}

export async function clearBackground(): Promise<void> {
  try {
    await idbSet(null);
  } catch {
    // Still clear the fallback below.
  }
  try {
    window.localStorage.removeItem(LS_KEY);
  } catch {
    // Private browsing can block local storage.
  }
}

/**
 * Show or hide the background picture. The image itself lives in a CSS
 * variable; the `has-custom-bg` class on <html> turns on the glass surfaces
 * and fades the picture layer in (see styles.css).
 */
export function applyBackground(dataUrl: string | null): void {
  const root = document.documentElement;
  if (clearTimer !== null) {
    window.clearTimeout(clearTimer);
    clearTimer = null;
  }
  if (dataUrl) {
    root.style.setProperty('--user-bg-image', `url("${dataUrl}")`);
    // Let the browser paint the layer at opacity 0 first so it can fade in.
    requestAnimationFrame(() => root.classList.add('has-custom-bg'));
  } else {
    root.classList.remove('has-custom-bg');
    // Keep the image around until the fade-out finishes.
    clearTimer = window.setTimeout(() => {
      root.style.removeProperty('--user-bg-image');
      clearTimer = null;
    }, 500);
  }
  window.dispatchEvent(new CustomEvent(BACKGROUND_CHANGED_EVENT, { detail: dataUrl }));
}

export function loadBgAdjustments(): BgAdjustments {
  try {
    const raw = window.localStorage.getItem(ADJ_LS_KEY);
    if (!raw) return { ...DEFAULT_BG_ADJUSTMENTS };
    const parsed = JSON.parse(raw) as Partial<BgAdjustments>;
    return {
      blur: typeof parsed.blur === 'number' ? parsed.blur : DEFAULT_BG_ADJUSTMENTS.blur,
      brightness: typeof parsed.brightness === 'number' ? parsed.brightness : DEFAULT_BG_ADJUSTMENTS.brightness,
      contrast: typeof parsed.contrast === 'number' ? parsed.contrast : DEFAULT_BG_ADJUSTMENTS.contrast,
      saturate: typeof parsed.saturate === 'number' ? parsed.saturate : DEFAULT_BG_ADJUSTMENTS.saturate,
      warmth: typeof parsed.warmth === 'number' ? parsed.warmth : DEFAULT_BG_ADJUSTMENTS.warmth,
      dim: typeof parsed.dim === 'number' ? parsed.dim : DEFAULT_BG_ADJUSTMENTS.dim,
    };
  } catch {
    return { ...DEFAULT_BG_ADJUSTMENTS };
  }
}

export function applyBgAdjustments(adj: BgAdjustments): void {
  const root = document.documentElement;
  root.style.setProperty('--bg-blur', `${adj.blur}px`);
  root.style.setProperty('--bg-brightness', `${adj.brightness}%`);
  root.style.setProperty('--bg-contrast', `${adj.contrast}%`);
  root.style.setProperty('--bg-saturate', `${adj.saturate}%`);
  root.style.setProperty('--bg-warmth', `${adj.warmth}%`);
  root.style.setProperty('--bg-dim', (adj.dim / 100).toFixed(2));
}

export function saveBgAdjustments(adj: BgAdjustments): void {
  applyBgAdjustments(adj);
  try {
    window.localStorage.setItem(ADJ_LS_KEY, JSON.stringify(adj));
  } catch {
    // Ignore storage errors in private browsing.
  }
}

/** Load the saved picture (if any) and apply it. Safe to call on start-up. */
export async function initBackground(): Promise<void> {
  applyBgAdjustments(loadBgAdjustments());
  const saved = await loadBackground();
  if (saved) applyBackground(saved);
}

/**
 * Turn a picked file into a background-ready data URL: downscaled to at most
 * 1920px on the long side and re-encoded, so storage stays small even for
 * big phone photos.
 */
export async function fileToBackgroundDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Choose an image file (JPG, PNG or WebP).');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('That picture is too large. Choose one under 15 MB.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Could not read that picture. Try a JPG, PNG or WebP file.');
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close?.();
    throw new Error('Could not prepare that picture.');
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const webp = canvas.toDataURL('image/webp', 0.82);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', 0.82);
}
