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
export const BACKGROUND_CHANGED_EVENT = 'wthme:background-changed';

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

/** Load the saved picture (if any) and apply it. Safe to call on start-up. */
export async function initBackground(): Promise<void> {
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
