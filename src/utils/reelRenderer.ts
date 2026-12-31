import type { SubtitleCue, VideoDraft } from '../types';
import { getCanvasFontFamily } from './fonts';
import { drawRoundedRectPath } from './textParser';

export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

interface CueWordLayout {
  text: string;
  highlighted: boolean;
  width: number;
  x: number;
  y: number;
  index: number;
}

interface ReelPalette {
  bg: string;
  bgSoft: string;
  text: string;
  muted: string;
  highlightBg: string;
  highlightText: string;
  micStroke: string;
  barActive: string;
  barIdle: string;
  progressTrack: string;
  progressFill: string;
}

function getReelPalette(theme: VideoDraft['theme']): ReelPalette {
  if (theme === 'teal') {
    return {
      bg: '#157A7A',
      bgSoft: '#0F6262',
      text: '#FFFFFF',
      muted: 'rgba(255, 255, 255, 0.34)',
      highlightBg: '#FFFFFF',
      highlightText: '#0E5858',
      micStroke: 'rgba(255, 255, 255, 0.92)',
      barActive: '#FFFFFF',
      barIdle: 'rgba(255, 255, 255, 0.28)',
      progressTrack: 'rgba(255, 255, 255, 0.16)',
      progressFill: 'rgba(255, 255, 255, 0.72)',
    };
  }
  return {
    bg: '#FFFFFF',
    bgSoft: '#F2F7F7',
    text: '#0F172A',
    muted: 'rgba(15, 23, 42, 0.2)',
    highlightBg: '#E1F1F1',
    highlightText: '#0D5555',
    micStroke: '#157A7A',
    barActive: '#157A7A',
    barIdle: 'rgba(21, 122, 122, 0.22)',
    progressTrack: 'rgba(15, 23, 42, 0.08)',
    progressFill: '#157A7A',
  };
}

function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function easeInOutQuad(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
}

export function findActiveCue(cues: SubtitleCue[], effectiveTime: number): SubtitleCue | null {
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (effectiveTime >= cue.startSec && effectiveTime <= cue.endSec) {
      return cue;
    }
  }
  return null;
}

function layoutCueWords(
  ctx: CanvasRenderingContext2D,
  cue: SubtitleCue,
  fontSize: number,
  fontFamily: string,
  maxWidth: number,
  centerY: number
): CueWordLayout[] {
  const lines: Array<{ items: Array<{ text: string; highlighted: boolean; width: number; index: number }>; width: number }> = [];
  let currentLine: Array<{ text: string; highlighted: boolean; width: number; index: number }> = [];
  let currentWidth = 0;

  ctx.font = `500 ${fontSize}px ${fontFamily}`;
  const spaceWidth = ctx.measureText(' ').width;

  cue.words.forEach((word, index) => {
    ctx.font = `${word.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
    const wordWidth = ctx.measureText(word.text).width;
    const needed = currentLine.length === 0 ? wordWidth : spaceWidth + wordWidth;

    if (currentLine.length > 0 && currentWidth + needed > maxWidth) {
      lines.push({ items: currentLine, width: currentWidth });
      currentLine = [{ text: word.text, highlighted: word.highlighted, width: wordWidth, index }];
      currentWidth = wordWidth;
    } else {
      if (currentLine.length > 0) currentWidth += spaceWidth;
      currentLine.push({ text: word.text, highlighted: word.highlighted, width: wordWidth, index });
      currentWidth += wordWidth;
    }
  });

  if (currentLine.length > 0) {
    lines.push({ items: currentLine, width: currentWidth });
  }

  const lineStep = fontSize * 1.56;
  const totalHeight = lines.length > 0 ? (lines.length - 1) * lineStep : 0;
  const startY = centerY - totalHeight / 2;

  const placed: CueWordLayout[] = [];
  lines.forEach((line, lineIdx) => {
    let cursorX = (REEL_WIDTH - line.width) / 2;
    const y = startY + lineIdx * lineStep;
    line.items.forEach((item, itemIdx) => {
      if (itemIdx > 0) cursorX += spaceWidth;
      placed.push({
        text: item.text,
        highlighted: item.highlighted,
        width: item.width,
        x: cursorX,
        y,
        index: item.index,
      });
      cursorX += item.width;
    });
  });

  return placed;
}

function drawMicrophoneGraphic(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  palette: ReelPalette,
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

  // Subtle concentric pulse ring synced to real-time audio energy
  const pulseRadius = 56 + audioLevel * 34;
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, pulseRadius, 0, Math.PI * 2);
  ctx.strokeStyle = palette.micStroke;
  ctx.globalAlpha = 0.08 + audioLevel * 0.24;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (audioLevel > 0.06) {
    ctx.beginPath();
    ctx.arc(centerX, centerY, pulseRadius + 24 + audioLevel * 18, 0, Math.PI * 2);
    ctx.globalAlpha = audioLevel * 0.14;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();

  // Symmetrical audio-reactive waveform bars on left & right of microphone
  for (let i = 0; i < barCount; i += 1) {
    let magnitude = 0;

    if (frequencyData && frequencyData.length > 0 && isPlaying) {
      const binIndex = Math.min(
        frequencyData.length - 1,
        Math.floor((i / barCount) * Math.min(frequencyData.length * 0.65, 48))
      );
      magnitude = frequencyData[binIndex] / 255;
    } else if (isPlaying) {
      // Gentle calm idle motion when previewing without audio file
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

    ctx.fillStyle = magnitude > 0.12 ? palette.barActive : palette.barIdle;
    ctx.globalAlpha = magnitude > 0.12 ? Math.min(1, 0.35 + magnitude * 0.65) : 1;

    // Right bar
    drawRoundedRectPath(ctx, centerX + offset, centerY - height / 2, barWidth, height, barWidth / 2);
    ctx.fill();

    // Left mirrored bar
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

  // Minimal circular emblem housing the crisp vector microphone icon
  const badgeRadius = 46;
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, badgeRadius, 0, Math.PI * 2);
  ctx.fillStyle = palette.highlightBg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = palette.micStroke;
  ctx.globalAlpha = 0.3 + audioLevel * 0.55;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Microphone capsule
  const iconScale = 1 + audioLevel * 0.09;
  ctx.translate(centerX, centerY);
  ctx.scale(iconScale, iconScale);

  ctx.strokeStyle = palette.micStroke;
  ctx.fillStyle = palette.micStroke;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Capsule body
  drawRoundedRectPath(ctx, -10, -21, 20, 29, 10);
  ctx.fill();

  // U-shaped stand cradle
  ctx.beginPath();
  ctx.arc(0, -2, 18, Math.PI * 0.08, Math.PI * 0.92, false);
  ctx.stroke();

  // Vertical stem
  ctx.beginPath();
  ctx.moveTo(0, 16);
  ctx.lineTo(0, 25);
  ctx.stroke();

  // Base foot
  ctx.beginPath();
  ctx.moveTo(-11, 25);
  ctx.lineTo(11, 25);
  ctx.stroke();

  ctx.restore();
}

export interface ReelRenderParams {
  canvas: HTMLCanvasElement;
  draft: VideoDraft;
  cues: SubtitleCue[];
  effectiveTime: number;
  totalDuration: number;
  rawTime: number;
  isPlaying: boolean;
  frequencyData: Uint8Array | null;
  audioLevel: number;
  customAdorLoaded: boolean;
}

/**
 * Draw a single animation frame of the 9:16 kinetic typography reel (1080x1920).
 */
export function drawReelFrame({
  canvas,
  draft,
  cues,
  effectiveTime,
  totalDuration,
  rawTime,
  isPlaying,
  frequencyData,
  audioLevel,
  customAdorLoaded,
}: ReelRenderParams): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (canvas.width !== REEL_WIDTH || canvas.height !== REEL_HEIGHT) {
    canvas.width = REEL_WIDTH;
    canvas.height = REEL_HEIGHT;
  }

  const palette = getReelPalette(draft.theme);
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);

  // Clean surface fill with subtle radial tonal depth
  const bgGradient = ctx.createRadialGradient(
    REEL_WIDTH / 2,
    REEL_HEIGHT * 0.44,
    120,
    REEL_WIDTH / 2,
    REEL_HEIGHT * 0.5,
    1280
  );
  bgGradient.addColorStop(0, palette.bg);
  bgGradient.addColorStop(1, palette.bgSoft);
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

  // Top hairline progress bar
  if (totalDuration > 0) {
    const progress = Math.min(1, Math.max(0, rawTime / totalDuration));
    ctx.fillStyle = palette.progressTrack;
    ctx.fillRect(96, 128, REEL_WIDTH - 192, 6);
    ctx.fillStyle = palette.progressFill;
    ctx.fillRect(96, 128, (REEL_WIDTH - 192) * progress, 6);
  }

  const activeCue = findActiveCue(cues, effectiveTime);
  const textCenterY = draft.showMicGraphic ? REEL_HEIGHT * 0.43 : REEL_HEIGHT * 0.5;
  const maxWidth = REEL_WIDTH - 196;

  if (activeCue) {
    const duration = Math.max(0.25, activeCue.endSec - activeCue.startSec);
    const localTime = Math.max(0, effectiveTime - activeCue.startSec);
    const remaining = Math.max(0, activeCue.endSec - effectiveTime);

    // Smooth exit fade in the last 220ms of the cue
    const exitFade = remaining < 0.22 ? easeInOutQuad(remaining / 0.22) : 1;

    let fontSize = draft.fontSize;
    let layout = layoutCueWords(ctx, activeCue, fontSize, fontFamily, maxWidth, textCenterY);

    // Gentle shrink if cue wraps too tall
    const maxLineSpan = 560;
    for (let attempt = 0; attempt < 8 && layout.length > 0; attempt += 1) {
      const minY = layout[0].y;
      const maxY = layout[layout.length - 1].y;
      if (maxY - minY <= maxLineSpan || fontSize <= 38) break;
      fontSize *= 0.92;
      layout = layoutCueWords(ctx, activeCue, fontSize, fontFamily, maxWidth, textCenterY);
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const bandPadX = fontSize * 0.22;
    const bandHeight = fontSize * 1.28;
    const bandRadius = fontSize * 0.22;

    if (draft.kineticStyle === 'line') {
      const enterProgress = easeOutCubic(Math.min(1, localTime / Math.min(0.42, duration * 0.35)));
      const alpha = enterProgress * exitFade;
      const translateY = (1 - enterProgress) * 34;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(0, translateY);

      // Highlight bands first
      for (const word of layout) {
        if (!word.highlighted) continue;
        ctx.fillStyle = palette.highlightBg;
        drawRoundedRectPath(
          ctx,
          word.x - bandPadX,
          word.y - bandHeight / 2 + fontSize * 0.02,
          word.width + bandPadX * 2,
          bandHeight,
          bandRadius
        );
        ctx.fill();
      }

      // Draw text
      for (const word of layout) {
        ctx.font = `${word.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
        ctx.fillStyle = word.highlighted ? palette.highlightText : palette.text;
        ctx.fillText(word.text, word.x, word.y);
      }

      ctx.restore();
    } else {
      // Word-by-word kinetic reveal synced across the cue duration
      const wordCount = Math.max(1, layout.length);
      const revealWindow = Math.min(duration * 0.72, wordCount * 0.34);
      const stagger = wordCount > 1 ? revealWindow / (wordCount - 1) : 0;

      for (const word of layout) {
        const wordStart = word.index * stagger;
        const rawProgress = (localTime - wordStart) / 0.28;
        const reveal = easeOutCubic(Math.min(1, Math.max(0, rawProgress)));
        const opacity = (0.14 + reveal * 0.86) * exitFade;
        const slideY = (1 - reveal) * 20;

        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.translate(0, slideY);

        if (word.highlighted) {
          ctx.fillStyle = palette.highlightBg;
          ctx.globalAlpha = reveal * exitFade;
          drawRoundedRectPath(
            ctx,
            word.x - bandPadX,
            word.y - bandHeight / 2 + fontSize * 0.02,
            word.width + bandPadX * 2,
            bandHeight,
            bandRadius
          );
          ctx.fill();
          ctx.globalAlpha = opacity;
        }

        ctx.font = `${word.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
        ctx.fillStyle = word.highlighted ? palette.highlightText : palette.text;
        ctx.fillText(word.text, word.x, word.y);
        ctx.restore();
      }
    }
  } else if (cues.length === 0) {
    // Minimal clean canvas prompt when no valid cues exist
    ctx.save();
    ctx.font = `500 38px ${fontFamily}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Add subtitles to preview', REEL_WIDTH / 2, textCenterY);
    ctx.restore();
  }

  // Audio-reactive microphone & symmetrical waveform graphic
  if (draft.showMicGraphic) {
    drawMicrophoneGraphic(
      ctx,
      REEL_WIDTH / 2,
      REEL_HEIGHT * 0.77,
      palette,
      frequencyData,
      audioLevel,
      isPlaying,
      rawTime
    );
  }
}
