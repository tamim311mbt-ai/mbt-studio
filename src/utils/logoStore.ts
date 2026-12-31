import type { LogoSlot } from '../types';

export interface StoredLogoEntry {
  dataUrl: string;
  originalDataUrl: string;
  fileName: string;
  isSvg: boolean;
  bgRemoved: boolean;
  removalMethod: 'none' | 'imgly' | 'canvas-fallback';
}

const DB_NAME = 'mbt_studio_assets';
const STORE_NAME = 'dual_logos';
const DB_VERSION = 1;

const FALLBACK_KEYS: Record<LogoSlot, string> = {
  lightBg: 'mbt_logo_light_bg',
  darkBg: 'mbt_logo_dark_bg',
};

function openLogoDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not encode logo file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read logo file.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Downscale oversized raster logos (keeping crisp PNG alpha transparency)
 * so persistent storage stays fast and reliable on mobile and desktop browsers.
 */
export async function compressLogoFileToDataUrl(file: File, maxDim = 768): Promise<string> {
  const isSvg = file.type.toLowerCase() === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (isSvg) {
    return blobToDataUrl(file);
  }

  const rawUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = rawUrl;
    });

    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) return blobToDataUrl(file);

    const longest = Math.max(natW, natH);
    if (longest <= maxDim && file.size <= 350_000) {
      return blobToDataUrl(file);
    }

    const scale = Math.min(1, maxDim / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return blobToDataUrl(file);

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return blobToDataUrl(file);
  } finally {
    URL.revokeObjectURL(rawUrl);
  }
}

export async function saveStoredLogo(slot: LogoSlot, entry: StoredLogoEntry): Promise<void> {
  const db = await openLogoDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(entry, slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    } catch {
      // Fall through to localStorage
    }
  }

  try {
    window.localStorage.setItem(FALLBACK_KEYS[slot], JSON.stringify(entry));
  } catch {
    // Ignore quota errors in restricted browsing modes
  }
}

export async function loadStoredLogo(slot: LogoSlot): Promise<StoredLogoEntry | null> {
  const db = await openLogoDb();
  if (db) {
    try {
      const result = await new Promise<StoredLogoEntry | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(slot);
        req.onsuccess = () => resolve(req.result as StoredLogoEntry | undefined);
        req.onerror = () => reject(req.error);
      });
      if (result && typeof result.dataUrl === 'string' && result.dataUrl.startsWith('data:')) {
        return result;
      }
    } catch {
      // Fall through to localStorage
    }
  }

  try {
    const raw = window.localStorage.getItem(FALLBACK_KEYS[slot]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLogoEntry>;
    if (
      parsed &&
      typeof parsed.dataUrl === 'string' &&
      parsed.dataUrl.startsWith('data:') &&
      typeof parsed.fileName === 'string'
    ) {
      return {
        dataUrl: parsed.dataUrl,
        originalDataUrl:
          typeof parsed.originalDataUrl === 'string' ? parsed.originalDataUrl : parsed.dataUrl,
        fileName: parsed.fileName,
        isSvg: Boolean(parsed.isSvg),
        bgRemoved: Boolean(parsed.bgRemoved),
        removalMethod:
          parsed.removalMethod === 'imgly' || parsed.removalMethod === 'canvas-fallback'
            ? parsed.removalMethod
            : 'none',
      };
    }
  } catch {
    // Ignore corrupted storage entries
  }
  return null;
}

export async function removeStoredLogo(slot: LogoSlot): Promise<void> {
  const db = await openLogoDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Also clear fallback below
    }
  }

  try {
    window.localStorage.removeItem(FALLBACK_KEYS[slot]);
  } catch {
    // Ignore storage errors
  }
}
