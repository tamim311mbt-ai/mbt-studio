import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogoSlot } from '../types';
import {
  removeImageBackgroundClientSide,
  type BgRemovalProgress,
} from '../utils/backgroundRemoval';
import {
  blobToDataUrl,
  compressLogoFileToDataUrl,
  loadStoredLogo,
  removeStoredLogo,
  saveStoredLogo,
} from '../utils/logoStore';

export interface ActiveLogoAsset {
  slot: LogoSlot;
  fileName: string;
  isSvg: boolean;
  originalUrl: string;
  activeUrl: string;
  bgRemoved: boolean;
  removalMethod: 'none' | 'imgly' | 'canvas-fallback';
  saved: boolean;
}

export interface DualLogoAssets {
  lightBg: ActiveLogoAsset | null;
  darkBg: ActiveLogoAsset | null;
}

export interface DualLogoElements {
  lightBg: HTMLImageElement | null;
  darkBg: HTMLImageElement | null;
}

interface UseLogoAssetOptions {
  onSlotFileNameChange: (slot: LogoSlot, fileName: string | null) => void;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load logo image.'));
    img.src = url;
  });
}

/**
 * Manages two dedicated, persistently saved logo slots:
 * - lightBg: logo used on light/white backgrounds (typically dark/black artwork)
 * - darkBg:  logo used on dark/black backgrounds (typically white/light artwork)
 *
 * Persisted immediately in IndexedDB (with localStorage fallback) so saved logos
 * survive page refreshes AND are preserved during 15-minute draft auto-cleanup.
 */
export function useLogoAsset({ onSlotFileNameChange }: UseLogoAssetOptions) {
  const [assets, setAssets] = useState<DualLogoAssets>({ lightBg: null, darkBg: null });
  const [elements, setElements] = useState<DualLogoElements>({ lightBg: null, darkBg: null });
  const [removingSlot, setRemovingSlot] = useState<LogoSlot | null>(null);
  const [bgProgress, setBgProgress] = useState<BgRemovalProgress | null>(null);
  const [notes, setNotes] = useState<Record<LogoSlot, string | null>>({
    lightBg: null,
    darkBg: null,
  });

  const assetsRef = useRef<DualLogoAssets>(assets);
  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  const setSlotNote = useCallback((slot: LogoSlot, message: string | null) => {
    setNotes((prev) => ({ ...prev, [slot]: message }));
  }, []);

  // Hydrate both persistently saved logos on startup
  useEffect(() => {
    let active = true;

    const hydrateSlot = async (slot: LogoSlot) => {
      const stored = await loadStoredLogo(slot);
      if (!active || !stored) return;
      try {
        const imgEl = await loadImage(stored.dataUrl);
        if (!active) return;
        setAssets((prev) => ({
          ...prev,
          [slot]: {
            slot,
            fileName: stored.fileName,
            isSvg: stored.isSvg,
            originalUrl: stored.originalDataUrl,
            activeUrl: stored.dataUrl,
            bgRemoved: stored.bgRemoved,
            removalMethod: stored.removalMethod,
            saved: true,
          },
        }));
        setElements((prev) => ({ ...prev, [slot]: imgEl }));
        onSlotFileNameChange(slot, stored.fileName);
      } catch {
        // Ignore broken persisted entry cleanly
      }
    };

    void hydrateSlot('lightBg');
    void hydrateSlot('darkBg');

    return () => {
      active = false;
    };
  }, [onSlotFileNameChange]);

  const selectLogoFile = useCallback(
    async (slot: LogoSlot, file: File) => {
      const isSvg =
        file.type.toLowerCase() === 'image/svg+xml' || /\.svg$/i.test(file.name);
      const isSupported =
        isSvg ||
        file.type.startsWith('image/') ||
        /\.(png|webp|jpe?g)$/i.test(file.name);

      if (!isSupported) {
        setSlotNote(slot, 'Please choose a PNG, SVG, WEBP, or JPG logo.');
        return;
      }

      setSlotNote(slot, null);

      try {
        // Encode directly to persistent data URL (downscaled gently if huge)
        const dataUrl = await compressLogoFileToDataUrl(file);
        const imgEl = await loadImage(dataUrl);

        await saveStoredLogo(slot, {
          dataUrl,
          originalDataUrl: dataUrl,
          fileName: file.name,
          isSvg,
          bgRemoved: false,
          removalMethod: 'none',
        });

        setAssets((prev) => ({
          ...prev,
          [slot]: {
            slot,
            fileName: file.name,
            isSvg,
            originalUrl: dataUrl,
            activeUrl: dataUrl,
            bgRemoved: false,
            removalMethod: 'none',
            saved: true,
          },
        }));
        setElements((prev) => ({ ...prev, [slot]: imgEl }));
        onSlotFileNameChange(slot, file.name);
      } catch {
        setSlotNote(slot, 'Could not open this logo file.');
      }
    },
    [onSlotFileNameChange, setSlotNote]
  );

  const clearLogo = useCallback(
    (slot: LogoSlot) => {
      setAssets((prev) => ({ ...prev, [slot]: null }));
      setElements((prev) => ({ ...prev, [slot]: null }));
      setSlotNote(slot, null);
      if (removingSlot === slot) {
        setRemovingSlot(null);
        setBgProgress(null);
      }
      onSlotFileNameChange(slot, null);
      void removeStoredLogo(slot);
    },
    [onSlotFileNameChange, removingSlot, setSlotNote]
  );

  const removeLogoBackground = useCallback(
    async (slot: LogoSlot) => {
      const current = assetsRef.current[slot];
      if (!current || current.isSvg || removingSlot !== null) return;

      setRemovingSlot(slot);
      setSlotNote(slot, null);
      setBgProgress({ percent: 5, label: 'Preparing logo…' });

      try {
        const result = await removeImageBackgroundClientSide(
          current.originalUrl,
          (progress) => setBgProgress(progress)
        );
        const nextDataUrl = await blobToDataUrl(result.blob);
        const imgEl = await loadImage(nextDataUrl);

        if (assetsRef.current[slot]?.originalUrl !== current.originalUrl) {
          return;
        }

        await saveStoredLogo(slot, {
          dataUrl: nextDataUrl,
          originalDataUrl: current.originalUrl,
          fileName: current.fileName,
          isSvg: false,
          bgRemoved: true,
          removalMethod: result.method,
        });

        setAssets((prev) => ({
          ...prev,
          [slot]: {
            ...current,
            activeUrl: nextDataUrl,
            bgRemoved: true,
            removalMethod: result.method,
            saved: true,
          },
        }));
        setElements((prev) => ({ ...prev, [slot]: imgEl }));
        setSlotNote(
          slot,
          result.method === 'canvas-fallback'
            ? 'BG cleared (local fallback).'
            : 'Background removed.'
        );
      } catch {
        try {
          if (assetsRef.current[slot]?.originalUrl === current.originalUrl) {
            const originalEl = await loadImage(current.originalUrl);
            setAssets((prev) => ({
              ...prev,
              [slot]: {
                ...current,
                activeUrl: current.originalUrl,
                bgRemoved: false,
                removalMethod: 'none',
                saved: true,
              },
            }));
            setElements((prev) => ({ ...prev, [slot]: originalEl }));
          }
        } catch {
          // Keep active logo element if decode fails
        }
        setSlotNote(slot, 'BG removal failed. Original logo kept.');
      } finally {
        setRemovingSlot(null);
        setBgProgress(null);
      }
    },
    [removingSlot, setSlotNote]
  );

  const restoreOriginalLogo = useCallback(
    async (slot: LogoSlot) => {
      const current = assetsRef.current[slot];
      if (!current || !current.bgRemoved) return;

      try {
        const imgEl = await loadImage(current.originalUrl);
        await saveStoredLogo(slot, {
          dataUrl: current.originalUrl,
          originalDataUrl: current.originalUrl,
          fileName: current.fileName,
          isSvg: current.isSvg,
          bgRemoved: false,
          removalMethod: 'none',
        });
        setAssets((prev) => ({
          ...prev,
          [slot]: {
            ...current,
            activeUrl: current.originalUrl,
            bgRemoved: false,
            removalMethod: 'none',
            saved: true,
          },
        }));
        setElements((prev) => ({ ...prev, [slot]: imgEl }));
        setSlotNote(slot, 'Original logo restored.');
      } catch {
        setSlotNote(slot, 'Could not restore original logo.');
      }
    },
    [setSlotNote]
  );

  return {
    logoAssets: assets,
    logoElements: elements,
    removingLogoSlot: removingSlot,
    logoBgProgress: bgProgress,
    logoNotes: notes,
    selectLogoFile,
    clearLogo,
    removeLogoBackground,
    restoreOriginalLogo,
  };
}
