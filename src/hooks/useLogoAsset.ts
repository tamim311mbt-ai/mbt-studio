import { useCallback, useEffect, useRef, useState } from 'react';
import {
  removeImageBackgroundClientSide,
  type BgRemovalProgress,
} from '../utils/backgroundRemoval';

export interface ActiveLogoAsset {
  fileName: string;
  isSvg: boolean;
  originalUrl: string;
  activeUrl: string;
  bgRemoved: boolean;
  removalMethod: 'none' | 'imgly' | 'canvas-fallback';
}

interface UseLogoAssetOptions {
  resetToken: number;
  onFileNameChange: (fileName: string | null) => void;
}

export function useLogoAsset({ resetToken, onFileNameChange }: UseLogoAssetOptions) {
  const [logoAsset, setLogoAsset] = useState<ActiveLogoAsset | null>(null);
  const [logoElement, setLogoElement] = useState<HTMLImageElement | null>(null);
  const [isRemovingLogoBg, setIsRemovingLogoBg] = useState(false);
  const [logoBgProgress, setLogoBgProgress] = useState<BgRemovalProgress | null>(null);
  const [logoNote, setLogoNote] = useState<string | null>(null);

  const assetRef = useRef<ActiveLogoAsset | null>(null);

  useEffect(() => {
    assetRef.current = logoAsset;
  }, [logoAsset]);

  const revokeUrls = useCallback((target: ActiveLogoAsset | null) => {
    if (!target) return;
    URL.revokeObjectURL(target.originalUrl);
    if (target.activeUrl !== target.originalUrl) {
      URL.revokeObjectURL(target.activeUrl);
    }
  }, []);

  const loadImage = useCallback((url: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load logo image.'));
      img.src = url;
    });
  }, []);

  const clearLogo = useCallback(() => {
    if (assetRef.current) revokeUrls(assetRef.current);
    setLogoAsset(null);
    setLogoElement(null);
    setIsRemovingLogoBg(false);
    setLogoBgProgress(null);
    setLogoNote(null);
    onFileNameChange(null);
  }, [onFileNameChange, revokeUrls]);

  // Automatically wipe uploaded logo on 15-minute auto-cleanup
  useEffect(() => {
    if (resetToken === 0) return;
    if (assetRef.current) revokeUrls(assetRef.current);
    setLogoAsset(null);
    setLogoElement(null);
    setIsRemovingLogoBg(false);
    setLogoBgProgress(null);
    setLogoNote(null);
  }, [resetToken, revokeUrls]);

  useEffect(() => {
    return () => {
      if (assetRef.current) revokeUrls(assetRef.current);
    };
  }, [revokeUrls]);

  const selectLogoFile = useCallback(
    async (file: File) => {
      const isSvg =
        file.type.toLowerCase() === 'image/svg+xml' || /\.svg$/i.test(file.name);
      const isSupported =
        isSvg ||
        file.type.startsWith('image/') ||
        /\.(png|webp|jpe?g)$/i.test(file.name);

      if (!isSupported) {
        setLogoNote('Please choose a PNG, SVG, WEBP, or JPG logo.');
        return;
      }

      if (assetRef.current) revokeUrls(assetRef.current);
      const originalUrl = URL.createObjectURL(file);
      setLogoNote(null);

      try {
        const imgEl = await loadImage(originalUrl);
        setLogoAsset({
          fileName: file.name,
          isSvg,
          originalUrl,
          activeUrl: originalUrl,
          bgRemoved: false,
          removalMethod: 'none',
        });
        setLogoElement(imgEl);
        onFileNameChange(file.name);
      } catch {
        URL.revokeObjectURL(originalUrl);
        setLogoNote('Could not open this logo file.');
      }
    },
    [loadImage, onFileNameChange, revokeUrls]
  );

  const removeLogoBackground = useCallback(async () => {
    const current = assetRef.current;
    if (!current || current.isSvg || isRemovingLogoBg) return;

    setIsRemovingLogoBg(true);
    setLogoNote(null);
    setLogoBgProgress({ percent: 5, label: 'Preparing logo…' });

    try {
      const result = await removeImageBackgroundClientSide(
        current.originalUrl,
        (progress) => setLogoBgProgress(progress)
      );
      const nextUrl = URL.createObjectURL(result.blob);
      const imgEl = await loadImage(nextUrl);

      if (assetRef.current?.originalUrl !== current.originalUrl) {
        URL.revokeObjectURL(nextUrl);
        return;
      }

      if (assetRef.current.activeUrl !== assetRef.current.originalUrl) {
        URL.revokeObjectURL(assetRef.current.activeUrl);
      }

      setLogoAsset({
        ...current,
        activeUrl: nextUrl,
        bgRemoved: true,
        removalMethod: result.method,
      });
      setLogoElement(imgEl);
      setLogoNote(
        result.method === 'canvas-fallback'
          ? 'Logo background cleared using local fallback.'
          : 'Logo background removed.'
      );
    } catch {
      try {
        if (assetRef.current?.originalUrl === current.originalUrl) {
          const originalEl = await loadImage(current.originalUrl);
          if (assetRef.current.activeUrl !== current.originalUrl) {
            URL.revokeObjectURL(assetRef.current.activeUrl);
          }
          setLogoAsset({
            ...current,
            activeUrl: current.originalUrl,
            bgRemoved: false,
            removalMethod: 'none',
          });
          setLogoElement(originalEl);
        }
      } catch {
        // Keep existing in-memory element if re-decode fails
      }
      setLogoNote('Background removal failed. Original logo kept.');
    } finally {
      setIsRemovingLogoBg(false);
      setLogoBgProgress(null);
    }
  }, [isRemovingLogoBg, loadImage]);

  const restoreOriginalLogo = useCallback(async () => {
    const current = assetRef.current;
    if (!current || !current.bgRemoved) return;

    try {
      const imgEl = await loadImage(current.originalUrl);
      if (current.activeUrl !== current.originalUrl) {
        URL.revokeObjectURL(current.activeUrl);
      }
      setLogoAsset({
        ...current,
        activeUrl: current.originalUrl,
        bgRemoved: false,
        removalMethod: 'none',
      });
      setLogoElement(imgEl);
      setLogoNote('Original logo restored.');
    } catch {
      setLogoNote('Could not restore original logo.');
    }
  }, [loadImage]);

  return {
    logoAsset,
    logoElement,
    isRemovingLogoBg,
    logoBgProgress,
    logoNote,
    selectLogoFile,
    clearLogo,
    removeLogoBackground,
    restoreOriginalLogo,
  };
}
