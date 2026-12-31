import type {
  AlignedSubtitleCue,
  MotionMode,
  MotionPreset,
  SubtitleCue,
  TextSpan,
  WordTiming,
  WordsPerChunk,
} from '../types';
import { buildMotionSchedule, type CueMotionSpec } from './motionEngine';

const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u;
const BENGALI_VIRAMA_RE = /\u09CD/g;
const BENGALI_VOWEL_SIGN_RE = /[\u09BE-\u09CC\u09D7]/g;
const HARD_PUNCT_BREAK_RE = /[।?!—–;…]+["'”’)\]]*$/;
const SOFT_PUNCT_BREAK_RE = /[,:]+["'”’)\]]*$/;
const PAUSE_SPLIT_THRESHOLD_SEC = 0.35;

export interface ReelBurstChunk {
  id: string;
  cueIndex: number;
  cueId: string;
  chunkIndex: number;
  totalChunksInCue: number;
  startSec: number;
  endSec: number;
  words: TextSpan[];
  wordTimings: WordTiming[];
  text: string;
  motion: CueMotionSpec;
}

function filterSpeakableWords(words: TextSpan[]): TextSpan[] {
  return words.filter((word) => LETTER_OR_NUMBER_RE.test(word.text));
}

function normalizeTokenKey(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

/**
 * Compute spoken-duration weight using character length, Bengali conjuncts,
 * Bengali vowel signs, and trailing punctuation pause weights.
 */
function estimateWordSpeechWeight(word: string): number {
  const clean = word.replace(/[==*]/g, '').trim();
  const baseLen = Array.from(clean.replace(/[^\p{L}\p{N}]/gu, '')).length;
  const conjunctCount = clean.match(BENGALI_VIRAMA_RE)?.length ?? 0;
  const vowelSignCount = clean.match(BENGALI_VOWEL_SIGN_RE)?.length ?? 0;

  let weight = Math.max(1.2, baseLen * 0.56 + 0.9);
  weight += conjunctCount * 0.55;
  weight += vowelSignCount * 0.25;

  if (HARD_PUNCT_BREAK_RE.test(clean)) {
    weight += 1.35;
  } else if (SOFT_PUNCT_BREAK_RE.test(clean)) {
    weight += 0.85;
  }

  return weight;
}

/**
 * Build exact per-word start/end seconds inside a cue:
 * 1) Use real API word-level timestamps whenever alignedCue.words exists.
 * 2) Otherwise distribute [cueStart, cueEnd] strictly by Bengali conjunct/vowel + punctuation weights.
 */
function resolveCueWordTimings(
  cleanWords: TextSpan[],
  cueStart: number,
  cueEnd: number,
  apiWords?: WordTiming[]
): WordTiming[] {
  const safeSpan = Math.max(0.02, cueEnd - cueStart);

  if (apiWords && apiWords.length > 0) {
    // Direct 1:1 count match or aligned fallback matching by token sequence
    if (apiWords.length === cleanWords.length) {
      let cursor = cueStart;
      return cleanWords.map((w, idx) => {
        const aw = apiWords[idx];
        const startSec = Math.max(cursor, Math.min(cueEnd, aw.startSec));
        const endSec = Math.max(startSec, Math.min(cueEnd, aw.endSec));
        cursor = endSec;
        return { text: w.text, startSec, endSec };
      });
    }

    // Attempt sequential fuzzy token match inside the same cue
    const matched: WordTiming[] = [];
    let apiCursor = 0;
    let timeCursor = cueStart;
    let allMatched = true;

    for (let i = 0; i < cleanWords.length; i += 1) {
      const targetKey = normalizeTokenKey(cleanWords[i].text);
      let foundIdx = -1;
      for (let j = apiCursor; j < Math.min(apiWords.length, apiCursor + 3); j += 1) {
        if (normalizeTokenKey(apiWords[j].text) === targetKey) {
          foundIdx = j;
          break;
        }
      }
      if (foundIdx === -1) {
        allMatched = false;
        break;
      }
      const aw = apiWords[foundIdx];
      const startSec = Math.max(timeCursor, Math.min(cueEnd, aw.startSec));
      const endSec = Math.max(startSec, Math.min(cueEnd, aw.endSec));
      matched.push({ text: cleanWords[i].text, startSec, endSec });
      timeCursor = endSec;
      apiCursor = foundIdx + 1;
    }

    if (allMatched && matched.length === cleanWords.length) {
      return matched;
    }
  }

  // Fallback: weighted distribution strictly bounded to [cueStart, cueEnd]
  const weights = cleanWords.map((w) => estimateWordSpeechWeight(w.text));
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

  let cursor = cueStart;
  return cleanWords.map((w, idx) => {
    const share = (weights[idx] / totalWeight) * safeSpan;
    const startSec = cursor;
    const endSec = idx === cleanWords.length - 1 ? cueEnd : Math.min(cueEnd, cursor + share);
    cursor = endSec;
    return { text: w.text, startSec, endSec };
  });
}

/**
 * Extract real API word-level timings mapped to cue indices (preserving exact API seconds).
 */
function buildApiCueWordTimingsMap(
  alignedCues: AlignedSubtitleCue[] | undefined,
  maxDurationSec: number | undefined
): WordTiming[][] {
  if (!alignedCues || alignedCues.length === 0) return [];
  const cap = maxDurationSec && maxDurationSec > 0 ? maxDurationSec : Number.POSITIVE_INFINITY;

  return alignedCues.map((cue) => {
    if (!cue.words || cue.words.length === 0) return [];
    return cue.words
      .map((w) => ({
        text: w.text,
        startSec: Math.max(0, Math.min(cap, w.startMs / 1000)),
        endSec: Math.max(0, Math.min(cap, w.endMs / 1000)),
      }))
      .filter((w) => w.endSec > w.startSec);
  });
}

/**
 * Slice parsed subtitle cues into strictly synchronized word bursts:
 * - Uses real API word timestamps first; falls back to Bengali conjunct/vowel + punctuation weights.
 * - Clamps strictly to decoded `actualAudioDurationSec` so no cue/word ever bleeds past the audio end.
 * - Splits chunks automatically on `wordsPerChunk`, punctuation pauses (`।`, `,`, `?`, `!`, `—`),
 *   or silences longer than `~350ms` so words never stretch across pauses.
 * - Assigns deterministic non-repeating motion presets & directions across consecutive bursts.
 */
export function buildReelBursts(
  cues: SubtitleCue[],
  wordsPerChunk: WordsPerChunk,
  motionMode: MotionMode,
  manualPreset: MotionPreset,
  alignedCues?: AlignedSubtitleCue[],
  actualAudioDurationSec?: number
): ReelBurstChunk[] {
  const hasRealAudioCap =
    typeof actualAudioDurationSec === 'number' &&
    Number.isFinite(actualAudioDurationSec) &&
    actualAudioDurationSec > 0;
  const maxDur = hasRealAudioCap ? actualAudioDurationSec : Number.POSITIVE_INFINITY;

  const apiWordsByCue = buildApiCueWordTimingsMap(alignedCues, hasRealAudioCap ? maxDur : undefined);

  const rawChunks: Array<{
    id: string;
    cueIndex: number;
    cueId: string;
    chunkIndex: number;
    totalChunksInCue: number;
    startSec: number;
    endSec: number;
    words: TextSpan[];
    wordTimings: WordTiming[];
    text: string;
  }> = [];

  cues.forEach((cue, cueIdx) => {
    const cleanWords = filterSpeakableWords(cue.words);
    if (cleanWords.length === 0) return;

    const cueStart = Math.max(0, Math.min(maxDur, cue.startSec));
    const fallbackEnd = hasRealAudioCap ? Math.min(maxDur, cueStart + 2.4) : cueStart + 2.4;
    const rawEnd = cue.endSec > cueStart ? cue.endSec : fallbackEnd;
    const cueEnd = Math.min(maxDur, rawEnd);
    if (cueEnd <= cueStart + 0.01) return;

    const wordTimings = resolveCueWordTimings(
      cleanWords,
      cueStart,
      cueEnd,
      apiWordsByCue[cueIdx]
    );

    // Determine grouping rules: split on wordsPerChunk, punctuation, or gaps > 350ms
    const groups: Array<{ words: TextSpan[]; timings: WordTiming[] }> = [];
    let currentWords: TextSpan[] = [];
    let currentTimings: WordTiming[] = [];

    const flushGroup = () => {
      if (currentWords.length === 0) return;
      groups.push({ words: currentWords, timings: currentTimings });
      currentWords = [];
      currentTimings = [];
    };

    const chunkLimit = wordsPerChunk === 'auto' ? Number.POSITIVE_INFINITY : wordsPerChunk;

    for (let i = 0; i < cleanWords.length; i += 1) {
      const word = cleanWords[i];
      const timing = wordTimings[i];
      const prevTiming = currentTimings[currentTimings.length - 1];
      const prevWord = currentWords[currentWords.length - 1];

      // Split if inter-word silence exceeds ~350ms
      if (prevTiming && timing.startSec - prevTiming.endSec > PAUSE_SPLIT_THRESHOLD_SEC) {
        flushGroup();
      }
      // Split when reaching configured wordsPerChunk limit
      if (currentWords.length >= chunkLimit) {
        flushGroup();
      }
      // Split after previous word if it carried strong pause punctuation
      if (prevWord) {
        const cleanPrev = prevWord.text.replace(/[==*]/g, '').trim();
        if (HARD_PUNCT_BREAK_RE.test(cleanPrev)) {
          flushGroup();
        } else if (
          wordsPerChunk !== 'auto' &&
          SOFT_PUNCT_BREAK_RE.test(cleanPrev) &&
          currentWords.length >= 2
        ) {
          flushGroup();
        }
      }

      currentWords.push(word);
      currentTimings.push(timing);
    }
    flushGroup();

    groups.forEach((group, groupIdx) => {
      const startSec = group.timings[0]?.startSec ?? cueStart;
      const endSec = group.timings[group.timings.length - 1]?.endSec ?? cueEnd;
      if (endSec <= startSec + 0.01) return;

      rawChunks.push({
        id: `${cue.id}-chunk-${groupIdx}`,
        cueIndex: cueIdx,
        cueId: cue.id,
        chunkIndex: groupIdx,
        totalChunksInCue: groups.length,
        startSec,
        endSec,
        words: group.words,
        wordTimings: group.timings,
        text: group.words.map((w) => w.text).join(' '),
      });
    });
  });

  // Guarantee zero overlap between consecutive bursts strictly
  for (let i = 0; i < rawChunks.length - 1; i += 1) {
    if (rawChunks[i].endSec > rawChunks[i + 1].startSec) {
      const clampedEnd = rawChunks[i + 1].startSec;
      rawChunks[i].endSec = clampedEnd;
      rawChunks[i].wordTimings = rawChunks[i].wordTimings
        .map((wt) => ({
          ...wt,
          startSec: Math.min(wt.startSec, clampedEnd),
          endSec: Math.min(wt.endSec, clampedEnd),
        }))
        .filter((wt) => wt.endSec > wt.startSec);
    }
  }

  const validChunks = rawChunks.filter((c) => c.endSec > c.startSec + 0.01);
  const schedule = buildMotionSchedule(validChunks, motionMode, manualPreset);

  return validChunks.map((chunk, idx) => ({
    ...chunk,
    motion: schedule[idx],
  }));
}

/**
 * Strict half-open active-chunk lookup: `chunk.startSec <= effectiveTime < chunk.endSec`.
 * Never shows upcoming words early and never lingers past `endSec` during silences/pauses.
 */
export function findActiveBurst(
  bursts: ReelBurstChunk[],
  effectiveTime: number
): ReelBurstChunk | null {
  for (let i = 0; i < bursts.length; i += 1) {
    const burst = bursts[i];
    if (effectiveTime >= burst.startSec && effectiveTime < burst.endSec) {
      return burst;
    }
  }
  return null;
}
