import type { TextSpan } from '../types';

const HIGHLIGHT_PATTERN = /(==([^=\n]+?)==|\*([^*\n]+?)\*)/g;

/**
 * Parse inline highlight syntax (`==text==` or `*text*`) into contiguous spans.
 * Preserves full Unicode Bengali clusters and spaces inside spans.
 */
export function parseHighlightSpans(input: string): TextSpan[] {
  const spans: TextSpan[] = [];
  let lastIndex = 0;

  HIGHLIGHT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HIGHLIGHT_PATTERN.exec(input)) !== null) {
    if (match.index > lastIndex) {
      spans.push({
        text: input.slice(lastIndex, match.index),
        highlighted: false,
      });
    }

    const inner = match[2] ?? match[3] ?? '';
    if (inner.length > 0) {
      spans.push({
        text: inner,
        highlighted: true,
      });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < input.length) {
    spans.push({
      text: input.slice(lastIndex),
      highlighted: false,
    });
  }

  return spans;
}

/**
 * Split spans into word tokens (keeping trailing space information via separate space entries
 * or grouping adjacent words) so canvas wrapping keeps highlight bands continuous across words.
 */
export interface WordToken {
  text: string;
  highlighted: boolean;
  isSpace: boolean;
}

export function tokenizeSpans(spans: TextSpan[]): WordToken[] {
  const tokens: WordToken[] = [];
  for (const span of spans) {
    const parts = span.text.split(/(\s+)/);
    for (const part of parts) {
      if (part.length === 0) continue;
      tokens.push({
        text: part,
        highlighted: span.highlighted,
        isSpace: /^\s+$/.test(part),
      });
    }
  }
  return tokens;
}

export function spansToWords(spans: TextSpan[]): TextSpan[] {
  const words: TextSpan[] = [];
  for (const span of spans) {
    const parts = span.text.split(/\s+/).filter(Boolean);
    for (const part of parts) {
      words.push({
        text: part,
        highlighted: span.highlighted,
      });
    }
  }
  return words;
}

/**
 * Strip `==` / `*` highlight markers for plain display when measuring or indexing.
 */
export function stripHighlightMarkers(input: string): string {
  return input.replace(HIGHLIGHT_PATTERN, (_full, _group, eqContent, starContent) => {
    return eqContent ?? starContent ?? '';
  });
}

/**
 * Wrap a single paragraph of spans into visual canvas lines using ctx.measureText.
 * Breaks strictly on whitespace when possible so Bengali conjuncts never split mid-word.
 */
export interface WrappedLine {
  tokens: WordToken[];
  width: number;
}

export function wrapParagraphTokens(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): WrappedLine[] {
  if (text.trim().length === 0) {
    return [{ tokens: [], width: 0 }];
  }

  const spans = parseHighlightSpans(text);
  const rawTokens = tokenizeSpans(spans);
  const lines: WrappedLine[] = [];

  let currentTokens: WordToken[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    while (currentTokens.length > 0 && currentTokens[currentTokens.length - 1].isSpace) {
      const removed = currentTokens.pop()!;
      currentWidth -= ctx.measureText(removed.text).width;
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

    const tokenWidth = ctx.measureText(token.text).width;

    if (currentTokens.length > 0 && !token.isSpace && currentWidth + tokenWidth > maxWidth) {
      flushLine();
    }

    // Handle extraordinarily long single token without spaces
    if (currentTokens.length === 0 && !token.isSpace && tokenWidth > maxWidth) {
      const graphemes = Array.from(token.text);
      let chunk = '';
      for (const ch of graphemes) {
        const candidate = chunk + ch;
        if (chunk.length > 0 && ctx.measureText(candidate).width > maxWidth) {
          const chunkW = ctx.measureText(chunk).width;
          lines.push({
            tokens: [{ text: chunk, highlighted: token.highlighted, isSpace: false }],
            width: chunkW,
          });
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk.length > 0) {
        currentTokens.push({ text: chunk, highlighted: token.highlighted, isSpace: false });
        currentWidth = ctx.measureText(chunk).width;
      }
      continue;
    }

    currentTokens.push(token);
    currentWidth += tokenWidth;
  }

  if (currentTokens.length > 0) {
    flushLine();
  }

  return lines.length > 0 ? lines : [{ tokens: [], width: 0 }];
}

/**
 * Draw a rounded rectangle path compatible with all browsers.
 */
export function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export interface PillMetrics {
  padX: number;
  topExtent: number;
  bottomExtent: number;
  height: number;
  radius: number;
  gap: number;
}

const BANGLA_PILL_PROBE = 'নীরবে কী সূর্য ভূমি গৃহ ঐক্য দৌড় চাঁদ Agy';

/**
 * Measure asymmetric vertical pill bounds calibrated for Bangla vowel diacritics
 * (`ি`, `ী`, `ৈ`, `ৌ`, `ঁ`, `ু`, `ূ`, `ৃ`) while keeping `textBaseline = 'middle'` aligned
 * with adjacent non-highlighted words on the same row.
 */
export function measureBanglaPillMetrics(
  ctx: CanvasRenderingContext2D | null,
  fontSize: number,
  fontFamily: string,
  pillWeight: 600 | 700,
  variant: 'card' | 'reel',
  sampleTexts?: string[]
): PillMetrics {
  let maxAscent = fontSize * 0.76;
  let maxDescent = fontSize * 0.46;

  if (ctx) {
    ctx.save();
    ctx.font = `${pillWeight} ${fontSize}px ${fontFamily}`;
    ctx.textBaseline = 'middle';

    const probes =
      sampleTexts && sampleTexts.length > 0
        ? [BANGLA_PILL_PROBE, ...sampleTexts.filter(Boolean).slice(0, 16)]
        : [BANGLA_PILL_PROBE];

    for (const sample of probes) {
      const m = ctx.measureText(sample);
      const a = m.actualBoundingBoxAscent;
      const d = m.actualBoundingBoxDescent;
      if (Number.isFinite(a) && a > 0) {
        maxAscent = Math.max(maxAscent, Math.min(fontSize * 1.05, a));
      }
      if (Number.isFinite(d) && d > 0) {
        maxDescent = Math.max(maxDescent, Math.min(fontSize * 0.72, d));
      }
    }
    ctx.restore();
  }

  const padTop = fontSize * 0.22;
  const padBottom = fontSize * 0.18;
  const topExtent = maxAscent + padTop;
  const bottomExtent = maxDescent + padBottom;

  return {
    padX: fontSize * (variant === 'reel' ? 0.28 : 0.26),
    topExtent,
    bottomExtent,
    height: topExtent + bottomExtent,
    radius: fontSize * 0.24,
    gap: fontSize * (variant === 'reel' ? 0.16 : 0.14),
  };
}

