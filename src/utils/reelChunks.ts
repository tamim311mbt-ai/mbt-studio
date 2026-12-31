import type {
  MotionMode,
  MotionPreset,
  SubtitleCue,
  TextSpan,
  WordsPerChunk,
} from '../types';
import { buildMotionSchedule, type CueMotionSpec } from './motionEngine';

const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u;

export interface ReelBurstChunk {
  id: string;
  cueIndex: number;
  cueId: string;
  chunkIndex: number;
  totalChunksInCue: number;
  startSec: number;
  endSec: number;
  words: TextSpan[];
  text: string;
  motion: CueMotionSpec;
}

function filterSpeakableWords(words: TextSpan[]): TextSpan[] {
  return words.filter((word) => LETTER_OR_NUMBER_RE.test(word.text));
}

function estimateWordWeight(word: string): number {
  return Math.max(1.5, Math.min(9, word.length * 0.65 + 1.2));
}

/**
 * Slice all parsed subtitle cues into dynamic word bursts of size `wordsPerChunk`.
 * - `'auto'` keeps each cue intact as a single chunk.
 * - `1..6` splits cues into sequential chunks of that size (skipping punctuation-only tokens)
 *   and distributes each cue's [startSec, endSec] proportionally across its chunks.
 * - Assigns a deterministic, non-repeating motion preset + entry direction to every consecutive burst.
 */
export function buildReelBursts(
  cues: SubtitleCue[],
  wordsPerChunk: WordsPerChunk,
  motionMode: MotionMode,
  manualPreset: MotionPreset
): ReelBurstChunk[] {
  const rawChunks: Array<{
    id: string;
    cueIndex: number;
    cueId: string;
    chunkIndex: number;
    totalChunksInCue: number;
    startSec: number;
    endSec: number;
    words: TextSpan[];
    text: string;
  }> = [];

  cues.forEach((cue, cueIdx) => {
    const cleanWords = filterSpeakableWords(cue.words);
    if (cleanWords.length === 0) return;

    const cueStart = Math.max(0, cue.startSec);
    const cueEnd = cue.endSec > cueStart ? cue.endSec : cueStart + 2.4;
    const cueDuration = cueEnd - cueStart;

    if (wordsPerChunk === 'auto' || cleanWords.length <= wordsPerChunk) {
      rawChunks.push({
        id: `${cue.id}-chunk-0`,
        cueIndex: cueIdx,
        cueId: cue.id,
        chunkIndex: 0,
        totalChunksInCue: 1,
        startSec: cueStart,
        endSec: cueEnd,
        words: cleanWords,
        text: cleanWords.map((w) => w.text).join(' '),
      });
      return;
    }

    const groups: TextSpan[][] = [];
    for (let i = 0; i < cleanWords.length; i += wordsPerChunk) {
      groups.push(cleanWords.slice(i, i + wordsPerChunk));
    }

    // Distribute cue time proportionally to word weight inside each chunk
    const weights = groups.map((group) =>
      group.reduce((sum, w) => sum + estimateWordWeight(w.text), 0)
    );
    const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

    let cursorSec = cueStart;
    groups.forEach((group, groupIdx) => {
      const share = (weights[groupIdx] / totalWeight) * cueDuration;
      const chunkStart = cursorSec;
      const chunkEnd = groupIdx === groups.length - 1 ? cueEnd : cursorSec + share;
      cursorSec = chunkEnd;

      rawChunks.push({
        id: `${cue.id}-chunk-${groupIdx}`,
        cueIndex: cueIdx,
        cueId: cue.id,
        chunkIndex: groupIdx,
        totalChunksInCue: groups.length,
        startSec: chunkStart,
        endSec: Math.max(chunkStart + 0.15, chunkEnd),
        words: group,
        text: group.map((w) => w.text).join(' '),
      });
    });
  });

  const schedule = buildMotionSchedule(rawChunks, motionMode, manualPreset);
  return rawChunks.map((chunk, idx) => ({
    ...chunk,
    motion: schedule[idx],
  }));
}

export function findActiveBurst(
  bursts: ReelBurstChunk[],
  effectiveTime: number
): ReelBurstChunk | null {
  for (let i = 0; i < bursts.length; i += 1) {
    const burst = bursts[i];
    if (effectiveTime >= burst.startSec && effectiveTime <= burst.endSec) {
      return burst;
    }
  }
  return null;
}
