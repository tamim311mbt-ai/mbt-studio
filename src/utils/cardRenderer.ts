import type { CardDraft, LogoPrefs } from '../types';
import {
  drawAdaptiveTopRightLogo,
  drawBackgroundPresetToCanvas,
  drawCardFrameOverlay,
  drawCustomBackgroundMedia,
  drawVignetteOverlay,
  resolveContrastStyle,
  sampleBackgroundLuminance,
  type DualLogoElements,
} from './backgroundEngine';
import { getCanvasFontFamily, waitForFontsReady } from './fonts';
import {
  drawMediaLayerToCanvas,
  type DrawableMediaElement,
} from './mediaLayer';
import {
  drawRoundedRectPath,
  measureBanglaPillMetrics,
  parseHighlightSpans,
  tokenizeSpans,
  type PillMetrics,
  type WordToken,
} from './textParser';

export const CARD_EXPORT_SIZE = 2048;

interface MeasuredToken extends WordToken {
  textWidth: number;
  slotWidth: number; // Full reserved horizontal width including pill padding + outer gap
  pillWidth: number; // Drawn rounded rectangle width (0 for non-highlighted)
}

interface MeasuredLine {
  tokens: MeasuredToken[];
  width: number;
}

function measureTokenBox(
  ctx: CanvasRenderingContext2D,
  token: WordToken,
  fontSize: number,
  fontFamily: string,
  pill: PillMetrics,
  baseWeight: 400 | 700,
  pillWeight: 600 | 700
): MeasuredToken {
  ctx.font = `${token.highlighted ? pillWeight : baseWeight} ${fontSize}px ${fontFamily}`;
  const textWidth = ctx.measureText(token.text).width;

  if (token.highlighted && !token.isSpace) {
    const pillWidth = textWidth + pill.padX * 2;
    return {
      ...token,
      textWidth,
      pillWidth,
      slotWidth: pillWidth + pill.gap * 2,
    };
  }

  return {
    ...token,
    textWidth,
    pillWidth: 0,
    slotWidth: textWidth,
  };
}

function trimEdgeSpacesAndRecompute(tokens: MeasuredToken[], pill: PillMetrics): MeasuredLine {
  const cleaned = [...tokens];
  while (cleaned.length > 0 && cleaned[0].isSpace) {
    cleaned.shift();
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].isSpace) {
    cleaned.pop();
  }

  let width = 0;
  cleaned.forEach((tok, idx) => {
    if (tok.highlighted && !tok.isSpace) {
      const leftGap = idx === 0 ? 0 : pill.gap;
      const rightGap = idx === cleaned.length - 1 ? 0 : pill.gap;
      width += leftGap + tok.pillWidth + rightGap;
    } else {
      width += tok.slotWidth;
    }
  });

  return { tokens: cleaned, width: Math.max(0, width) };
}

function wrapParagraphWithIsolatedPills(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSize: number,
  fontFamily: string,
  pill: PillMetrics,
  baseWeight: 400 | 700,
  pillWeight: 600 | 700
): MeasuredLine[] {
  if (text.trim().length === 0) {
    return [{ tokens: [], width: 0 }];
  }

  const spans = parseHighlightSpans(text);
  const rawTokens = tokenizeSpans(spans);
  const lines: MeasuredLine[] = [];

  let currentTokens: MeasuredToken[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    lines.push(trimEdgeSpacesAndRecompute(currentTokens, pill));
    currentTokens = [];
    currentWidth = 0;
  };

  for (const raw of rawTokens) {
    if (raw.isSpace && currentTokens.length === 0) {
      continue;
    }

    const measured = measureTokenBox(
      ctx,
      raw,
      fontSize,
      fontFamily,
      pill,
      baseWeight,
      pillWeight
    );

    // Avoid overflowing line width when adding a non-space token
    if (
      currentTokens.length > 0 &&
      !measured.isSpace &&
      currentWidth + measured.slotWidth > maxWidth
    ) {
      flushLine();
    }

    // Handle very long unbroken words gracefully
    if (currentTokens.length === 0 && !measured.isSpace && measured.slotWidth > maxWidth) {
      const chars = Array.from(measured.text);
      let chunk = '';
      for (const ch of chars) {
        const candidate = chunk + ch;
        const candidateToken = measureTokenBox(
          ctx,
          { text: candidate, highlighted: measured.highlighted, isSpace: false },
          fontSize,
          fontFamily,
          pill,
          baseWeight,
          pillWeight
        );
        if (chunk.length > 0 && candidateToken.slotWidth > maxWidth) {
          const finalToken = measureTokenBox(
            ctx,
            { text: chunk, highlighted: measured.highlighted, isSpace: false },
            fontSize,
            fontFamily,
            pill,
            baseWeight,
            pillWeight
          );
          lines.push({ tokens: [finalToken], width: finalToken.pillWidth || finalToken.textWidth });
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk.length > 0) {
        const finalToken = measureTokenBox(
          ctx,
          { text: chunk, highlighted: measured.highlighted, isSpace: false },
          fontSize,
          fontFamily,
          pill,
          baseWeight,
          pillWeight
        );
        currentTokens.push(finalToken);
        currentWidth = finalToken.slotWidth;
      }
      continue;
    }

    currentTokens.push(measured);
    currentWidth += measured.slotWidth;
  }

  if (currentTokens.length > 0) {
    flushLine();
  }

  return lines.length > 0 ? lines : [{ tokens: [], width: 0 }];
}

export interface CardRenderExtras {
  mediaElement?: DrawableMediaElement | null;
  logoElement?: HTMLImageElement | DualLogoElements | null;
  logoPrefs?: LogoPrefs | null;
}

/**
 * Draw the minimalist 1:1 caption card onto a canvas of any square dimension.
 * - Highlighted words render as discrete, non-merging rounded pills with outer gap & pure #FFFFFF text.
 * - Optional uploaded logo renders cleanly in the top-right corner, isolated from body text.
 * - No titles, headings, or footers rendered on the card.
 */
export function drawCardToCanvas(
  canvas: HTMLCanvasElement,
  draft: CardDraft,
  logicalSize: number,
  customAdorLoaded: boolean,
  extras: CardRenderExtras = {}
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (canvas.width !== logicalSize || canvas.height !== logicalSize) {
    canvas.width = logicalSize;
    canvas.height = logicalSize;
  }

  const { mediaElement = null, logoElement = null, logoPrefs = null } = extras;
  const scale = logicalSize / CARD_EXPORT_SIZE;
  const padding = draft.padding * scale;
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  const baseWeight: 400 | 700 = draft.fontWeight === 'bold' ? 700 : 400;
  const pillWeight: 600 | 700 = draft.fontWeight === 'bold' ? 700 : 600;

  // Sample background luminance (preset + optional uploaded photo + dim/vignette)
  const luminance = sampleBackgroundLuminance(draft.bgPresetId, mediaElement, draft);
  const contrast = resolveContrastStyle(
    luminance,
    draft.contrastMode,
    draft.highlightColor || '#B45309',
    draft.textShadow
  );

  // 1. Multi-tone preset background (patterns, light/dark gradients — never flat solid)
  drawBackgroundPresetToCanvas(ctx, logicalSize, logicalSize, draft.bgPresetId);

  // 2. Optional custom background photo/video with cover-fit, blur (0-16px), and dim (0-80%)
  if (mediaElement && draft.mediaPlacement === 'background') {
    drawCustomBackgroundMedia(ctx, mediaElement, logicalSize, logicalSize, draft);
  }

  // 3. Optional subtle vignette finish
  if (draft.bgVignette) {
    drawVignetteOverlay(ctx, logicalSize, logicalSize, contrast.isDarkBg);
  }

  // 4. Optional subtle Card inner border frame
  if (draft.cardFrame) {
    drawCardFrameOverlay(ctx, logicalSize, logicalSize, contrast.isDarkBg);
  }

  // Reserve clean vertical safe top zone if a top-right logo is active (auto-adapted dark/light)
  const logoBottom =
    logoElement && logoPrefs?.visible
      ? drawAdaptiveTopRightLogo(
          ctx,
          logoElement,
          logoPrefs,
          logicalSize,
          CARD_EXPORT_SIZE,
          contrast.isDarkTopRight
        )
      : 0;

  const safeTop = Math.max(padding, logoBottom > 0 ? logoBottom + 36 * scale : padding);
  const safeBottom = padding;
  const maxWidth = Math.max(logicalSize * 0.25, logicalSize - padding * 2);
  const maxHeight = Math.max(logicalSize * 0.25, logicalSize - safeTop - safeBottom);

  let fontSize = draft.fontSize * scale;
  const minFontSize = 24 * scale;
  const effectiveLineHeightMult = Math.max(1.52, draft.lineHeight);
  const highlightedSamples = parseHighlightSpans(draft.text)
    .filter((span) => span.highlighted)
    .map((span) => span.text.trim())
    .filter(Boolean);

  let allLines: MeasuredLine[] = [];
  let pill = measureBanglaPillMetrics(ctx, fontSize, fontFamily, pillWeight, 'card', highlightedSamples);
  let lineStep = Math.max(fontSize * effectiveLineHeightMult, pill.height + fontSize * 0.14);
  let totalHeight = 0;

  for (let attempt = 0; attempt < 24; attempt += 1) {
    pill = measureBanglaPillMetrics(ctx, fontSize, fontFamily, pillWeight, 'card', highlightedSamples);
    allLines = [];
    const paragraphs = draft.text.replace(/\r\n?/g, '\n').split('\n');
    for (const para of paragraphs) {
      const wrapped = wrapParagraphWithIsolatedPills(
        ctx,
        para,
        maxWidth,
        fontSize,
        fontFamily,
        pill,
        baseWeight,
        pillWeight
      );
      allLines.push(...wrapped);
    }

    lineStep = Math.max(fontSize * effectiveLineHeightMult, pill.height + fontSize * 0.14);
    totalHeight = allLines.length > 0 ? (allLines.length - 1) * lineStep + pill.height : 0;

    if (totalHeight <= maxHeight || fontSize <= minFontSize) {
      break;
    }
    fontSize = Math.max(minFontSize, fontSize * 0.94);
  }

  while (allLines.length > 0 && allLines[0].tokens.length === 0) {
    allLines.shift();
  }
  while (allLines.length > 0 && allLines[allLines.length - 1].tokens.length === 0) {
    allLines.pop();
  }

  if (allLines.length > 0) {
    const contentHeight = (allLines.length - 1) * lineStep + pill.height;
    const naturalCenterY = logicalSize / 2;
    const minTopY = safeTop;
    const maxBottomY = logicalSize - safeBottom;

    let blockTop = naturalCenterY - contentHeight / 2;
    if (blockTop < minTopY) blockTop = minTopY;
    if (blockTop + contentHeight > maxBottomY) {
      blockTop = Math.max(minTopY, maxBottomY - contentHeight);
    }

    const startCenterY = blockTop + pill.topExtent;

    ctx.textBaseline = 'middle';

    allLines.forEach((line, lineIndex) => {
      if (line.tokens.length === 0) return;

      const centerY = startCenterY + lineIndex * lineStep;
      let cursorX = padding;
      if (draft.align === 'center') {
        cursorX = (logicalSize - line.width) / 2;
      } else if (draft.align === 'right') {
        cursorX = logicalSize - padding - line.width;
      }

      line.tokens.forEach((token, idx) => {
        if (token.highlighted && !token.isSpace) {
          const leftGap = idx === 0 ? 0 : pill.gap;
          const rightGap = idx === line.tokens.length - 1 ? 0 : pill.gap;
          const pillX = cursorX + leftGap;
          const pillY = centerY - pill.topExtent;

          // Discrete isolated rounded pill box with auto-contrast background
          ctx.save();
          if (contrast.textShadowColor) {
            ctx.shadowColor = contrast.textShadowColor;
            ctx.shadowBlur = Math.max(4, fontSize * 0.14);
            ctx.shadowOffsetY = Math.max(2, fontSize * 0.04);
          }
          ctx.fillStyle = contrast.highlightBg;
          drawRoundedRectPath(ctx, pillX, pillY, token.pillWidth, pill.height, pill.radius);
          ctx.fill();
          ctx.restore();

          // Centered high-contrast text aligned on exact shared line centerY
          ctx.font = `${pillWeight} ${fontSize}px ${fontFamily}`;
          ctx.fillStyle = contrast.highlightText;
          ctx.textAlign = 'center';
          ctx.fillText(token.text, pillX + token.pillWidth / 2, centerY);

          cursorX += leftGap + token.pillWidth + rightGap;
        } else {
          if (!token.isSpace) {
            ctx.save();
            if (contrast.textShadowColor) {
              ctx.shadowColor = contrast.textShadowColor;
              ctx.shadowBlur = Math.max(4, fontSize * 0.16);
              ctx.shadowOffsetY = Math.max(2, fontSize * 0.04);
            }
            ctx.font = `${baseWeight} ${fontSize}px ${fontFamily}`;
            ctx.fillStyle = contrast.textColor;
            ctx.textAlign = 'left';
            ctx.fillText(token.text, cursorX, centerY);
            ctx.restore();
          }
          cursorX += token.slotWidth;
        }
      });
    });
  }

  // Optional overlay / cutout media layer (in front of text)
  if (mediaElement && draft.mediaPlacement === 'overlay') {
    drawMediaLayerToCanvas(ctx, mediaElement, logicalSize, logicalSize, draft, draft.surface, false);
  }

  // Re-draw adaptive logo on top if overlay media is enabled so the brand mark remains crisp
  if (mediaElement && draft.mediaPlacement === 'overlay' && logoElement && logoPrefs?.visible) {
    drawAdaptiveTopRightLogo(
      ctx,
      logoElement,
      logoPrefs,
      logicalSize,
      CARD_EXPORT_SIZE,
      contrast.isDarkTopRight
    );
  }
}

/**
 * Render the card at full 2048x2048 resolution onto an offscreen canvas,
 * strictly awaiting document.fonts.ready so Bengali conjuncts render accurately.
 */
export async function exportCardToPngBlob(
  draft: CardDraft,
  customAdorLoaded: boolean,
  extras: CardRenderExtras = {}
): Promise<Blob> {
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  const baseWeight: 400 | 700 = draft.fontWeight === 'bold' ? 700 : 400;
  const pillWeight: 600 | 700 = draft.fontWeight === 'bold' ? 700 : 600;
  await waitForFontsReady(`${baseWeight} ${draft.fontSize}px ${fontFamily}`);
  await waitForFontsReady(`${pillWeight} ${draft.fontSize}px ${fontFamily}`);

  const offscreen = document.createElement('canvas');
  offscreen.width = CARD_EXPORT_SIZE;
  offscreen.height = CARD_EXPORT_SIZE;
  drawCardToCanvas(offscreen, draft, CARD_EXPORT_SIZE, customAdorLoaded, extras);

  return new Promise<Blob>((resolve, reject) => {
    offscreen.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to export card image.'));
        }
      },
      'image/png',
      1.0
    );
  });
}
