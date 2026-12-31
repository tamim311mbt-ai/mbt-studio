import type {
  BackgroundPrefs,
  ContrastMode,
  MediaTransformPrefs,
  SurfaceChoice,
  TextShadowMode,
} from '../types';
import { getMediaNaturalSize, type DrawableMediaElement } from './mediaLayer';

export type BackgroundCategory = 'patterns' | 'light-gradients' | 'dark-gradients';

export type PatternKind =
  | 'none'
  | 'graph-grid'
  | 'dot-matrix'
  | 'diagonal-lines'
  | 'paper-grain'
  | 'yellow-grid'
  | 'dark-grid';

export interface BackgroundPreset {
  id: string;
  label: string;
  category: BackgroundCategory;
  gradientType: 'linear' | 'radial';
  angleDeg?: number;
  stops: Array<{ offset: number; color: string }>;
  pattern: PatternKind;
  patternColor?: string;
  accentHex: string;
  previewCss: string;
  isDarkDefault: boolean;
  /** Suggested paired highlight color when using Shuffle Look */
  suggestedHighlight: string;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  // --- PATTERNS (Light & Facebook-Style Card Patterns) ---
  {
    id: 'pattern-graph-grid',
    label: 'Graph Grid',
    category: 'patterns',
    gradientType: 'linear',
    angleDeg: 180,
    stops: [
      { offset: 0, color: '#FFFFFF' },
      { offset: 1, color: '#F6F8FB' },
    ],
    pattern: 'graph-grid',
    patternColor: 'rgba(15, 23, 42, 0.068)',
    accentHex: '#1F2937',
    previewCss:
      'linear-gradient(rgba(15,23,42,0.09) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,0.09) 1px, transparent 1px), linear-gradient(180deg, #FFFFFF 0%, #F6F8FB 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#111827',
  },
  {
    id: 'pattern-dot-matrix',
    label: 'Dot Matrix',
    category: 'patterns',
    gradientType: 'radial',
    stops: [
      { offset: 0, color: '#FFFFFF' },
      { offset: 1, color: '#F3F2EC' },
    ],
    pattern: 'dot-matrix',
    patternColor: 'rgba(31, 41, 55, 0.14)',
    accentHex: '#B45309',
    previewCss:
      'radial-gradient(rgba(31,41,55,0.22) 1px, transparent 1.2px), radial-gradient(circle at 50% 45%, #FFFFFF 0%, #F3F2EC 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#B45309',
  },
  {
    id: 'pattern-diagonal-lines',
    label: 'Diagonal Lines',
    category: 'patterns',
    gradientType: 'linear',
    angleDeg: 135,
    stops: [
      { offset: 0, color: '#FFFDF7' },
      { offset: 1, color: '#F3EFE4' },
    ],
    pattern: 'diagonal-lines',
    patternColor: 'rgba(120, 53, 15, 0.06)',
    accentHex: '#7C2D12',
    previewCss:
      'repeating-linear-gradient(135deg, rgba(120,53,15,0.09) 0px, rgba(120,53,15,0.09) 1px, transparent 1px, transparent 8px), linear-gradient(135deg, #FFFDF7 0%, #F3EFE4 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#7C2D12',
  },
  {
    id: 'pattern-paper-grain',
    label: 'Paper Grain',
    category: 'patterns',
    gradientType: 'radial',
    stops: [
      { offset: 0, color: '#FFFDF5' },
      { offset: 1, color: '#F3EBD8' },
    ],
    pattern: 'paper-grain',
    patternColor: 'rgba(92, 64, 30, 0.065)',
    accentHex: '#854D0E',
    previewCss:
      'radial-gradient(circle at 30% 25%, #FFFDF5 0%, #F6EEDB 55%, #EDE2C6 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#B91C1C',
  },
  {
    id: 'pattern-yellow-grid',
    label: 'Studio Grid',
    category: 'patterns',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#FEFCE8' },
      { offset: 1, color: '#FEF3C7' },
    ],
    pattern: 'yellow-grid',
    patternColor: 'rgba(133, 77, 14, 0.09)',
    accentHex: '#854D0E',
    previewCss:
      'linear-gradient(rgba(133,77,14,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(133,77,14,0.12) 1px, transparent 1px), linear-gradient(145deg, #FEFCE8 0%, #FEF3C7 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#1F2937',
  },
  {
    id: 'pattern-dark-grid',
    label: 'Dark Blueprint',
    category: 'patterns',
    gradientType: 'radial',
    stops: [
      { offset: 0, color: '#1E293B' },
      { offset: 1, color: '#0B1120' },
    ],
    pattern: 'dark-grid',
    patternColor: 'rgba(226, 232, 240, 0.075)',
    accentHex: '#FDE047',
    previewCss:
      'linear-gradient(rgba(226,232,240,0.11) 1px, transparent 1px), linear-gradient(90deg, rgba(226,232,240,0.11) 1px, transparent 1px), radial-gradient(circle at 50% 40%, #1E293B 0%, #0B1120 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },

  // --- LIGHT GRADIENTS ---
  {
    id: 'grad-light-yellow',
    label: 'Yellow to White',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 155,
    stops: [
      { offset: 0, color: '#FEF9C3' },
      { offset: 0.55, color: '#FFFBEB' },
      { offset: 1, color: '#FFFFFF' },
    ],
    pattern: 'none',
    accentHex: '#B45309',
    previewCss: 'linear-gradient(155deg, #FEF9C3 0%, #FFFBEB 55%, #FFFFFF 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#B45309',
  },
  {
    id: 'grad-warm-cream-peach',
    label: 'Cream to Peach',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 135,
    stops: [
      { offset: 0, color: '#FFFBEB' },
      { offset: 0.52, color: '#FFEDD5' },
      { offset: 1, color: '#FED7AA' },
    ],
    pattern: 'none',
    accentHex: '#9A3412',
    previewCss: 'linear-gradient(135deg, #FFFBEB 0%, #FFEDD5 52%, #FED7AA 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#9A3412',
  },
  {
    id: 'grad-soft-mint',
    label: 'Mint Mist',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#F0FDFA' },
      { offset: 0.5, color: '#CCFBF1' },
      { offset: 1, color: '#ECFDF5' },
    ],
    pattern: 'none',
    accentHex: '#115E59',
    previewCss: 'linear-gradient(145deg, #F0FDFA 0%, #CCFBF1 50%, #ECFDF5 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#0F766E',
  },
  {
    id: 'grad-sky-linen',
    label: 'Sky Linen',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 160,
    stops: [
      { offset: 0, color: '#E0F2FE' },
      { offset: 0.55, color: '#F0F9FF' },
      { offset: 1, color: '#FFFFFF' },
    ],
    pattern: 'none',
    accentHex: '#0369A1',
    previewCss: 'linear-gradient(160deg, #E0F2FE 0%, #F0F9FF 55%, #FFFFFF 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#1E3A8A',
  },
  {
    id: 'grad-lavender-cloud',
    label: 'Cloud Lavender',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 135,
    stops: [
      { offset: 0, color: '#EEF2FF' },
      { offset: 0.55, color: '#F5F3FF' },
      { offset: 1, color: '#FFFBEB' },
    ],
    pattern: 'none',
    accentHex: '#4338CA',
    previewCss: 'linear-gradient(135deg, #EEF2FF 0%, #F5F3FF 55%, #FFFBEB 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#4338CA',
  },
  {
    id: 'grad-rose-ivory',
    label: 'Ivory Blush',
    category: 'light-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#FFF1F2' },
      { offset: 0.52, color: '#FEFCE8' },
      { offset: 1, color: '#FFFFFF' },
    ],
    pattern: 'none',
    accentHex: '#BE185D',
    previewCss: 'linear-gradient(145deg, #FFF1F2 0%, #FEFCE8 52%, #FFFFFF 100%)',
    isDarkDefault: false,
    suggestedHighlight: '#BE185D',
  },

  // --- DARK GRADIENTS ---
  {
    id: 'grad-deep-teal-mint',
    label: 'Deep Teal → Mint',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#042F2E' },
      { offset: 0.55, color: '#115E59' },
      { offset: 1, color: '#99F6E4' },
    ],
    pattern: 'none',
    accentHex: '#FFFFFF',
    previewCss: 'linear-gradient(145deg, #042F2E 0%, #115E59 55%, #99F6E4 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
  {
    id: 'grad-slate-warm-gray',
    label: 'Slate → Warm Gray',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 150,
    stops: [
      { offset: 0, color: '#0F172A' },
      { offset: 0.55, color: '#334155' },
      { offset: 1, color: '#A8A29E' },
    ],
    pattern: 'none',
    accentHex: '#FFFFFF',
    previewCss: 'linear-gradient(150deg, #0F172A 0%, #334155 55%, #A8A29E 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
  {
    id: 'grad-midnight-sky',
    label: 'Midnight → Sky',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#0B1120' },
      { offset: 0.55, color: '#1E3A8A' },
      { offset: 1, color: '#7DD3FC' },
    ],
    pattern: 'none',
    accentHex: '#FFFFFF',
    previewCss: 'linear-gradient(145deg, #0B1120 0%, #1E3A8A 55%, #7DD3FC 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
  {
    id: 'grad-deep-emerald-cream',
    label: 'Emerald → Cream',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#022C22' },
      { offset: 0.52, color: '#065F46' },
      { offset: 1, color: '#FEF3C7' },
    ],
    pattern: 'none',
    accentHex: '#FFFFFF',
    previewCss: 'linear-gradient(145deg, #022C22 0%, #065F46 52%, #FEF3C7 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
  {
    id: 'grad-obsidian-amber',
    label: 'Obsidian Amber',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 140,
    stops: [
      { offset: 0, color: '#0F172A' },
      { offset: 0.52, color: '#292524' },
      { offset: 1, color: '#92400E' },
    ],
    pattern: 'none',
    accentHex: '#FDE047',
    previewCss: 'linear-gradient(140deg, #0F172A 0%, #292524 52%, #92400E 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
  {
    id: 'grad-plum-dusk',
    label: 'Deep Plum Dusk',
    category: 'dark-gradients',
    gradientType: 'linear',
    angleDeg: 145,
    stops: [
      { offset: 0, color: '#1E1B4B' },
      { offset: 0.55, color: '#581C87' },
      { offset: 1, color: '#E9D5FF' },
    ],
    pattern: 'none',
    accentHex: '#FFFFFF',
    previewCss: 'linear-gradient(145deg, #1E1B4B 0%, #581C87 55%, #E9D5FF 100%)',
    isDarkDefault: true,
    suggestedHighlight: '#FFFFFF',
  },
];

export const DEFAULT_BG_PRESET_ID = 'grad-light-yellow';

export function getBackgroundPreset(id: string | undefined | null): BackgroundPreset {
  if (id) {
    const found = BACKGROUND_PRESETS.find((preset) => preset.id === id);
    if (found) return found;
  }
  return BACKGROUND_PRESETS.find((p) => p.id === DEFAULT_BG_PRESET_ID) ?? BACKGROUND_PRESETS[0];
}

export function surfaceToDefaultPresetId(surface: SurfaceChoice): string {
  switch (surface) {
    case 'dark':
      return 'pattern-dark-grid';
    case 'white':
      return 'pattern-graph-grid';
    case 'cream':
      return 'pattern-paper-grain';
    case 'soft':
    default:
      return 'grad-light-yellow';
  }
}

export function presetIdToLegacySurface(presetId: string): SurfaceChoice {
  const preset = getBackgroundPreset(presetId);
  if (preset.isDarkDefault) return 'dark';
  if (preset.id === 'pattern-graph-grid') return 'white';
  if (preset.id === 'pattern-paper-grain' || preset.id === 'pattern-diagonal-lines') {
    return 'cream';
  }
  return 'soft';
}

export function getNextShuffleLook(
  currentPresetId: string
): { presetId: string; highlightColor: string; surface: SurfaceChoice } {
  const idx = BACKGROUND_PRESETS.findIndex((p) => p.id === currentPresetId);
  const nextIdx = (idx + 1) % BACKGROUND_PRESETS.length;
  const nextPreset = BACKGROUND_PRESETS[nextIdx];
  return {
    presetId: nextPreset.id,
    highlightColor: nextPreset.suggestedHighlight,
    surface: nextPreset.isDarkDefault ? 'dark' : 'soft',
  };
}

// --- Color & Luminance Math (WCAG 2.1) ---

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return [31, 41, 55];
  }
  const n = parseInt(normalized, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function channelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminanceRgb(r: number, g: number, b: number): number {
  return (
    0.2126 * channelToLinear(r) +
    0.7152 * channelToLinear(g) +
    0.0722 * channelToLinear(b)
  );
}

export function relativeLuminanceHex(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return relativeLuminanceRgb(r, g, b);
}

export function contrastRatio(l1: number, l2: number): number {
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

function buildLinearGradient(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  angleDeg: number
): CanvasGradient {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  const halfLen = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
  const x0 = cx - Math.cos(rad) * halfLen;
  const y0 = cy - Math.sin(rad) * halfLen;
  const x1 = cx + Math.cos(rad) * halfLen;
  const y1 = cy + Math.sin(rad) * halfLen;
  return ctx.createLinearGradient(x0, y0, x1, y1);
}

// Deterministic seeded grain canvas cache (zero flicker on 30fps Reel rendering)
let cachedPaperGrainCanvas: HTMLCanvasElement | null = null;

function getPaperGrainTile(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedPaperGrainCanvas) return cachedPaperGrainCanvas;

  const size = 256;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  // Deterministic LCG PRNG
  let seed = 133791;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 4200; i += 1) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const isLight = rand() > 0.55;
    const alpha = 0.018 + rand() * 0.04;
    tctx.fillStyle = isLight
      ? `rgba(255, 255, 255, ${alpha.toFixed(3)})`
      : `rgba(92, 64, 30, ${alpha.toFixed(3)})`;
    const dotSize = rand() > 0.85 ? 2 : 1;
    tctx.fillRect(x, y, dotSize, dotSize);
  }

  cachedPaperGrainCanvas = tile;
  return tile;
}

function drawPatternOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  preset: BackgroundPreset
): void {
  if (preset.pattern === 'none') return;

  const minDim = Math.min(width, height);
  ctx.save();

  if (preset.pattern === 'graph-grid' || preset.pattern === 'yellow-grid' || preset.pattern === 'dark-grid') {
    const step = Math.max(28, Math.round(minDim / 20));
    const majorStep = step * 4;
    const lineColor =
      preset.patternColor ||
      (preset.pattern === 'dark-grid'
        ? 'rgba(226, 232, 240, 0.075)'
        : 'rgba(15, 23, 42, 0.068)');

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = Math.max(1, minDim * 0.0011);
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = step; y < height; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();

    // Subtle major grid accent lines for notebook/editorial polish
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1.2, minDim * 0.0016);
    ctx.beginPath();
    for (let x = majorStep; x < width; x += majorStep) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = majorStep; y < height; y += majorStep) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
  } else if (preset.pattern === 'dot-matrix') {
    const step = Math.max(26, Math.round(minDim / 22));
    const radius = Math.max(1.2, minDim * 0.0022);
    ctx.fillStyle = preset.patternColor || 'rgba(31, 41, 55, 0.14)';
    for (let y = Math.round(step / 2); y < height; y += step) {
      for (let x = Math.round(step / 2); x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (preset.pattern === 'diagonal-lines') {
    const step = Math.max(22, Math.round(minDim / 26));
    ctx.strokeStyle = preset.patternColor || 'rgba(120, 53, 15, 0.06)';
    ctx.lineWidth = Math.max(1, minDim * 0.0014);
    ctx.beginPath();
    for (let offset = -height; offset < width + height; offset += step) {
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + height, height);
    }
    ctx.stroke();
  } else if (preset.pattern === 'paper-grain') {
    const tile = getPaperGrainTile();
    if (tile) {
      const pattern = ctx.createPattern(tile, 'repeat');
      if (pattern) {
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, width, height);
      }
    }
    // Delicate warm edge softness on paper cards
    const softEdge = ctx.createRadialGradient(
      width / 2,
      height / 2,
      minDim * 0.34,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    softEdge.addColorStop(0, 'rgba(255, 255, 255, 0)');
    softEdge.addColorStop(1, 'rgba(120, 53, 15, 0.075)');
    ctx.fillStyle = softEdge;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.restore();
}

export function drawBackgroundPresetToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  presetId: string
): void {
  const preset = getBackgroundPreset(presetId);

  let gradient: CanvasGradient;
  if (preset.gradientType === 'radial') {
    gradient = ctx.createRadialGradient(
      width * 0.5,
      height * 0.42,
      Math.min(width, height) * 0.05,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
  } else {
    gradient = buildLinearGradient(ctx, width, height, preset.angleDeg ?? 145);
  }

  for (const stop of preset.stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  drawPatternOverlay(ctx, width, height, preset);
}

/**
 * Draw uploaded custom background image/video with object-cover auto-fit,
 * interactive scale/pan, optional blur (0–16px), and dark/light dim overlay (0–80%).
 */
export function drawCustomBackgroundMedia(
  ctx: CanvasRenderingContext2D,
  mediaEl: DrawableMediaElement,
  canvasWidth: number,
  canvasHeight: number,
  prefs: MediaTransformPrefs & BackgroundPrefs
): void {
  const { width: srcW, height: srcH } = getMediaNaturalSize(mediaEl);
  if (srcW <= 0 || srcH <= 0) return;
  if (mediaEl instanceof HTMLVideoElement && mediaEl.readyState < 2) return;

  const canvasAspect = canvasWidth / canvasHeight;
  const mediaAspect = srcW / srcH;

  let baseW = canvasWidth;
  let baseH = canvasHeight;
  if (mediaAspect > canvasAspect) {
    baseH = canvasHeight;
    baseW = canvasHeight * mediaAspect;
  } else {
    baseW = canvasWidth;
    baseH = canvasWidth / mediaAspect;
  }

  const drawW = baseW * prefs.mediaScale;
  const drawH = baseH * prefs.mediaScale;
  const offsetPxX = (prefs.mediaOffsetX / 100) * (canvasWidth * 0.5);
  const offsetPxY = (prefs.mediaOffsetY / 100) * (canvasHeight * 0.5);
  const drawX = (canvasWidth - drawW) / 2 + offsetPxX;
  const drawY = (canvasHeight - drawH) / 2 + offsetPxY;

  const blurPx = Math.max(0, Math.min(16, prefs.bgBlur));
  // Scale blur slightly so 16px on 2048px export matches preview visually
  const scaledBlur = blurPx * (Math.min(canvasWidth, canvasHeight) / 1024);

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.05, prefs.mediaOpacity));
  if (scaledBlur > 0.2 && typeof ctx.filter === 'string') {
    ctx.filter = `blur(${scaledBlur.toFixed(1)}px)`;
    // Slight bleed prevents translucent edges when heavily blurred
    const pad = scaledBlur * 2.5;
    ctx.drawImage(mediaEl, drawX - pad, drawY - pad, drawW + pad * 2, drawH + pad * 2);
    ctx.filter = 'none';
  } else {
    ctx.drawImage(mediaEl, drawX, drawY, drawW, drawH);
  }
  ctx.restore();

  // Dim / Tint overlay (0%–80%)
  const dim = Math.max(0, Math.min(0.8, prefs.bgDim));
  if (dim > 0.005) {
    ctx.save();
    ctx.fillStyle =
      prefs.bgCustomTintMode === 'light'
        ? `rgba(255, 252, 240, ${dim})`
        : `rgba(15, 23, 42, ${dim})`;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.restore();
  }
}

export function drawVignetteOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isDarkBg: boolean
): void {
  const minDim = Math.min(width, height);
  const maxDim = Math.max(width, height);
  ctx.save();
  const vig = ctx.createRadialGradient(
    width / 2,
    height / 2,
    minDim * 0.32,
    width / 2,
    height / 2,
    maxDim * 0.72
  );
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(
    1,
    isDarkBg ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.14)'
  );
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function drawCardFrameOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isDarkBg: boolean
): void {
  const inset = Math.round(width * 0.036);
  const radius = Math.round(width * 0.022);
  ctx.save();
  ctx.strokeStyle = isDarkBg ? 'rgba(255, 255, 255, 0.24)' : 'rgba(17, 24, 39, 0.14)';
  ctx.lineWidth = Math.max(2, Math.round(width * 0.0022));
  ctx.beginPath();
  ctx.moveTo(inset + radius, inset);
  ctx.lineTo(width - inset - radius, inset);
  ctx.quadraticCurveTo(width - inset, inset, width - inset, inset + radius);
  ctx.lineTo(width - inset, height - inset - radius);
  ctx.quadraticCurveTo(width - inset, height - inset, width - inset - radius, height - inset);
  ctx.lineTo(inset + radius, height - inset);
  ctx.quadraticCurveTo(inset, height - inset, inset, height - inset - radius);
  ctx.lineTo(inset, inset + radius);
  ctx.quadraticCurveTo(inset, inset, inset + radius, inset);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

// --- Offscreen Luminance Sampler (Center Text Zone + Top-Right Logo Zone) ---

let sampleCanvas: HTMLCanvasElement | null = null;

function getSampleCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 48;
    sampleCanvas.height = 48;
  }
  return sampleCanvas;
}

export interface LuminanceReport {
  avgLuminance: number;
  topRightLuminance: number;
  isDarkBg: boolean;
  isDarkTopRight: boolean;
}

export function samplePresetLuminance(presetId: string): LuminanceReport {
  const preset = getBackgroundPreset(presetId);
  const stops = preset.stops;

  // Approximate center luminance by blending stops proportionally
  let avgSum = 0;
  for (const s of stops) {
    avgSum += relativeLuminanceHex(s.color);
  }
  const avgLum = stops.length > 0 ? avgSum / stops.length : 0.9;

  // For diagonal gradients, top-right usually sits nearer the start/mid stop
  const topRightHex = stops[0]?.color ?? '#FFFFFF';
  const topRightLum =
    preset.gradientType === 'radial'
      ? relativeLuminanceHex(stops[stops.length - 1]?.color ?? topRightHex)
      : relativeLuminanceHex(stops[0]?.color ?? topRightHex) * 0.72 +
        relativeLuminanceHex(stops[Math.min(1, stops.length - 1)]?.color ?? topRightHex) * 0.28;

  return {
    avgLuminance: avgLum,
    topRightLuminance: topRightLum,
    isDarkBg: avgLum < 0.44,
    isDarkTopRight: topRightLum < 0.48,
  };
}

export function sampleBackgroundLuminance(
  presetId: string,
  mediaEl: DrawableMediaElement | null,
  prefs: MediaTransformPrefs & BackgroundPrefs
): LuminanceReport {
  const canvas = getSampleCanvas();
  if (!canvas) return samplePresetLuminance(presetId);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return samplePresetLuminance(presetId);

  const size = 48;
  ctx.clearRect(0, 0, size, size);
  drawBackgroundPresetToCanvas(ctx, size, size, presetId);

  if (mediaEl && prefs.mediaPlacement === 'background') {
    drawCustomBackgroundMedia(ctx, mediaEl, size, size, prefs);
  }

  if (prefs.bgVignette) {
    const preDark = getBackgroundPreset(presetId).isDarkDefault;
    drawVignetteOverlay(ctx, size, size, preDark);
  }

  try {
    const imgData = ctx.getImageData(0, 0, size, size).data;

    let centerSum = 0;
    let centerCount = 0;
    let trSum = 0;
    let trCount = 0;

    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const i = (y * size + x) * 4;
        const lum = relativeLuminanceRgb(imgData[i], imgData[i + 1], imgData[i + 2]);

        // Weight the central text band strongly (20%..80% horizontally, 25%..78% vertically)
        if (x >= size * 0.16 && x <= size * 0.84 && y >= size * 0.22 && y <= size * 0.8) {
          centerSum += lum;
          centerCount += 1;
        }
        // Top-right logo zone
        if (x >= size * 0.65 && y <= size * 0.3) {
          trSum += lum;
          trCount += 1;
        }
      }
    }

    const avgLum = centerCount > 0 ? centerSum / centerCount : 0.9;
    const topRightLum = trCount > 0 ? trSum / trCount : avgLum;

    return {
      avgLuminance: avgLum,
      topRightLuminance: topRightLum,
      isDarkBg: avgLum < 0.44,
      isDarkTopRight: topRightLum < 0.48,
    };
  } catch {
    return samplePresetLuminance(presetId);
  }
}

export interface ResolvedContrastStyle {
  isDarkBg: boolean;
  isDarkTopRight: boolean;
  avgLuminance: number;
  textColor: string;
  mutedTextColor: string;
  highlightBg: string;
  highlightText: string;
  barActive: string;
  barIdle: string;
  progressTrack: string;
  progressFill: string;
  textShadowColor: string | null;
}

/**
 * Resolve crisp WCAG-safe text, highlight pill, waveform, and progress colors
 * for any background + optional manual contrast override.
 */
export function resolveContrastStyle(
  luminance: LuminanceReport,
  contrastMode: ContrastMode,
  requestedHighlightHex: string,
  textShadow: TextShadowMode
): ResolvedContrastStyle {
  const isDarkBg =
    contrastMode === 'auto'
      ? luminance.isDarkBg
      : contrastMode === 'light'; // 'light' text means dark treatment

  const textColor = isDarkBg ? '#FFFFFF' : '#111827';
  const mutedTextColor = isDarkBg
    ? 'rgba(255, 255, 255, 0.56)'
    : 'rgba(17, 24, 39, 0.42)';

  // Ensure highlight pill never blends into the background AND keeps crisp pill text contrast
  const safeReq = /^#[0-9a-fA-F]{6}$/.test(requestedHighlightHex.trim())
    ? requestedHighlightHex.trim().toUpperCase()
    : isDarkBg
      ? '#FFFFFF'
      : '#1F2937';

  const reqLum = relativeLuminanceHex(safeReq);
  const bgVsReq = contrastRatio(luminance.avgLuminance, reqLum);

  let highlightBg = safeReq;
  const tooDarkForDarkBg = isDarkBg && reqLum < 0.08;
  const tooLightForLightBg = !isDarkBg && reqLum > 0.72;
  if (bgVsReq < 2.6 || tooDarkForDarkBg || tooLightForLightBg) {
    // Requested pill color blends into background — auto-swap to isolated high-contrast pill
    highlightBg = isDarkBg ? '#FFFFFF' : '#111827';
  }

  const finalPillLum = relativeLuminanceHex(highlightBg);
  const whiteContrast = contrastRatio(finalPillLum, 1);
  const inkContrast = contrastRatio(finalPillLum, relativeLuminanceHex('#111827'));
  const highlightText = whiteContrast >= inkContrast ? '#FFFFFF' : '#111827';

  const textShadowColor =
    textShadow === 'soft'
      ? isDarkBg
        ? 'rgba(0, 0, 0, 0.48)'
        : 'rgba(255, 255, 255, 0.7)'
      : null;

  return {
    isDarkBg,
    isDarkTopRight:
      contrastMode === 'auto'
        ? luminance.isDarkTopRight
        : isDarkBg,
    avgLuminance: luminance.avgLuminance,
    textColor,
    mutedTextColor,
    highlightBg,
    highlightText,
    barActive: isDarkBg ? '#FDE047' : '#111827',
    barIdle: isDarkBg ? 'rgba(255, 255, 255, 0.28)' : 'rgba(17, 24, 39, 0.2)',
    progressTrack: isDarkBg ? 'rgba(255, 255, 255, 0.2)' : 'rgba(17, 24, 39, 0.14)',
    progressFill: isDarkBg ? '#FDE047' : '#111827',
    textShadowColor,
  };
}

// --- Adaptive Top-Right Logo Engine (Dark/Light Auto-Switching) ---

interface LogoAnalysisCache {
  avgLum: number;
  avgSat: number;
  lightVariant: HTMLCanvasElement;
  darkVariant: HTMLCanvasElement;
}

const logoCache = new WeakMap<HTMLImageElement, LogoAnalysisCache>();

function analyzeAndBuildLogoVariants(img: HTMLImageElement): LogoAnalysisCache | null {
  if (typeof document === 'undefined') return null;
  const cached = logoCache.get(img);
  if (cached) return cached;

  const w = img.naturalWidth || 0;
  const h = img.naturalHeight || 0;
  if (w <= 0 || h <= 0) return null;

  const maxDim = Math.min(256, Math.max(w, h));
  const scale = maxDim / Math.max(w, h);
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));

  const work = document.createElement('canvas');
  work.width = cw;
  work.height = ch;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  if (!wctx) return null;

  wctx.drawImage(img, 0, 0, cw, ch);

  let avgLum = 0.2;
  let avgSat = 0;
  try {
    const data = wctx.getImageData(0, 0, cw, ch).data;
    let lumSum = 0;
    let satSum = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 16) {
      const a = data[i + 3];
      if (a < 60) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      lumSum += relativeLuminanceRgb(r, g, b);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      satSum += maxC > 0 ? (maxC - minC) / maxC : 0;
      count += 1;
    }

    if (count > 0) {
      avgLum = lumSum / count;
      avgSat = satSum / count;
    }
  } catch {
    return null;
  }

  const makeTintCanvas = (hex: string): HTMLCanvasElement => {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const cctx = c.getContext('2d');
    if (cctx) {
      cctx.drawImage(img, 0, 0, cw, ch);
      cctx.globalCompositeOperation = 'source-in';
      cctx.fillStyle = hex;
      cctx.fillRect(0, 0, cw, ch);
    }
    return c;
  };

  const entry: LogoAnalysisCache = {
    avgLum,
    avgSat,
    lightVariant: makeTintCanvas('#FFFFFF'),
    darkVariant: makeTintCanvas('#111827'),
  };
  logoCache.set(img, entry);
  return entry;
}

export interface DualLogoElements {
  lightBg: HTMLImageElement | null;
  darkBg: HTMLImageElement | null;
}

/**
 * Draw the top-right logo automatically switching between dedicated Light-BG and Dark-BG logos:
 * - Light top-right corner → logoLightBg (falls back to logoDarkBg if only one is uploaded)
 * - Dark top-right corner → logoDarkBg (falls back to logoLightBg if only one is uploaded)
 * - Manual mode ('force-light-logo' / 'force-dark-logo') overrides automatic selection.
 * - When only one fallback logo is uploaded, monochrome contrast adaptation keeps it legible.
 */
export function drawAdaptiveTopRightLogo(
  ctx: CanvasRenderingContext2D,
  logoInput: HTMLImageElement | DualLogoElements | null,
  logoPrefs: {
    visible: boolean;
    mode?: 'auto' | 'force-light-logo' | 'force-dark-logo';
    scale: number;
    padding: number;
    opacity: number;
  },
  canvasWidth: number,
  referenceWidth: number,
  isDarkTopRight: boolean
): number {
  if (!logoInput || !logoPrefs.visible) return 0;

  let chosenLogo: HTMLImageElement | null = null;
  let usedExactSlot = false;

  if (logoInput instanceof HTMLImageElement) {
    chosenLogo = logoInput;
  } else {
    const mode = logoPrefs.mode ?? 'auto';
    const wantDarkBgLogo =
      mode === 'force-dark-logo'
        ? true
        : mode === 'force-light-logo'
          ? false
          : isDarkTopRight;

    if (wantDarkBgLogo) {
      if (logoInput.darkBg) {
        chosenLogo = logoInput.darkBg;
        usedExactSlot = Boolean(logoInput.lightBg) || isDarkTopRight;
      } else {
        chosenLogo = logoInput.lightBg;
      }
    } else if (logoInput.lightBg) {
      chosenLogo = logoInput.lightBg;
      usedExactSlot = Boolean(logoInput.darkBg) || !isDarkTopRight;
    } else {
      chosenLogo = logoInput.darkBg;
    }
  }

  if (!chosenLogo) return 0;

  const natW = chosenLogo.naturalWidth || 0;
  const natH = chosenLogo.naturalHeight || 0;
  if (natW <= 0 || natH <= 0) return 0;

  const unitScale = canvasWidth / referenceWidth;
  const baseMaxDim = 180 * unitScale * logoPrefs.scale;
  const aspect = natW / natH;

  const drawW = aspect >= 1 ? baseMaxDim : baseMaxDim * aspect;
  const drawH = aspect >= 1 ? baseMaxDim / aspect : baseMaxDim;
  const pad = logoPrefs.padding * unitScale;
  const drawX = canvasWidth - pad - drawW;
  const drawY = pad;

  let sourceToDraw: CanvasImageSource = chosenLogo;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.2, logoPrefs.opacity));

  // Only run fallback tint/halo adaptation when user didn't supply the matching dedicated logo
  if (!usedExactSlot) {
    const analysis = analyzeAndBuildLogoVariants(chosenLogo);
    if (analysis) {
      const isMonochrome = analysis.avgSat < 0.28;
      const clashesWithBg =
        (isDarkTopRight && analysis.avgLum < 0.36) ||
        (!isDarkTopRight && analysis.avgLum > 0.64);

      if (isMonochrome && clashesWithBg) {
        sourceToDraw = isDarkTopRight ? analysis.lightVariant : analysis.darkVariant;
      } else if (clashesWithBg) {
        const chipPad = Math.max(8, 12 * unitScale);
        const r = chipPad * 1.1;
        ctx.save();
        ctx.fillStyle = isDarkTopRight
          ? 'rgba(255, 255, 255, 0.88)'
          : 'rgba(17, 24, 39, 0.85)';
        ctx.beginPath();
        ctx.roundRect(drawX - chipPad, drawY - chipPad, drawW + chipPad * 2, drawH + chipPad * 2, r);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  ctx.drawImage(sourceToDraw, drawX, drawY, drawW, drawH);
  ctx.restore();

  return drawY + drawH;
}
