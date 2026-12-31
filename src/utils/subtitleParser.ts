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
  /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*(?:-->|–|—|-)\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

const LEADING_TIMESTAMP_REGEX =
  /^\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?(?:\s*[-–—]\s*|\s+)(.+)$/;

function buildCue(index: number, startSec: number, endSec: number, rawLines: string[]): SubtitleCue | null {
  const keptLines = rawLines
    .map(cleanCueLine)
    .filter((line) => !isPunctuationOnlyLine(line));

  if (keptLines.length === 0) return null;

  const text = keptLines.join('\n');
  const spans = parseHighlightSpans(text);
  const words = spansToWords(spans);
  if (words.length === 0) return null;

  const safeStart = Math.max(0, startSec);
  const safeEnd = endSec > safeStart ? endSec : safeStart + 2.5;

  return {
    id: `cue-${index}-${Math.round(safeStart * 1000)}`,
    index,
    startSec: safeStart,
    endSec: safeEnd,
    text,
    spans,
    words,
  };
}

export interface ParseResult {
  cues: SubtitleCue[];
  skippedPunctuationCount: number;
}

/**
 * Parse SRT, VTT, or plain timestamped text into synchronized SubtitleCue items.
 * Automatically ignores WEBVTT headers, numeric sequence IDs, and punctuation-only lines.
 */
export function parseSubtitles(input: string): ParseResult {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let skippedPunctuationCount = 0;
  const cues: SubtitleCue[] = [];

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
        // Likely numeric cue index or comment; advance
        i += 1;
        continue;
      }

      const startSec = parseTimestamp(rangeMatch[1]);
      const endSec = parseTimestamp(rangeMatch[2]);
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
        // Guard against missing blank line before next SRT sequence index
        if (/^\d+$/.test(nextLine.trim()) && i + 1 < lines.length && RANGE_LINE_REGEX.test(lines[i + 1])) {
          break;
        }
        textLines.push(nextLine);
        i += 1;
      }

      if (startSec !== null && endSec !== null) {
        const nonEmptyCount = textLines.filter((l) => cleanCueLine(l).length > 0).length;
        const keptCount = textLines.filter((l) => !isPunctuationOnlyLine(l)).length;
        skippedPunctuationCount += Math.max(0, nonEmptyCount - keptCount);

        const cue = buildCue(cues.length, startSec, endSec, textLines);
        if (cue) cues.push(cue);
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
        const endSec = nextStart !== undefined && nextStart > entry.startSec ? nextStart : entry.startSec + 3.0;
        const cue = buildCue(idx, entry.startSec, endSec, [entry.text]);
        if (cue) cues.push(cue);
      });
    } else {
      // Fallback: plain untimed lines spaced evenly every 2.8s
      let currentStart = 0;
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        if (isPunctuationOnlyLine(trimmed)) {
          skippedPunctuationCount += 1;
          continue;
        }
        const cue = buildCue(cues.length, currentStart, currentStart + 2.8, [trimmed]);
        if (cue) {
          cues.push(cue);
          currentStart += 2.8;
        }
      }
    }
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  cues.forEach((cue, idx) => {
    cue.index = idx;
  });
  return { cues, skippedPunctuationCount };
}

export function formatTimeShort(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
