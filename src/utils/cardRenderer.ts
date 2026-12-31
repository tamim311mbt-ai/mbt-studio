import type { CardDraft } from '../types';
import { getCanvasFontFamily, waitForFontsReady } from './fonts';
import { drawRoundedRectPath, parseHighlightSpans, tokenizeSpans, type WordToken } from './textParser';

export const CARD_EXPORT_SIZE = 2048;

interface MeasuredToken extends WordToken {
  width: number;
}

interface MeasuredLine {
  tokens: MeasuredToken[];
  width: number;
}

function getPalette(theme: CardDraft['theme']) {
  if (theme === 'teal') {
    return {
      bg: '#157A7A',
      text: '#FFFFFF',
      highlightBg: '#FFFFFF',
      highlightBandText: '#0E5858',
      highlightColorText: '#D2F2F2',
    };
  }
  return {
    bg: '#FFFFFF',
    text: '#0F172A',
    highlightBg: '#E1F1F1',
    highlightBandText: '#0D5555',
    highlightColorText: '#157A7A',
  };
}

function wrapParagraphWithWeights(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSize: number,
  fontFamily: string
): MeasuredLine[] {
  if (text.trim().length === 0) {
    return [{ tokens: [], width: 0 }];
  }

  const spans = parseHighlightSpans(text);
  const rawTokens = tokenizeSpans(spans);
  const lines: MeasuredLine[] = [];

  const measureToken = (token: WordToken): number => {
    ctx.font = `${token.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
    return ctx.measureText(token.text).width;
  };

  let currentTokens: MeasuredToken[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    while (currentTokens.length > 0 && currentTokens[currentTokens.length - 1].isSpace) {
      const removed = currentTokens.pop()!;
      currentWidth -= removed.width;
    }
    lines.push({
      tokens: currentTokens,
      width: Math.max(0, currentWidth),
    });
    currentTokens = [];
    currentWidth = 0;
  };

  for (const token of rawTokens) {
    if (token.isSpace && currentTokens.length === 0) {
      continue;
    }

    const tokenWidth = measureToken(token);

    if (currentTokens.length > 0 && !token.isSpace && currentWidth + tokenWidth > maxWidth) {
      flushLine();
    }

    if (currentTokens.length === 0 && !token.isSpace && tokenWidth > maxWidth) {
      const chars = Array.from(token.text);
      let chunk = '';
      for (const ch of chars) {
        const candidate = chunk + ch;
        ctx.font = `${token.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
        if (chunk.length > 0 && ctx.measureText(candidate).width > maxWidth) {
          const w = ctx.measureText(chunk).width;
          lines.push({
            tokens: [{ text: chunk, highlighted: token.highlighted, isSpace: false, width: w }],
            width: w,
          });
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk.length > 0) {
        ctx.font = `${token.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
        const w = ctx.measureText(chunk).width;
        currentTokens.push({ text: chunk, highlighted: token.highlighted, isSpace: false, width: w });
        currentWidth = w;
      }
      continue;
    }

    currentTokens.push({ ...token, width: tokenWidth });
    currentWidth += tokenWidth;
  }

  if (currentTokens.length > 0) {
    flushLine();
  }

  return lines.length > 0 ? lines : [{ tokens: [], width: 0 }];
}

/**
 * Draw the minimalist 1:1 caption card onto a canvas of any square dimension.
 * Renders strictly body text and highlighted text — no titles, headings, or footers.
 */
export function drawCardToCanvas(
  canvas: HTMLCanvasElement,
  draft: CardDraft,
  logicalSize: number,
  customAdorLoaded: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (canvas.width !== logicalSize || canvas.height !== logicalSize) {
    canvas.width = logicalSize;
    canvas.height = logicalSize;
  }

  const scale = logicalSize / CARD_EXPORT_SIZE;
  const padding = draft.padding * scale;
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  const palette = getPalette(draft.theme);

  // Fill pure solid background
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, logicalSize, logicalSize);

  const maxWidth = Math.max(logicalSize * 0.25, logicalSize - padding * 2);
  const maxHeight = Math.max(logicalSize * 0.25, logicalSize - padding * 2);

  let fontSize = draft.fontSize * scale;
  const minFontSize = 24 * scale;

  let allLines: MeasuredLine[] = [];
  let lineStep = fontSize * draft.lineHeight;
  let totalHeight = 0;

  // Gently auto-fit font size down only if text overflows the safe content box
  for (let attempt = 0; attempt < 24; attempt += 1) {
    allLines = [];
    const paragraphs = draft.text.replace(/\r\n?/g, '\n').split('\n');
    for (const para of paragraphs) {
      const wrapped = wrapParagraphWithWeights(ctx, para, maxWidth, fontSize, fontFamily);
      allLines.push(...wrapped);
    }

    lineStep = fontSize * draft.lineHeight;
    totalHeight = allLines.length > 0 ? (allLines.length - 1) * lineStep + fontSize * 1.18 : 0;

    if (totalHeight <= maxHeight || fontSize <= minFontSize) {
      break;
    }
    fontSize = Math.max(minFontSize, fontSize * 0.94);
  }

  // Trim trailing completely empty lines for optical vertical centering
  while (allLines.length > 0 && allLines[0].tokens.length === 0) {
    allLines.shift();
  }
  while (allLines.length > 0 && allLines[allLines.length - 1].tokens.length === 0) {
    allLines.pop();
  }

  if (allLines.length === 0) return;

  const contentHeight = (allLines.length - 1) * lineStep + fontSize * 1.1;
  const startY = (logicalSize - contentHeight) / 2 + fontSize * 0.55;

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const bandPadX = fontSize * 0.19;
  const bandHeight = fontSize * 1.24;
  const bandRadius = fontSize * 0.2;

  allLines.forEach((line, lineIndex) => {
    if (line.tokens.length === 0) return;

    const centerY = startY + lineIndex * lineStep;
    let cursorX = padding;
    if (draft.align === 'center') {
      cursorX = (logicalSize - line.width) / 2;
    } else if (draft.align === 'right') {
      cursorX = logicalSize - padding - line.width;
    }

    // Pass 1: Continuous highlight bands behind contiguous highlighted runs
    if (draft.highlightStyle === 'band') {
      let runX = cursorX;
      let bandStart: number | null = null;
      let bandWidth = 0;

      const flushBand = () => {
        if (bandStart !== null && bandWidth > 0) {
          ctx.fillStyle = palette.highlightBg;
          drawRoundedRectPath(
            ctx,
            bandStart - bandPadX,
            centerY - bandHeight / 2 + fontSize * 0.02,
            bandWidth + bandPadX * 2,
            bandHeight,
            bandRadius
          );
          ctx.fill();
        }
        bandStart = null;
        bandWidth = 0;
      };

      for (const token of line.tokens) {
        if (token.highlighted) {
          if (bandStart === null) {
            bandStart = runX;
            bandWidth = token.width;
          } else {
            bandWidth += token.width;
          }
        } else {
          flushBand();
        }
        runX += token.width;
      }
      flushBand();
    }

    // Pass 2: Draw text glyphs crisply over bands
    let drawX = cursorX;
    for (const token of line.tokens) {
      if (!token.isSpace) {
        ctx.font = `${token.highlighted ? 700 : 500} ${fontSize}px ${fontFamily}`;
        if (token.highlighted) {
          ctx.fillStyle =
            draft.highlightStyle === 'band' ? palette.highlightBandText : palette.highlightColorText;
        } else {
          ctx.fillStyle = palette.text;
        }
        ctx.fillText(token.text, drawX, centerY);
      }
      drawX += token.width;
    }
  });
}

/**
 * Render the card at full 2048x2048 resolution onto an offscreen canvas,
 * strictly awaiting document.fonts.ready so Bengali conjuncts render accurately.
 */
export async function exportCardToPngBlob(
  draft: CardDraft,
  customAdorLoaded: boolean
): Promise<Blob> {
  const fontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  await waitForFontsReady(`500 ${draft.fontSize}px ${fontFamily}`);
  await waitForFontsReady(`700 ${draft.fontSize}px ${fontFamily}`);

  const offscreen = document.createElement('canvas');
  offscreen.width = CARD_EXPORT_SIZE;
  offscreen.height = CARD_EXPORT_SIZE;
  drawCardToCanvas(offscreen, draft, CARD_EXPORT_SIZE, customAdorLoaded);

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
