import type { LogoPrefs, TextSpan, VideoDraft } from '../types';
import {
  drawAdaptiveTopRightLogo,
  drawBackgroundPresetToCanvas,
  drawCustomBackgroundMedia,
  drawVignetteOverlay,
  resolveContrastStyle,
  sampleBackgroundLuminance,
  type DualLogoElements,
  type LuminanceReport,
} from './backgroundEngine';
import { getCanvasFontFamily } from './fonts';
import {
  drawMediaLayerToCanvas,
  type DrawableMediaElement,
} from './mediaLayer';
import { computeWordMotionTransform } from './motionEngine';
import { findActiveBurst, type ReelBurstChunk } from './reelChunks';
import {
  drawRoundedRectPath,
  measureBanglaPillMetrics,
  type PillMetrics,
} from './textParser';

let lastReelLumKey = '';
let lastReelLumReport: LuminanceReport | null = null;

function getCachedReelLuminance(
  draft: VideoDraft,
  mediaElement: DrawableMediaElement | null
): LuminanceReport {
  const isVideo = mediaElement instanceof HTMLVideoElement;
  const key = [
    draft.bgPresetId,
    draft.bgDim.toFixed(2),
    draft.bgBlur.toFixed(0),
    draft.bgCustomTintMode,
    draft.bgVignette ? '1' : '0',
    draft.mediaPlacement,
    draft.mediaName ?? '',
    draft.mediaScale.toFixed(2),
    draft.mediaOffsetX.toFixed(0),
    draft.mediaOffsetY.toFixed(0),
    mediaElement ? 'm' : 'n',
  ].join('|');

  if (!isVideo && key === lastReelLumKey && lastReelLumReport) {
    return lastReelLumReport;
  }

  const report = sampleBackgroundLuminance(draft.bgPresetId, mediaElement, draft);
  if (!isVideo) {
    lastReelLumKey = key;
    lastReelLumReport = report;
  }
  return report;
}

export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

interface CueWordLayout {
  text: string;
  highlighted: boolean;
  textWidth: number;
  pillWidth: number;
  pillX: number;
  drawX: number;
  y: number;
  index: number;
}

/**
 * Lay out words of the active burst with explicit outer horizontal margins around
 * every highlighted pill so adjacent words and neighboring pills never merge.
 */
function layoutWordsWithIsolatedPills(
  ctx: CanvasRenderingContext2D,
  words: TextSpan[],
  fontSize: number,
  fontFamily: string,
  maxWidth: number,
  centerY: number,
  pill: PillMetrics,
  baseWeight: 400 | 700,
  pillWeight: 600 | 700
): CueWordLayout[] {
  interface RawPlaced {
    text: string;
    highlighted: boolean;
    textWidth: number;
    pillWidth: number;
    slotWidth: number;
    index: number;
  }

  const lines: Array<{ items: RawPlaced[]; width: number }> = [];
  let currentLine: RawPlaced[] = [];
  let currentWidth = 0;

  ctx.font = `${baseWeight} ${fontSize}px ${fontFamily}`;
  const spaceWidth = ctx.measureText(' ').width;

  const computeLineWidth = (items: RawPlaced[]): number => {
    let total = 0;
    items.forEach((item, idx) => {
      if (idx > 0) total += spaceWidth;
      if (item.highlighted) {
        const leftGap = idx === 0 ? 0 : pill.gap;
        const rightGap = idx === items.length - 1 ? 0 : pill.gap;
        total += leftGap + item.pillWidth + rightGap;
      } else {
        total += item.textWidth;
      }
    });
    return total;
  };

  words.forEach((word, index) => {
    ctx.font = `${word.highlighted ? pillWeight : baseWeight} ${fontSize}px ${fontFamily}`;
    const textWidth = ctx.measureText(word.text).width;
    const pillWidth = word.highlighted ? textWidth + pill.padX * 2 : 0;
    const slotWidth = word.highlighted ? pillWidth + pill.gap * 2 : textWidth;

    const item: RawPlaced = {
      text: word.text,
      highlighted: word.highlighted,
      textWidth,
      pillWidth,
      slotWidth,
      index,
    };

    const needed = currentLine.length === 0 ? slotWidth : spaceWidth + slotWidth;

    if (currentLine.length > 0 && currentWidth + needed > maxWidth) {
      lines.push({ items: currentLine, width: computeLineWidth(currentLine) });
      currentLine = [item];
      currentWidth = slotWidth;
    } else {
      if (currentLine.length > 0) currentWidth += spaceWidth;
      currentLine.push(item);
      currentWidth += slotWidth;
    }
  });

  if (currentLine.length > 0) {
    lines.push({ items: currentLine, width: computeLineWidth(currentLine) });
  }

  const lineStep = Math.max(fontSize * 1.66, pill.height + fontSize * 0.16);
  const blockHeight = lines.length > 0 ? (lines.length - 1) * lineStep + pill.height : 0;
  const startY = centerY - blockHeight / 2 + pill.topExtent;

  const placed: CueWordLayout[] = [];
  lines.forEach((line, lineIdx) => {
    let cursorX = (REEL_WIDTH - line.width) / 2;
    const y = startY + lineIdx * lineStep;

    line.items.forEach((item, idx) => {
      if (idx > 0) cursorX += spaceWidth;

      if (item.highlighted) {
        const leftGap = idx === 0 ? 0 : pill.gap;
        const rightGap = idx === line.items.length - 1 ? 0 : pill.gap;
        const pillX = cursorX + leftGap;

        placed.push({
          text: item.text,
          highlighted: true,
          textWidth: item.textWidth,
          pillWidth: item.pillWidth,
          pillX,
          drawX: pillX + item.pillWidth / 2,
          y,
          index: item.index,
        });

        cursorX += leftGap + item.pillWidth + rightGap;
      } else {
        placed.push({
          text: item.text,
          highlighted: false,
          textWidth: item.textWidth,
          pillWidth: 0,
          pillX: cursorX,
          drawX: cursorX,
          y,
          index: item.index,
        });

        cursorX += item.textWidth;
      }
    });
  });

  return placed;
}

function drawMicrophoneGraphic(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  barActive: string,
  barIdle: string,
  highlightBg: string,
  highlightText: string,
  frequencyData: Uint8Array | null,
  audioLevel: number,
  isPlaying: boolean,
  timeSec: number
): void {
  const barCount = 14;
  const barWidth = 8;
  const barGap = 10;
  const maxBarHeight = 112;
  const minBarHeight = 12;
  const micClearance = 82;

  const pulseRadius = 56 + audioLevel * 34;
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, pulseRadius, 0, Math.PI * 2);
  ctx.strokeStyle = highlightBg;
  ctx.globalAlpha = 0.16 + audioLevel * 0.28;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (audioLevel > 0.06) {
    ctx.beginPath();
    ctx.arc(centerX, centerY, pulseRadius + 24 + audioLevel * 18, 0, Math.PI * 2);
    ctx.globalAlpha = audioLevel * 0.18;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();

  for (let i = 0; i < barCount; i += 1) {
    let magnitude = 0;

    if (frequencyData && frequencyData.length > 0 && isPlaying) {
      const binIndex = Math.min(
        frequencyData.length - 1,
        Math.floor((i / barCount) * Math.min(frequencyData.length * 0.65, 48))
      );
      magnitude = frequencyData[binIndex] / 255;
    } else if (isPlaying) {
      const wave = Math.sin(timeSec * 4.2 + i * 0.55) * 0.5 + 0.5;
      const taper = 1 - i / barCount;
      magnitude = 0.14 + wave * 0.28 * taper;
    } else {
      const taper = 1 - i / (barCount + 2);
      magnitude = 0.08 * taper;
    }

    const shaped = Math.pow(magnitude, 1.15);
    const height = Math.max(minBarHeight, minBarHeight + shaped * (maxBarHeight - minBarHeight));
    const offset = micClearance + i * (barWidth + barGap);

    ctx.fillStyle = magnitude > 0.12 ? barActive : barIdle;
    ctx.globalAlpha = magnitude > 0.12 ? Math.min(1, 0.4 + magnitude * 0.6) : 1;

    drawRoundedRectPath(ctx, centerX + offset, centerY - height / 2, barWidth, height, barWidth / 2);
    ctx.fill();

    drawRoundedRectPath(
      ctx,
      centerX - offset - barWidth,
      centerY - height / 2,
      barWidth,
      height,
      barWidth / 2
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const badgeRadius = 46;
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, badgeRadius, 0, Math.PI * 2);
  ctx.fillStyle = highlightBg;
  ctx.fill();

  const iconScale = 1 + audioLevel * 0.09;
  ctx.translate(centerX, centerY);
  ctx.scale(iconScale, iconScale);

  ctx.strokeStyle = highlightText;
  ctx.fillStyle = highlightText;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  drawRoundedRectPath(ctx, -10, -21, 20, 29, 10);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, -2, 18, Math.PI * 0.08, Math.PI * 0.92, false);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 16);
  ctx.lineTo(0, 25);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-11, 25);
  ctx.lineTo(11, 25);
  ctx.stroke();

  ctx.restore();
}

export interface ReelRenderParams {
  canvas: HTMLCanvasElement;
  draft: VideoDraft;
  bursts: ReelBurstChunk[];
  effectiveTime: number;
  totalDuration: number;
  rawTime: number;
  isPlaying: boolean;
  frequencyData: Uint8Array | null;
  audioLevel: number;
  customAdorLoaded: boolean;
  mediaElement: DrawableMediaElement | null;
  logoElement: HTMLImageElement | DualLogoElements | null;
  logoPrefs: LogoPrefs;
}

/**
 * Draw one frame of the 9:16 kinetic typography reel (1080x1920).
 * Both live preview and MediaRecorder export call this exact function so
 * per-cue/burst motion preset, entry direction, clip-rect, skew, blur, and
 * isolated pure-white highlight pills match frame-for-frame.
 */
export function drawReelFrame({
  canvas,
  draft,
  bursts,
  effectiveTime,
  totalDuration,
  rawTime,
  isPlaying,
  frequencyData,
  audioLevel,
  customAdorLoaded,
  mediaElement,
  logoElement,
  logoPrefs,
}: ReelRenderParams): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (canvas.width !== REEL_WIDTH || canvas.height !== REEL_HEIGHT) {
    canvas.width = REEL_WIDTH;
    canvas.height = REEL_HEIGHT;
  }

  const luminance = getCachedReelLuminance(draft, mediaElement);
  const contrast = resolveContrastStyle(
    luminance,
    draft.contrastMode,
    draft.highlightColor || '#1F2937',
    draft.textShadow
  );
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  const baseWeight: 400 | 700 = draft.fontWeight === 'bold' ? 700 : 400;
  const pillWeight: 600 | 700 = draft.fontWeight === 'bold' ? 700 : 600;

  // 1. Multi-tone curated preset background (patterns, light/dark gradients)
  drawBackgroundPresetToCanvas(ctx, REEL_WIDTH, REEL_HEIGHT, draft.bgPresetId);

  // 2. Optional custom background photo/video with cover-fit, blur (0-16px), and dim (0-80%)
  if (mediaElement && draft.mediaPlacement === 'background') {
    drawCustomBackgroundMedia(ctx, mediaElement, REEL_WIDTH, REEL_HEIGHT, draft);
  }

  // 3. Optional subtle studio vignette
  if (draft.bgVignette) {
    drawVignetteOverlay(ctx, REEL_WIDTH, REEL_HEIGHT, contrast.isDarkBg);
  }

  const hasAnyLogo =
    logoElement instanceof HTMLImageElement
      ? true
      : Boolean(logoElement?.lightBg || logoElement?.darkBg);
  const progressTop = hasAnyLogo && logoPrefs.visible ? 78 : 112;
  if (totalDuration > 0) {
    const progress = Math.min(1, Math.max(0, rawTime / totalDuration));
    ctx.fillStyle = contrast.progressTrack;
    ctx.fillRect(96, progressTop, REEL_WIDTH - 192, 6);
    ctx.fillStyle = contrast.progressFill;
    ctx.fillRect(96, progressTop, (REEL_WIDTH - 192) * progress, 6);
  }

  if (logoElement && logoPrefs.visible) {
    drawAdaptiveTopRightLogo(
      ctx,
      logoElement,
      { ...logoPrefs, padding: Math.max(logoPrefs.padding, 118) },
      REEL_WIDTH,
      1620,
      contrast.isDarkTopRight
    );
  }

  const activeBurst = findActiveBurst(bursts, effectiveTime);
  const textCenterY = draft.showMicGraphic ? REEL_HEIGHT * 0.44 : REEL_HEIGHT * 0.5;
  const maxWidth = REEL_WIDTH - 180;

  if (activeBurst) {
    const duration = Math.max(0.06, activeBurst.endSec - activeBurst.startSec);
    const localTime = Math.max(0, effectiveTime - activeBurst.startSec);
    const remaining = activeBurst.endSec - effectiveTime;
    if (remaining <= 0.001) {
      // Hard exit boundary: render zero text cleanly between words/pauses
    } else {

    // Give concise 1–3 word bursts subtle optical presence boost
    const burstScaleBoost =
      activeBurst.words.length <= 1 ? 1.24 : activeBurst.words.length === 2 ? 1.12 : 1.0;

    const highlightedSamples = activeBurst.words
      .filter((w) => w.highlighted)
      .map((w) => w.text.trim())
      .filter(Boolean);

    let fontSize = Math.min(112, draft.fontSize * burstScaleBoost);
    let pill = measureBanglaPillMetrics(
      ctx,
      fontSize,
      fontFamily,
      pillWeight,
      'reel',
      highlightedSamples
    );
    let layout = layoutWordsWithIsolatedPills(
      ctx,
      activeBurst.words,
      fontSize,
      fontFamily,
      maxWidth,
      textCenterY,
      pill,
      baseWeight,
      pillWeight
    );

    const maxBlockHeight = 680;
    for (let attempt = 0; attempt < 8 && layout.length > 0; attempt += 1) {
      const topEdge = layout[0].y - pill.topExtent;
      const bottomEdge = layout[layout.length - 1].y + pill.bottomExtent;
      if (bottomEdge - topEdge <= maxBlockHeight || fontSize <= 38) break;
      fontSize *= 0.92;
      pill = measureBanglaPillMetrics(
        ctx,
        fontSize,
        fontFamily,
        pillWeight,
        'reel',
        highlightedSamples
      );
      layout = layoutWordsWithIsolatedPills(
        ctx,
        activeBurst.words,
        fontSize,
        fontFamily,
        maxWidth,
        textCenterY,
        pill,
        baseWeight,
        pillWeight
      );
    }

    ctx.textBaseline = 'middle';
    const supportsFilter = typeof ctx.filter === 'string';
    const wordCount = Math.max(1, layout.length);

    for (const word of layout) {
      const wt = activeBurst.wordTimings[word.index];
      const wordStartOffsetSec = wt ? Math.max(0, wt.startSec - activeBurst.startSec) : undefined;
      const motion = computeWordMotionTransform({
        preset: activeBurst.motion.preset,
        direction: activeBurst.motion.direction,
        wordIndex: word.index,
        wordCount,
        localTime,
        cueDuration: duration,
        remainingTime: remaining,
        enableDriftExit: draft.enableDriftExit,
        fontSize,
        wordStartOffsetSec,
      });

      if (motion.opacity <= 0.005) continue;

      const boxWidth = word.highlighted ? word.pillWidth : word.textWidth;
      const anchorX = word.highlighted
        ? word.pillX + word.pillWidth / 2
        : word.drawX + word.textWidth / 2;
      const anchorY = word.y;

      ctx.save();

      // Razor-clipped baseline mask (`maskSlideUp`) preserving full upper/lower Bangla diacritics
      if (motion.clipMaskBottomRatio !== null) {
        const clipPadX = Math.max(28, fontSize * 0.5);
        const clipTop = anchorY - pill.topExtent - fontSize * 0.16;
        const clipH = pill.height + fontSize * 0.34;
        ctx.beginPath();
        ctx.rect(anchorX - boxWidth / 2 - clipPadX, clipTop, boxWidth + clipPadX * 2, clipH);
        ctx.clip();
      }

      ctx.globalAlpha = motion.opacity;

      if (supportsFilter && motion.blurPx > 0.35) {
        ctx.filter = `blur(${Math.min(24, motion.blurPx).toFixed(1)}px)`;
      }

      ctx.translate(anchorX + motion.offsetX, anchorY + motion.offsetY);
      if (Math.abs(motion.rotationRad) > 0.001) {
        ctx.rotate(motion.rotationRad);
      }
      if (Math.abs(motion.skewX) > 0.002) {
        ctx.transform(1, 0, motion.skewX, 1, 0, 0);
      }
      ctx.scale(motion.scaleX, motion.scaleY);

      if (word.highlighted) {
        // Highlight pill stays welded inside its word's exact transformed space
        if (contrast.textShadowColor) {
          ctx.shadowColor = contrast.textShadowColor;
          ctx.shadowBlur = Math.max(4, fontSize * 0.14);
          ctx.shadowOffsetY = Math.max(2, fontSize * 0.04);
        }
        ctx.fillStyle = contrast.highlightBg;
        drawRoundedRectPath(
          ctx,
          -word.pillWidth / 2,
          -pill.topExtent,
          word.pillWidth,
          pill.height,
          pill.radius
        );
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;

        ctx.font = `${pillWeight} ${fontSize}px ${fontFamily}`;
        ctx.fillStyle = contrast.highlightText;
        ctx.textAlign = 'center';
        ctx.fillText(word.text, 0, 0);
      } else {
        if (contrast.textShadowColor) {
          ctx.shadowColor = contrast.textShadowColor;
          ctx.shadowBlur = Math.max(4, fontSize * 0.16);
          ctx.shadowOffsetY = Math.max(2, fontSize * 0.04);
        }
        ctx.font = `${baseWeight} ${fontSize}px ${fontFamily}`;
        ctx.fillStyle = contrast.textColor;
        ctx.textAlign = 'center';
        ctx.fillText(word.text, 0, 0);
      }

      if (supportsFilter) {
        ctx.filter = 'none';
      }
      ctx.restore();
    }
    }
  } else if (bursts.length === 0) {
    ctx.save();
    ctx.font = `${baseWeight} 38px ${fontFamily}`;
    ctx.fillStyle = contrast.mutedTextColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Upload audio & subtitles to preview', REEL_WIDTH / 2, textCenterY);
    ctx.restore();
  }

  if (mediaElement && draft.mediaPlacement === 'overlay') {
    drawMediaLayerToCanvas(ctx, mediaElement, REEL_WIDTH, REEL_HEIGHT, draft, draft.surface, false);
    if (logoElement && logoPrefs.visible) {
      drawAdaptiveTopRightLogo(
        ctx,
        logoElement,
        { ...logoPrefs, padding: Math.max(logoPrefs.padding, 118) },
        REEL_WIDTH,
        1620,
        contrast.isDarkTopRight
      );
    }
  }

  if (draft.showMicGraphic) {
    drawMicrophoneGraphic(
      ctx,
      REEL_WIDTH / 2,
      REEL_HEIGHT * 0.77,
      contrast.barActive,
      contrast.barIdle,
      contrast.highlightBg,
      contrast.highlightText,
      frequencyData,
      audioLevel,
      isPlaying,
      rawTime
    );
  }
}
