import type { MediaTransformPrefs, SurfaceChoice } from '../types';

export interface SurfacePalette {
  bg: string;
  bgSoft: string;
  text: string;
  muted: string;
  micStroke: string;
  barActive: string;
  barIdle: string;
  progressTrack: string;
  progressFill: string;
  scrimRgb: string;
}

export function getSurfacePalette(surface: SurfaceChoice): SurfacePalette {
  switch (surface) {
    case 'dark':
      return {
        bg: '#1F2937',
        bgSoft: '#111827',
        text: '#FEFCE8',
        muted: 'rgba(254, 252, 232, 0.42)',
        micStroke: '#FDE047',
        barActive: '#FDE047',
        barIdle: 'rgba(253, 224, 71, 0.25)',
        progressTrack: 'rgba(254, 252, 232, 0.16)',
        progressFill: '#FDE047',
        scrimRgb: '17, 24, 39',
      };
    case 'white':
      return {
        bg: '#FFFFFF',
        bgSoft: '#FEFCE8',
        text: '#1F2937',
        muted: 'rgba(31, 41, 55, 0.28)',
        micStroke: '#854D0E',
        barActive: '#1F2937',
        barIdle: 'rgba(31, 41, 55, 0.18)',
        progressTrack: 'rgba(31, 41, 55, 0.1)',
        progressFill: '#1F2937',
        scrimRgb: '255, 255, 255',
      };
    case 'cream':
      return {
        bg: '#FFFBEB',
        bgSoft: '#FEF3C7',
        text: '#1F2937',
        muted: 'rgba(31, 41, 55, 0.3)',
        micStroke: '#854D0E',
        barActive: '#854D0E',
        barIdle: 'rgba(133, 77, 14, 0.22)',
        progressTrack: 'rgba(133, 77, 14, 0.14)',
        progressFill: '#854D0E',
        scrimRgb: '255, 251, 235',
      };
    case 'soft':
    default:
      return {
        bg: '#FEF9C3',
        bgSoft: '#FEF08A',
        text: '#1F2937',
        muted: 'rgba(31, 41, 55, 0.3)',
        micStroke: '#1F2937',
        barActive: '#1F2937',
        barIdle: 'rgba(31, 41, 55, 0.2)',
        progressTrack: 'rgba(31, 41, 55, 0.12)',
        progressFill: '#1F2937',
        scrimRgb: '254, 249, 195',
      };
  }
}

export type DrawableMediaElement = HTMLImageElement | HTMLVideoElement;

export function getMediaNaturalSize(el: DrawableMediaElement): { width: number; height: number } {
  if (el instanceof HTMLVideoElement) {
    return {
      width: el.videoWidth || 0,
      height: el.videoHeight || 0,
    };
  }
  return {
    width: el.naturalWidth || 0,
    height: el.naturalHeight || 0,
  };
}

/**
 * Draw an imported image or video element onto a canvas using cover/contain sizing,
 * interactive scale/pan offsets, opacity, and optional readability scrim.
 */
export function drawMediaLayerToCanvas(
  ctx: CanvasRenderingContext2D,
  mediaEl: DrawableMediaElement | null,
  canvasWidth: number,
  canvasHeight: number,
  prefs: MediaTransformPrefs,
  surface: SurfaceChoice,
  renderScrim: boolean
): void {
  if (!mediaEl) return;

  const { width: srcW, height: srcH } = getMediaNaturalSize(mediaEl);
  if (srcW <= 0 || srcH <= 0) return;

  if (mediaEl instanceof HTMLVideoElement && mediaEl.readyState < 2) {
    return;
  }

  const canvasAspect = canvasWidth / canvasHeight;
  const mediaAspect = srcW / srcH;

  let baseW = canvasWidth;
  let baseH = canvasHeight;

  if (prefs.mediaPlacement === 'background') {
    // Cover-fit behind text
    if (mediaAspect > canvasAspect) {
      baseH = canvasHeight;
      baseW = canvasHeight * mediaAspect;
    } else {
      baseW = canvasWidth;
      baseH = canvasWidth / mediaAspect;
    }
  } else {
    // Contain-fit at ~62% of frame for cutout/overlay images or videos
    const boxW = canvasWidth * 0.62;
    const boxH = canvasHeight * 0.62;
    if (mediaAspect > boxW / boxH) {
      baseW = boxW;
      baseH = boxW / mediaAspect;
    } else {
      baseH = boxH;
      baseW = boxH * mediaAspect;
    }
  }

  const drawW = baseW * prefs.mediaScale;
  const drawH = baseH * prefs.mediaScale;

  const offsetPxX = (prefs.mediaOffsetX / 100) * (canvasWidth * 0.5);
  const offsetPxY = (prefs.mediaOffsetY / 100) * (canvasHeight * 0.5);

  const drawX = (canvasWidth - drawW) / 2 + offsetPxX;
  const drawY = (canvasHeight - drawH) / 2 + offsetPxY;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.05, prefs.mediaOpacity));
  ctx.drawImage(mediaEl, drawX, drawY, drawW, drawH);
  ctx.restore();

  if (renderScrim && prefs.mediaPlacement === 'background' && prefs.mediaScrim > 0.01) {
    const palette = getSurfacePalette(surface);
    ctx.save();
    ctx.fillStyle = `rgba(${palette.scrimRgb}, ${Math.min(0.8, prefs.mediaScrim)})`;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.restore();
  }
}

export function isSupportedMediaFile(file: File): 'image' | 'video' | null {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();

  if (
    type.startsWith('image/') ||
    /\.(jpe?g|png|webp)$/i.test(name)
  ) {
    return 'image';
  }
  if (
    type.startsWith('video/') ||
    /\.(mp4|webm|mov|m4v)$/i.test(name)
  ) {
    return 'video';
  }
  return null;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}
