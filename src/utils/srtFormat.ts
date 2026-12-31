import type { AlignedSubtitleCue, AlignedWordTiming } from '../types';

export interface RawAlignedWordInput {
  startTime?: unknown;
  endTime?: unknown;
  startMs?: unknown;
  endMs?: unknown;
  text?: unknown;
}

export interface RawAlignedCueInput {
  startTime?: unknown;
  endTime?: unknown;
  startMs?: unknown;
  endMs?: unknown;
  text?: unknown;
  words?: unknown;
}

export interface SpeechWindowInput {
  startMs: number;
  endMs: number;
}

export function formatSrtTimecode(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds
  ).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

export function formatShortClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatCueRange(startMs: number, endMs: number): string {
  const formatCompact = (ms: number) => {
    const clamped = Math.max(0, Math.round(ms));
    const minutes = Math.floor(clamped / 60000);
    const seconds = Math.floor((clamped % 60000) / 1000);
    const millis = clamped % 1000;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(
      Math.floor(millis / 10)
    ).padStart(2, '0')}`;
  };
  return `${formatCompact(startMs)} – ${formatCompact(endMs)}`;
}

export function serializeCuesToSrt(cues: AlignedSubtitleCue[]): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTimecode(cue.startMs)} --> ${formatSrtTimecode(
          cue.endMs
        )}\n${cue.text}`
    )
    .join('\n\n');
}

export function parseSrtTimestampToMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  // Strict HH:MM:SS,mmm (or .mmm tolerance)
  const hmsMatch = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(trimmed);
  if (hmsMatch) {
    const hours = Number(hmsMatch[1]);
    const mins = Number(hmsMatch[2]);
    const secs = Number(hmsMatch[3]);
    const millis = Number(hmsMatch[4].padEnd(3, '0'));
    return ((hours * 60 + mins) * 60 + secs) * 1000 + millis;
  }

  // Fallback MM:SS,mmm if model omitted hours
  const msMatch = /^(\d{1,2}):(\d{2})[,.](\d{1,3})$/.exec(trimmed);
  if (msMatch) {
    const mins = Number(msMatch[1]);
    const secs = Number(msMatch[2]);
    const millis = Number(msMatch[3].padEnd(3, '0'));
    return (mins * 60 + secs) * 1000 + millis;
  }

  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    return Math.max(0, Math.round(numeric));
  }

  return null;
}

function splitCueIntoShortPhrases(cue: {
  startMs: number;
  endMs: number;
  text: string;
}): Array<{ startMs: number; endMs: number; text: string }> {
  const words = cue.text.trim().split(/\s+/).filter(Boolean);
  // Keep natural 3-to-5 word phrases intact (allow up to 6 to avoid 1-word orphans)
  if (words.length <= 6) {
    return [{ startMs: cue.startMs, endMs: cue.endMs, text: words.join(' ') }];
  }

  const groupCount = Math.max(2, Math.ceil(words.length / 4.5));
  const groups: string[] = [];
  let wordIdx = 0;

  for (let g = 0; g < groupCount; g++) {
    const remainingWords = words.length - wordIdx;
    const remainingGroups = groupCount - g;
    const take = Math.ceil(remainingWords / remainingGroups);
    groups.push(words.slice(wordIdx, wordIdx + take).join(' '));
    wordIdx += take;
  }

  const totalChars = groups.reduce((sum, g) => sum + Math.max(1, g.length), 0);
  const span = Math.max(250, cue.endMs - cue.startMs);
  let cursor = cue.startMs;

  return groups.map((groupText, idx) => {
    const isLast = idx === groups.length - 1;
    const ratio = Math.max(1, groupText.length) / totalChars;
    const endMs = isLast
      ? cue.endMs
      : Math.min(cue.endMs, Math.max(cursor + 150, Math.round(cursor + span * ratio)));
    const out = { startMs: cursor, endMs, text: groupText };
    cursor = endMs;
    return out;
  });
}

function parseRawWordTimings(
  rawWords: unknown,
  cueStartMs: number,
  cueEndMs: number,
  shiftFn: (ms: number) => number
): AlignedWordTiming[] | undefined {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return undefined;

  const parsed: AlignedWordTiming[] = [];
  let cursor = cueStartMs;

  for (const entry of rawWords) {
    if (!entry || typeof entry !== 'object') continue;
    const w = entry as RawAlignedWordInput;
    const text = typeof w.text === 'string' ? w.text.replace(/\s+/g, ' ').trim() : '';
    const rawStart = parseSrtTimestampToMs(w.startTime) ?? parseSrtTimestampToMs(w.startMs);
    const rawEnd = parseSrtTimestampToMs(w.endTime) ?? parseSrtTimestampToMs(w.endMs);
    if (!text || rawStart === null || rawEnd === null || rawEnd <= rawStart) continue;

    const mappedStart = shiftFn(rawStart);
    const mappedEnd = shiftFn(rawEnd);
    const startMs = Math.max(cursor, Math.min(cueEndMs - 20, Math.round(mappedStart)));
    const endMs = Math.max(startMs + 20, Math.min(cueEndMs, Math.round(mappedEnd)));
    if (startMs < endMs) {
      parsed.push({ text, startMs, endMs });
      cursor = endMs;
    }
  }

  return parsed.length > 0 ? parsed : undefined;
}

export function normalizeAndAlignCues(
  rawCues: RawAlignedCueInput[],
  totalDurationMs: number,
  firstSpeechMs = 0,
  lastSpeechMs = totalDurationMs
): AlignedSubtitleCue[] {
  const safeDuration = Math.max(250, Math.round(totalDurationMs));
  const acousticStart = Math.max(0, Math.min(safeDuration - 200, Math.round(firstSpeechMs)));
  const acousticEnd = Math.max(
    acousticStart + 200,
    Math.min(safeDuration, Math.round(lastSpeechMs))
  );

  const parsed = rawCues
    .map((c) => {
      const startMs = parseSrtTimestampToMs(c.startTime) ?? parseSrtTimestampToMs(c.startMs);
      const endMs = parseSrtTimestampToMs(c.endTime) ?? parseSrtTimestampToMs(c.endMs);
      const text = typeof c.text === 'string' ? c.text.replace(/\s+/g, ' ').trim() : '';
      return {
        startMs: startMs ?? -1,
        endMs: endMs ?? -1,
        text,
        rawWords: c.words,
      };
    })
    .filter((c) => c.text.length > 0 && c.startMs >= 0 && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (parsed.length === 0) {
    return [];
  }

  // Eliminate linear time drift or overshooting against the decoded Web Audio boundaries
  let shiftFn = (ms: number) => ms;
  let driftCorrected = parsed;
  if (parsed.length >= 2) {
    const modelStart = parsed[0].startMs;
    const modelEnd = parsed[parsed.length - 1].endMs;
    const modelSpan = modelEnd - modelStart;
    const acousticSpan = acousticEnd - acousticStart;

    const hasBoundaryDrift =
      modelEnd > safeDuration ||
      Math.abs(modelEnd - acousticEnd) > Math.max(450, acousticSpan * 0.045) ||
      Math.abs(modelStart - acousticStart) > 250;

    if (hasBoundaryDrift && modelSpan > 0 && acousticSpan > 0) {
      shiftFn = (ms: number) => acousticStart + ((ms - modelStart) / modelSpan) * acousticSpan;
      driftCorrected = parsed.map((item) => ({
        startMs: shiftFn(item.startMs),
        endMs: shiftFn(item.endMs),
        text: item.text,
        rawWords: item.rawWords,
      }));
    }
  }

  // Preserve real word-level timestamps when available; only split overly long cues without real word arrays
  const normalized: AlignedSubtitleCue[] = [];
  let cursor = acousticStart;

  for (let i = 0; i < driftCorrected.length; i += 1) {
    const srcCue = driftCorrected[i];
    const remaining = driftCorrected.length - i;
    const minSlot = 120;
    const latestAllowedStart = Math.max(cursor, safeDuration - remaining * minSlot);

    const cueStartMs = Math.max(
      cursor,
      Math.min(latestAllowedStart, Math.round(srcCue.startMs))
    );
    let cueEndMs = Math.max(
      cueStartMs + minSlot,
      Math.min(safeDuration, Math.round(srcCue.endMs))
    );
    if (i === driftCorrected.length - 1 && cueEndMs > safeDuration) {
      cueEndMs = safeDuration;
    }

    const realWords = parseRawWordTimings(srcCue.rawWords, cueStartMs, cueEndMs, shiftFn);

    if (realWords && realWords.length > 0) {
      normalized.push({
        index: normalized.length + 1,
        startMs: cueStartMs,
        endMs: cueEndMs,
        text: srcCue.text,
        words: realWords,
      });
      cursor = cueEndMs;
    } else {
      const shortPhrases = splitCueIntoShortPhrases({
        startMs: cueStartMs,
        endMs: cueEndMs,
        text: srcCue.text,
      });
      for (const phrase of shortPhrases) {
        const pStart = Math.max(cursor, Math.min(safeDuration - 60, Math.round(phrase.startMs)));
        const pEnd = Math.max(pStart + 60, Math.min(safeDuration, Math.round(phrase.endMs)));
        if (pStart < pEnd) {
          normalized.push({
            index: normalized.length + 1,
            startMs: pStart,
            endMs: pEnd,
            text: phrase.text,
          });
          cursor = pEnd;
        }
      }
    }
  }

  return normalized;
}

export function buildProportionalFallbackCues(
  script: string,
  totalDurationMs: number,
  speechIntervals: SpeechWindowInput[],
  firstSpeechMs = 0,
  lastSpeechMs = totalDurationMs
): AlignedSubtitleCue[] {
  const words = script.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 4) {
    chunks.push(words.slice(i, i + 4).join(' '));
  }

  const activeStart =
    speechIntervals.length > 0 ? Math.max(firstSpeechMs, speechIntervals[0].startMs) : firstSpeechMs;
  const activeEnd = Math.min(
    totalDurationMs,
    speechIntervals.length > 0
      ? Math.max(lastSpeechMs, speechIntervals[speechIntervals.length - 1].endMs)
      : lastSpeechMs
  );

  const span = Math.max(300, activeEnd - activeStart);
  const totalChars = chunks.reduce((sum, line) => sum + Math.max(1, line.length), 0);

  let cursor = activeStart;
  return chunks.map((line, idx) => {
    const isLast = idx === chunks.length - 1;
    const ratio = Math.max(1, line.length) / totalChars;
    const dur = isLast ? activeEnd - cursor : Math.max(250, Math.round(span * ratio));
    const startMs = cursor;
    const endMs = Math.min(totalDurationMs, Math.max(startMs + 150, startMs + dur));
    cursor = endMs;
    return {
      index: idx + 1,
      startMs,
      endMs,
      text: line,
    };
  });
}

export function buildAudioSyncedSrtPrompt(params: {
  script: string;
  exactDurationMs: number;
  exactDurationSec: number;
  firstSpeechMs: number;
  lastSpeechMs: number;
  speechIntervals: SpeechWindowInput[];
}): string {
  const {
    script,
    exactDurationMs,
    exactDurationSec,
    firstSpeechMs,
    lastSpeechMs,
    speechIntervals,
  } = params;

  const exactDurationSrt = formatSrtTimecode(exactDurationMs);
  const firstSpeechSrt = formatSrtTimecode(firstSpeechMs);
  const lastSpeechSrt = formatSrtTimecode(lastSpeechMs);

  const intervalSummary = speechIntervals
    .slice(0, 120)
    .map(
      (iv) =>
        `[${formatSrtTimecode(iv.startMs)} (${iv.startMs}ms) -> ${formatSrtTimecode(
          iv.endMs
        )} (${iv.endMs}ms)]`
    )
    .join(', ');

  return `You are an expert Bengali audio-to-SRT forced-alignment engine.
Listen carefully to the attached Bengali audio file from start to finish and align subtitles to the spoken voice with zero timing drift.

Verified Audio Timeline (measured via Web Audio API AudioContext.decodeAudioData):
- EXACT Total Audio Duration: ${exactDurationSec.toFixed(3)} seconds (${exactDurationMs} ms / ${exactDurationSrt})
- Exact Speech Onset (first audible spoken syllable): ${firstSpeechSrt} (${firstSpeechMs} ms)
- Exact Final Speech End: ${lastSpeechSrt} (${lastSpeechMs} ms)
- Detected Acoustic Voice Windows & Pause Boundaries: ${
    intervalSummary || `[${firstSpeechSrt} -> ${lastSpeechSrt}]`
  }

Strict Timing & Formatting Rules:
1. Listen closely to the audio waveform pauses, breaths, and speech rhythm so each caption AND each word matches the exact spoken syllables.
2. Break the Bengali narration into short, natural 3-to-5-word Bengali phrases (strictly 3 to 5 words per subtitle block whenever possible; NEVER long sentences or paragraphs).
3. Anchor every word's spelling 100% to the Original Shuddho Bangla Script below—zero Bengali spelling mistakes, zero paraphrasing, zero omitted words.
4. For every cue, include its exact word-level "words" array with each spoken word's exact startTime and endTime (HH:MM:SS,mmm) so playback renders strictly currently spoken words with zero early or late bleed.
5. The VERY FIRST caption MUST begin at the exact millisecond speech starts (${firstSpeechSrt}).
6. The VERY LAST caption MUST end precisely at or before the exact total audio duration (${lastSpeechSrt}, strictly <= ${exactDurationSrt}).
7. Output strict valid SRT timestamps formatted as HH:MM:SS,mmm (e.g. 00:00:01,240) for both startTime and endTime.
8. Maintain strict chronological order with ZERO overlap (next cue/word startTime >= previous cue/word endTime) and leave silent gaps during real speaker pauses so there is zero progressive timing drift.

Original Shuddho Bangla Script (exact Bengali text to align):
"""
${script}
"""`;
}
