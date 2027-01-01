import type {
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
 * Distribute [cueStart, cueEnd] across words strictly by Bengali conjunct/vowel + punctuation weights.
 */
function resolveCueWordTimings(
  cleanWords: TextSpan[],
  cueStart: number,
  cueEnd: number
): WordTiming[] {
  const safeSpan = Math.max(0.02, cueEnd - cueStart);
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
 * Slice normalized subtitle cues into synchronized word bursts:
 * - Distributes timing across Bengali conjuncts/vowels & punctuation cleanly inside [cueStart, cueEnd].
 * - Clamps strictly to uploaded `actualAudioDurationSec` (or uses `startSec + 4` fallback if end missing).
 * - Guarantees strictly chronological non-overlapping chunks across arbitrarily long audio files.
 */
export function buildReelBursts(
  cues: SubtitleCue[],
  wordsPerChunk: WordsPerChunk,
  motionMode: MotionMode,
  manualPreset: MotionPreset,
  actualAudioDurationSec?: number
): ReelBurstChunk[] {
  const hasRealAudioCap =
    typeof actualAudioDurationSec === 'number' &&
    Number.isFinite(actualAudioDurationSec) &&
    actualAudioDurationSec > 0;
  const maxDur = hasRealAudioCap ? actualAudioDurationSec : Number.POSITIVE_INFINITY;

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

    const cueStart = Math.max(0, Number(cue.startSec));
    if (!Number.isFinite(cueStart) || cueStart >= maxDur - 0.01) return;

    const fallbackEnd = hasRealAudioCap ? Math.min(maxDur, cueStart + 4.0) : cueStart + 4.0;
    const rawEnd = Number.isFinite(cue.endSec) && cue.endSec > cueStart ? cue.endSec : fallbackEnd;
    const cueEnd = Math.min(maxDur, rawEnd);
    if (cueEnd <= cueStart + 0.01) return;

    const wordTimings = resolveCueWordTimings(cleanWords, cueStart, cueEnd);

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

      if (prevTiming && timing.startSec - prevTiming.endSec > PAUSE_SPLIT_THRESHOLD_SEC) {
        flushGroup();
      }
      if (currentWords.length >= chunkLimit) {
        flushGroup();
      }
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

  rawChunks.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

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
 * Fast O(log N) binary-search active-chunk lookup: `chunk.startSec <= effectiveTime < chunk.endSec`.
 * Works reliably during long-audio seeks, scrubbing, and rapid playback.
 */
export function findActiveBurst(
  bursts: ReelBurstChunk[],
  effectiveTime: number
): ReelBurstChunk | null {
  if (!Number.isFinite(effectiveTime) || bursts.length === 0) return null;

  let lo = 0;
  let hi = bursts.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const burst = bursts[mid];
    if (effectiveTime < burst.startSec) {
      hi = mid - 1;
    } else if (effectiveTime >= burst.endSec) {
      lo = mid + 1;
    } else {
      return burst;
    }
  }
  return null;
}
