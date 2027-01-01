import type { SubtitleCue } from '../types';
import { parseHighlightSpans, spansToWords, stripHighlightMarkers } from './textParser';

const LETTER_OR_NUMBER_REGEX = /[\p{L}\p{N}]/u;

/**
 * Returns true if a line has no letters or numerals (e.g. only `।`, `.`, `,`, `-`, `...`, `!`, `?`, spaces).
 */
export function isPunctuationOnlyLine(line: string): boolean {
  const cleaned = stripHighlightMarkers(line)
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]+\}/g, '')
    .trim();
  if (cleaned.length === 0) return true;
  return !LETTER_OR_NUMBER_REGEX.test(cleaned);
}

function cleanCueLine(line: string): string {
  return line
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]+\}/g, '')
    .trim();
}

function parseTimestamp(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return null;
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return null;
}

const RANGE_LINE_REGEX =
  /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*(?:-->|–|—|-)\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

const LEADING_TIMESTAMP_REGEX =
  /^\s*\[?((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?(?:\s*[-–—]\s*|\s+)(.+)$/;

const DEFAULT_FALLBACK_CUE_DURATION_SEC = 4.0;

function buildCue(
  index: number,
  startSec: number,
  endSec: number,
  rawLines: string[]
): SubtitleCue | null {
  const keptLines = rawLines
    .map(cleanCueLine)
    .filter((line) => !isPunctuationOnlyLine(line));

  if (keptLines.length === 0) return null;

  const text = keptLines.join('\n');
  const spans = parseHighlightSpans(text);
  const words = spansToWords(spans);
  if (words.length === 0) return null;

  const safeStart = Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
  const safeEnd =
    Number.isFinite(endSec) && endSec > safeStart
      ? endSec
      : safeStart + DEFAULT_FALLBACK_CUE_DURATION_SEC;

  return {
    id: `cue-${index}-${Math.round(safeStart * 1000)}`,
    index,
    startSec: Number(safeStart.toFixed(4)),
    endSec: Number(safeEnd.toFixed(4)),
    text,
    spans,
    words,
  };
}

/**
 * Normalize parsed cues into strict numeric seconds:
 * - Chronologically sorted by `startSec`
 * - Overlaps resolved without silently dropping valid adjacent cues
 * - Final cue (and any cue past end) clamped cleanly to uploaded audio `durationSec`
 *   (or guaranteed >= `startSec + 4` fallback if end/metadata was missing/delayed).
 */
export function normalizeSubtitleCues(
  rawCues: SubtitleCue[],
  audioDurationSec?: number
): SubtitleCue[] {
  const hasDuration =
    typeof audioDurationSec === 'number' &&
    Number.isFinite(audioDurationSec) &&
    audioDurationSec > 0;

  const cleaned = rawCues
    .map((cue) => {
      const startSec = Number.isFinite(cue.startSec) ? Math.max(0, cue.startSec) : -1;
      if (startSec < 0) return null;
      const endSec =
        Number.isFinite(cue.endSec) && cue.endSec > startSec
          ? cue.endSec
          : startSec + DEFAULT_FALLBACK_CUE_DURATION_SEC;
      return {
        ...cue,
        startSec,
        endSec,
      };
    })
    .filter((c): c is SubtitleCue => c !== null)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec || a.index - b.index);

  if (cleaned.length === 0) return [];

  // Resolve overlaps while preserving both cues even if two entries share identical start times
  const nonOverlapping: SubtitleCue[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const current = { ...cleaned[i] };
    const prev = nonOverlapping[nonOverlapping.length - 1];

    if (prev && current.startSec < prev.endSec) {
      if (current.startSec <= prev.startSec + 0.02) {
        // Nearly identical start time: split span cleanly between prev and current
        const totalEnd = Math.max(prev.endSec, current.endSec);
        const minSplit = prev.startSec + Math.min(0.4, Math.max(0.08, (totalEnd - prev.startSec) * 0.45));
        prev.endSec = Number(Math.max(prev.startSec + 0.05, minSplit).toFixed(4));
        current.startSec = prev.endSec;
        if (current.endSec <= current.startSec) {
          current.endSec = Number((current.startSec + 0.5).toFixed(4));
        }
      } else {
        prev.endSec = Number(current.startSec.toFixed(4));
      }
    }

    if (current.endSec > current.startSec + 0.01) {
      nonOverlapping.push(current);
    }
  }

  // Clamp against uploaded audio duration when known; otherwise guarantee final cue stays >= start + 4 when needed
  const bounded: SubtitleCue[] = [];
  for (let i = 0; i < nonOverlapping.length; i += 1) {
    const cue = { ...nonOverlapping[i] };
    if (hasDuration && audioDurationSec !== undefined) {
      if (cue.startSec >= audioDurationSec - 0.01) {
        continue;
      }
      if (cue.endSec > audioDurationSec || i === nonOverlapping.length - 1) {
        cue.endSec = Number(Math.min(cue.endSec, audioDurationSec).toFixed(4));
      }
    } else if (cue.endSec <= cue.startSec) {
      cue.endSec = Number((cue.startSec + DEFAULT_FALLBACK_CUE_DURATION_SEC).toFixed(4));
    }

    if (cue.endSec > cue.startSec + 0.01) {
      bounded.push({
        ...cue,
        index: bounded.length,
        id: `cue-${bounded.length}-${Math.round(cue.startSec * 1000)}`,
      });
    }
  }

  return bounded;
}

export interface ParseResult {
  cues: SubtitleCue[];
  skippedPunctuationCount: number;
}

/**
 * Parse SRT, VTT, or plain timestamped text into normalized SubtitleCue items.
 * Automatically ignores WEBVTT headers, cue IDs, and punctuation-only lines,
 * resolves overlaps, sorts chronologically, and optionally clamps to audio duration.
 */
export function parseSubtitles(input: string, audioDurationSec?: number): ParseResult {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let skippedPunctuationCount = 0;
  const rawCues: SubtitleCue[] = [];

  // Pass 1: Detect SRT / VTT / range-timestamp blocks
  const hasRangeLines = lines.some((line) => RANGE_LINE_REGEX.test(line));

  if (hasRangeLines) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();

      if (
        !line ||
        /^WEBVTT\b/i.test(line) ||
        /^NOTE\b/i.test(line) ||
        /^STYLE\b/i.test(line) ||
        /^REGION\b/i.test(line)
      ) {
        i += 1;
        continue;
      }

      const rangeMatch = RANGE_LINE_REGEX.exec(line);
      if (!rangeMatch) {
        // Cue index / VTT cue identifier or header comment; advance
        i += 1;
        continue;
      }

      const startSec = parseTimestamp(rangeMatch[1]);
      const parsedEnd = parseTimestamp(rangeMatch[2]);
      i += 1;

      const textLines: string[] = [];
      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === '') {
          i += 1;
          break;
        }
        if (RANGE_LINE_REGEX.test(nextLine)) {
          break;
        }
        // Guard against missing blank line before next SRT/VTT cue ID + timestamp range
        if (i + 1 < lines.length && RANGE_LINE_REGEX.test(lines[i + 1])) {
          break;
        }
        textLines.push(nextLine);
        i += 1;
      }

      if (startSec !== null) {
        const nonEmptyCount = textLines.filter((l) => cleanCueLine(l).length > 0).length;
        const keptCount = textLines.filter((l) => !isPunctuationOnlyLine(l)).length;
        skippedPunctuationCount += Math.max(0, nonEmptyCount - keptCount);

        const endSec =
          parsedEnd !== null && parsedEnd > startSec
            ? parsedEnd
            : startSec + DEFAULT_FALLBACK_CUE_DURATION_SEC;
        const cue = buildCue(rawCues.length, startSec, endSec, textLines);
        if (cue) rawCues.push(cue);
      }
    }
  } else {
    // Pass 2: Plain timestamped lines (`[00:05] Text` or `0:05 Text`)
    const entries: Array<{ startSec: number; text: string }> = [];

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const tsMatch = LEADING_TIMESTAMP_REGEX.exec(trimmed);
      if (tsMatch) {
        const startSec = parseTimestamp(tsMatch[1]);
        const body = tsMatch[2].trim();
        if (startSec !== null) {
          if (isPunctuationOnlyLine(body)) {
            skippedPunctuationCount += 1;
          } else {
            entries.push({ startSec, text: body });
          }
        }
      }
    }

    if (entries.length > 0) {
      entries.sort((a, b) => a.startSec - b.startSec);
      entries.forEach((entry, idx) => {
        const nextStart = entries[idx + 1]?.startSec;
        const endSec =
          nextStart !== undefined && nextStart > entry.startSec
            ? nextStart
            : entry.startSec + DEFAULT_FALLBACK_CUE_DURATION_SEC;
        const cue = buildCue(idx, entry.startSec, endSec, [entry.text]);
        if (cue) rawCues.push(cue);
      });
    } else {
      // Fallback: plain untimed lines spaced evenly every 3.0s
      let currentStart = 0;
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        if (isPunctuationOnlyLine(trimmed)) {
          skippedPunctuationCount += 1;
          continue;
        }
        const cue = buildCue(rawCues.length, currentStart, currentStart + 3.0, [trimmed]);
        if (cue) {
          rawCues.push(cue);
          currentStart += 3.0;
        }
      }
    }
  }

  return {
    cues: normalizeSubtitleCues(rawCues, audioDurationSec),
    skippedPunctuationCount,
  };
}

export function formatTimeShort(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatShortClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
