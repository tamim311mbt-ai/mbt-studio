import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveMediaAsset, MediaTransformPrefs } from '../types';
import {
  removeImageBackgroundClientSide,
  type BgRemovalProgress,
} from '../utils/backgroundRemoval';
import { isSupportedMediaFile, type DrawableMediaElement } from '../utils/mediaLayer';

interface UseMediaAssetOptions {
  autoRemoveBg: boolean;
  resetToken: number;
  onUpdatePrefs: (patch: Partial<MediaTransformPrefs>) => void;
  onMediaReady?: () => void;
}

export function useMediaAsset({
  autoRemoveBg,
  resetToken,
  onUpdatePrefs,
  onMediaReady,
}: UseMediaAssetOptions) {
  const [asset, setAsset] = useState<ActiveMediaAsset | null>(null);
  const [mediaElement, setMediaElement] = useState<DrawableMediaElement | null>(null);
  const [isRemovingBg, setIsRemovingBg] = useState(false);
  const [bgProgress, setBgProgress] = useState<BgRemovalProgress | null>(null);
  const [bgStatusNote, setBgStatusNote] = useState<string | null>(null);

  const assetRef = useRef<ActiveMediaAsset | null>(null);
  const onMediaReadyRef = useRef(onMediaReady);

  useEffect(() => {
    assetRef.current = asset;
  }, [asset]);

  useEffect(() => {
    onMediaReadyRef.current = onMediaReady;
  }, [onMediaReady]);

  const revokeUrls = useCallback((target: ActiveMediaAsset | null) => {
    if (!target) return;
    URL.revokeObjectURL(target.originalUrl);
    if (target.activeUrl !== target.originalUrl) {
      URL.revokeObjectURL(target.activeUrl);
    }
  }, []);

  const loadImageElement = useCallback((url: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load image element.'));
      img.src = url;
    });
  }, []);

  const loadVideoElement = useCallback((url: string): Promise<HTMLVideoElement> => {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      const handleReady = () => {
        video.removeEventListener('loadeddata', handleReady);
        video.removeEventListener('error', handleError);
        void video.play().catch(() => {
          // Autoplay might be paused until user gesture; first frame is still drawable.
        });
        resolve(video);
      };
      const handleError = () => {
        video.removeEventListener('loadeddata', handleReady);
        video.removeEventListener('error', handleError);
        reject(new Error('Could not load video element.'));
      };
      video.addEventListener('loadeddata', handleReady);
      video.addEventListener('error', handleError);
      video.src = url;
    });
  }, []);

  const clearMedia = useCallback(() => {
    const prev = assetRef.current;
    if (prev) revokeUrls(prev);
    if (mediaElement instanceof HTMLVideoElement) {
      mediaElement.pause();
      mediaElement.src = '';
    }
    setAsset(null);
    setMediaElement(null);
    setIsRemovingBg(false);
    setBgProgress(null);
    setBgStatusNote(null);
    onUpdatePrefs({
      mediaName: null,
      mediaKind: null,
      mediaScale: 1.0,
      mediaOffsetX: 0,
      mediaOffsetY: 0,
      mediaOpacity: 1.0,
    });
  }, [mediaElement, onUpdatePrefs, revokeUrls]);

  // Clear media automatically on 15-minute inactivity reset
  useEffect(() => {
    if (resetToken === 0) return;
    const prev = assetRef.current;
    if (prev) revokeUrls(prev);
    setAsset(null);
    setMediaElement(null);
    setIsRemovingBg(false);
    setBgProgress(null);
    setBgStatusNote(null);
  }, [resetToken, revokeUrls]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (assetRef.current) {
        revokeUrls(assetRef.current);
      }
    };
  }, [revokeUrls]);

  const runBackgroundRemovalFor = useCallback(
    async (targetAsset: ActiveMediaAsset) => {
      if (targetAsset.kind !== 'image') return;
      setIsRemovingBg(true);
      setBgStatusNote(null);
      setBgProgress({ percent: 5, label: 'Preparing image…' });

      try {
        const result = await removeImageBackgroundClientSide(
          targetAsset.originalUrl,
          (progress) => setBgProgress(progress)
        );

        const nextUrl = URL.createObjectURL(result.blob);
        const imgEl = await loadImageElement(nextUrl);

        // Guard against stale async completion if user replaced or removed media
        if (assetRef.current?.originalUrl !== targetAsset.originalUrl) {
          URL.revokeObjectURL(nextUrl);
          return;
        }

        if (
          assetRef.current.activeUrl !== assetRef.current.originalUrl
        ) {
          URL.revokeObjectURL(assetRef.current.activeUrl);
        }

        const updated: ActiveMediaAsset = {
          ...targetAsset,
          activeUrl: nextUrl,
          bgRemoved: true,
          removalMethod: result.method,
          width: imgEl.naturalWidth,
          height: imgEl.naturalHeight,
        };

        setAsset(updated);
        setMediaElement(imgEl);
        setBgStatusNote(
          result.method === 'canvas-fallback'
            ? 'Removed using local edge fallback (WASM model unavailable).'
            : 'Background removed cleanly in your browser.'
        );
        onMediaReadyRef.current?.();
      } catch {
        // Guarantee the original image remains active if background removal fails at runtime
        try {
          if (assetRef.current?.originalUrl === targetAsset.originalUrl) {
            const originalEl = await loadImageElement(targetAsset.originalUrl);
            if (assetRef.current.activeUrl !== targetAsset.originalUrl) {
              URL.revokeObjectURL(assetRef.current.activeUrl);
            }
            setAsset({
              ...targetAsset,
              activeUrl: targetAsset.originalUrl,
              bgRemoved: false,
              removalMethod: 'none',
              width: originalEl.naturalWidth,
              height: originalEl.naturalHeight,
            });
            setMediaElement(originalEl);
            onMediaReadyRef.current?.();
          }
        } catch {
          // Keep existing in-memory element if re-decode fails
        }
        setBgStatusNote('Background removal failed. Original image kept.');
      } finally {
        setIsRemovingBg(false);
        setBgProgress(null);
      }
    },
    [loadImageElement]
  );

  const selectFile = useCallback(
    async (file: File) => {
      const kind = isSupportedMediaFile(file);
      if (!kind) return;

      const prev = assetRef.current;
      if (prev) revokeUrls(prev);

      const originalUrl = URL.createObjectURL(file);
      setBgStatusNote(null);

      try {
        if (kind === 'image') {
          const imgEl = await loadImageElement(originalUrl);
          const nextAsset: ActiveMediaAsset = {
            kind: 'image',
            fileName: file.name,
            originalUrl,
            activeUrl: originalUrl,
            bgRemoved: false,
            removalMethod: 'none',
            width: imgEl.naturalWidth,
            height: imgEl.naturalHeight,
          };
          setAsset(nextAsset);
          setMediaElement(imgEl);
          onUpdatePrefs({
            mediaName: file.name,
            mediaKind: 'image',
            mediaScale: 1.0,
            mediaOffsetX: 0,
            mediaOffsetY: 0,
          });
          onMediaReadyRef.current?.();

          if (autoRemoveBg) {
            void runBackgroundRemovalFor(nextAsset);
          }
        } else {
          const videoEl = await loadVideoElement(originalUrl);
          const nextAsset: ActiveMediaAsset = {
            kind: 'video',
            fileName: file.name,
            originalUrl,
            activeUrl: originalUrl,
            bgRemoved: false,
            removalMethod: 'none',
            width: videoEl.videoWidth,
            height: videoEl.videoHeight,
          };
          setAsset(nextAsset);
          setMediaElement(videoEl);
          onUpdatePrefs({
            mediaName: file.name,
            mediaKind: 'video',
            mediaScale: 1.0,
            mediaOffsetX: 0,
            mediaOffsetY: 0,
          });
          onMediaReadyRef.current?.();
        }
      } catch {
        URL.revokeObjectURL(originalUrl);
        setBgStatusNote('Could not open this media file.');
      }
    },
    [autoRemoveBg, loadImageElement, loadVideoElement, onUpdatePrefs, revokeUrls, runBackgroundRemovalFor]
  );

  const removeBackground = useCallback(() => {
    const current = assetRef.current;
    if (!current || current.kind !== 'image' || isRemovingBg) return;
    void runBackgroundRemovalFor(current);
  }, [isRemovingBg, runBackgroundRemovalFor]);

  const restoreOriginal = useCallback(async () => {
    const current = assetRef.current;
    if (!current || !current.bgRemoved) return;

    try {
      const imgEl = await loadImageElement(current.originalUrl);
      if (current.activeUrl !== current.originalUrl) {
        URL.revokeObjectURL(current.activeUrl);
      }
      setAsset({
        ...current,
        activeUrl: current.originalUrl,
        bgRemoved: false,
        removalMethod: 'none',
        width: imgEl.naturalWidth,
        height: imgEl.naturalHeight,
      });
      setMediaElement(imgEl);
      setBgStatusNote('Original image restored.');
      onMediaReadyRef.current?.();
    } catch {
      setBgStatusNote('Could not restore original image.');
    }
  }, [loadImageElement]);

  return {
    asset,
    mediaElement,
    isRemovingBg,
    bgProgress,
    bgStatusNote,
    selectFile,
    clearMedia,
    removeBackground,
    restoreOriginal,
  };
}
