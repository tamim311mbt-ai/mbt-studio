export interface WordChip {
  index: number;
  text: string; // Clean display text without == or * delimiters
  highlighted: boolean;
  start: number; // Start offset inside the source string (excluding outer markup wrapper)
  end: number; // End offset inside the source string
  lineIndex: number;
}

const TIMESTAMP_RANGE_RE =
  /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*(?:-->|–|—|-)\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/;
const LEADING_TS_RE =
  /^(\s*\[?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]?(?:\s*[-–—]\s*|\s+))/;
const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u;

interface HighlightRange {
  openStart: number;
  innerStart: number;
  innerEnd: number;
  closeEnd: number;
  delimiter: '==' | '*';
}

function findHighlightRanges(text: string): HighlightRange[] {
  const ranges: HighlightRange[] = [];
  const regex = /(==([^=\n]+?)==|\*([^*\n]+?)\*)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const full = match[0];
    const isEq = full.startsWith('==');
    const delimiter: '==' | '*' = isEq ? '==' : '*';
    const dLen = delimiter.length;
    ranges.push({
      openStart: match.index,
      innerStart: match.index + dLen,
      innerEnd: match.index + full.length - dLen,
      closeEnd: match.index + full.length,
      delimiter,
    });
  }
  return ranges;
}

function findEnclosingRange(ranges: HighlightRange[], start: number, end: number): HighlightRange | null {
  for (const r of ranges) {
    if (start >= r.innerStart && end <= r.innerEnd) {
      return r;
    }
  }
  return null;
}

function parseLineWords(
  text: string,
  lineStartOffset: number,
  lineLength: number,
  lineIndex: number,
  ranges: HighlightRange[],
  skipLeadingTimestamp: boolean,
  filterPunctuationOnly: boolean,
  outChips: WordChip[]
): void {
  const lineSlice = text.slice(lineStartOffset, lineStartOffset + lineLength);

  if (skipLeadingTimestamp) {
    const trimmed = lineSlice.trim();
    if (
      !trimmed ||
      /^WEBVTT\b/i.test(trimmed) ||
      /^NOTE\b/i.test(trimmed) ||
      /^STYLE\b/i.test(trimmed) ||
      /^REGION\b/i.test(trimmed) ||
      /^\d+$/.test(trimmed) ||
      TIMESTAMP_RANGE_RE.test(lineSlice)
    ) {
      return;
    }
  }

  let bodyOffsetInLine = 0;
  if (skipLeadingTimestamp) {
    const tsMatch = LEADING_TS_RE.exec(lineSlice);
    if (tsMatch) {
      bodyOffsetInLine = tsMatch[1].length;
    }
  }

  const body = lineSlice.slice(bodyOffsetInLine);
  const tokenRe = /\S+/g;
  let tok: RegExpExecArray | null;

  while ((tok = tokenRe.exec(body)) !== null) {
    const rawToken = tok[0];
    let absStart = lineStartOffset + bodyOffsetInLine + tok.index;
    let absEnd = absStart + rawToken.length;

    // Strip leading/trailing inline highlight delimiters from the chip range
    let clean = rawToken;
    while (clean.startsWith('==')) {
      clean = clean.slice(2);
      absStart += 2;
    }
    while (clean.startsWith('*') && !clean.endsWith('**')) {
      clean = clean.slice(1);
      absStart += 1;
    }
    while (clean.endsWith('==')) {
      clean = clean.slice(0, -2);
      absEnd -= 2;
    }
    while (clean.endsWith('*')) {
      clean = clean.slice(0, -1);
      absEnd -= 1;
    }

    // Handle edge case where a single word had `*word*`
    if (clean.length === 0) continue;
    // Strip any embedded == or * markers inside rare broken tokens
    clean = clean.replace(/==|\*/g, '');
    if (clean.length === 0) continue;

    if (filterPunctuationOnly && !LETTER_OR_NUMBER_RE.test(clean)) {
      continue;
    }

    const enclosing = findEnclosingRange(ranges, absStart, absEnd);
    outChips.push({
      index: outChips.length,
      text: clean,
      highlighted: Boolean(enclosing),
      start: absStart,
      end: absEnd,
      lineIndex,
    });
  }
}

export function extractWordChips(text: string, isSubtitleMode: boolean): WordChip[] {
  const ranges = findHighlightRanges(text);
  const chips: WordChip[] = [];

  let cursor = 0;
  let lineIndex = 0;
  while (cursor <= text.length) {
    const nl = text.indexOf('\n', cursor);
    const lineEnd = nl === -1 ? text.length : nl;
    parseLineWords(
      text,
      cursor,
      lineEnd - cursor,
      lineIndex,
      ranges,
      isSubtitleMode,
      isSubtitleMode,
      chips
    );
    if (nl === -1) break;
    cursor = nl + 1;
    lineIndex += 1;
  }

  return chips;
}

/**
 * Apply highlight state (on/off) to a single word chip while keeping two-way sync
 * with `==...==` and `*...*` inline markup. Safely splits multi-word highlight spans.
 */
export function applyHighlightToChip(
  text: string,
  chip: WordChip,
  shouldHighlight: boolean
): string {
  const ranges = findHighlightRanges(text);
  const enclosing = findEnclosingRange(ranges, chip.start, chip.end);

  if (shouldHighlight) {
    if (enclosing) return text;
    return `${text.slice(0, chip.start)}==${text.slice(chip.start, chip.end)}==${text.slice(chip.end)}`;
  }

  if (!enclosing) return text;

  const beforeInner = text.slice(enclosing.innerStart, chip.start);
  const target = text.slice(chip.start, chip.end);
  const afterInner = text.slice(chip.end, enclosing.innerEnd);
  const d = enclosing.delimiter;

  const parts: string[] = [];
  if (beforeInner.trim().length > 0) {
    parts.push(`${d}${beforeInner.trimEnd()}${d}`);
    parts.push(beforeInner.slice(beforeInner.trimEnd().length));
  } else {
    parts.push(beforeInner);
  }

  parts.push(target);

  if (afterInner.trim().length > 0) {
    const leadingWs = afterInner.slice(0, afterInner.length - afterInner.trimStart().length);
    parts.push(leadingWs);
    parts.push(`${d}${afterInner.trimStart()}${d}`);
  } else {
    parts.push(afterInner);
  }

  return `${text.slice(0, enclosing.openStart)}${parts.join('')}${text.slice(enclosing.closeEnd)}`;
}

export function toggleWordChipAtIndex(
  text: string,
  chipIndex: number,
  isSubtitleMode: boolean
): string {
  const chips = extractWordChips(text, isSubtitleMode);
  const target = chips[chipIndex];
  if (!target) return text;
  return applyHighlightToChip(text, target, !target.highlighted);
}

/**
 * Apply highlight state to an inclusive range of chip indices (for Shift-click or drag painting).
 * Re-extracts indices cleanly from right to left so offsets never shift.
 */
export function setWordChipsRangeHighlight(
  text: string,
  startIdx: number,
  endIdx: number,
  shouldHighlight: boolean,
  isSubtitleMode: boolean
): string {
  const lo = Math.min(startIdx, endIdx);
  const hi = Math.max(startIdx, endIdx);
  let next = text;

  for (let i = hi; i >= lo; i -= 1) {
    const chips = extractWordChips(next, isSubtitleMode);
    const chip = chips[i];
    if (!chip) continue;
    next = applyHighlightToChip(next, chip, shouldHighlight);
  }
  return next;
}

export function clearAllInlineHighlights(text: string): string {
  return text.replace(/(==([^=\n]+?)==|\*([^*\n]+?)\*)/g, (_m, _g, eq, star) => {
    return eq ?? star ?? '';
  });
}
