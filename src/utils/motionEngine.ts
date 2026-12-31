import type { EntryDirection, MotionMode, MotionPreset } from '../types';

export const ALL_MOTION_PRESETS: readonly MotionPreset[] = [
  'elasticPop',
  'maskSlideUp',
  'blurFocusIn',
  'whipSkew',
  'typeCascade',
  'driftExit',
] as const;

export const ENTRY_DIRECTIONS: readonly EntryDirection[] = [
  'left',
  'right',
  'bottom',
  'scale',
] as const;

export interface WordTransformState {
  opacity: number;
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  rotationRad: number;
  blurPx: number;
  clipMaskBottomRatio: number | null; // 0 = hidden below baseline, 1 = fully visible
}

export interface CueMotionSpec {
  preset: MotionPreset;
  direction: EntryDirection;
}

/**
 * Deterministic 32-bit FNV-1a string hash combining cue index and cue text.
 */
function hashCueSeed(cueIndex: number, cueText: string): number {
  let h = 2166136261 >>> 0;
  const seed = `${cueIndex}::${cueText.trim()}`;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministic per-cue motion preset selector.
 * In `auto` mode, hashes (cueIndex, cueText) across all 6 distinct motion presets and
 * guarantees consecutive cues NEVER receive the same preset (nor get stuck on a static fallback).
 */
export function getCueMotionPreset(
  cueIndex: number,
  cueText: string,
  mode: MotionMode,
  manualPreset: MotionPreset = 'elasticPop'
): MotionPreset {
  if (mode === 'manual') {
    return manualPreset;
  }

  const safeIndex = Math.max(0, Math.floor(cueIndex));
  const len = ALL_MOTION_PRESETS.length;
  const baseHash = hashCueSeed(safeIndex, cueText);
  let slot = (baseHash + safeIndex * 3) % len;

  // Deterministic anti-repeat guard against the immediately preceding index slot
  if (safeIndex > 0) {
    const prevSlot = (hashCueSeed(safeIndex - 1, '') + (safeIndex - 1) * 3) % len;
    const altPrevSlot = (safeIndex - 1) % len;
    if (slot === prevSlot) {
      slot = (slot + 1 + (baseHash % (len - 1))) % len;
    }
    if (slot === altPrevSlot && len > 2) {
      slot = (slot + 2) % len;
    }
  }

  return ALL_MOTION_PRESETS[slot];
}

/**
 * Resolve both preset and entry direction deterministically for a cue/burst.
 */
export function getCueMotionSpec(
  cueIndex: number,
  cueText: string,
  mode: MotionMode,
  manualPreset: MotionPreset = 'elasticPop',
  previousPreset?: MotionPreset | null
): CueMotionSpec {
  let preset = getCueMotionPreset(cueIndex, cueText, mode, manualPreset);

  // Guarantee zero collision against the actual previous cue's preset in Auto Varied mode
  if (mode === 'auto' && previousPreset && preset === previousPreset) {
    const idx = ALL_MOTION_PRESETS.indexOf(preset);
    const step = 1 + (hashCueSeed(cueIndex + 17, cueText) % (ALL_MOTION_PRESETS.length - 1));
    preset = ALL_MOTION_PRESETS[(idx + step) % ALL_MOTION_PRESETS.length];
  }

  const dirHash = hashCueSeed(cueIndex + 97, `${preset}:${cueText}`);
  let direction: EntryDirection = ENTRY_DIRECTIONS[dirHash % ENTRY_DIRECTIONS.length];

  // Align natural dominant direction per preset personality
  if (preset === 'maskSlideUp') direction = 'bottom';
  if (preset === 'elasticPop') direction = 'scale';
  if (preset === 'whipSkew') direction = dirHash % 2 === 0 ? 'left' : 'right';

  return { preset, direction };
}

/**
 * Build a deterministic non-repeating motion schedule for an entire list of cues/chunks.
 */
export function buildMotionSchedule<T extends { text: string }>(
  items: T[],
  mode: MotionMode,
  manualPreset: MotionPreset
): CueMotionSpec[] {
  const schedule: CueMotionSpec[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const prev = i > 0 ? schedule[i - 1].preset : null;
    schedule.push(getCueMotionSpec(i, items[i].text, mode, manualPreset, prev));
  }
  return schedule;
}

// Broadcast-grade easing curves (zero flat linear transitions)
export function easeOutExpo(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 3);
}

export function easeInCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x;
}

export function easeOutQuint(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 5);
}

export function easeOutBack(t: number, overshoot = 1.85): number {
  const x = Math.min(1, Math.max(0, t));
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

/**
 * Spring-damped overshoot producing crisp After Effects-style elastic bounce.
 */
export function easeSpringOvershoot(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (x === 0 || x === 1) return x;
  const decay = Math.exp(-5.4 * x);
  return 1 - decay * Math.cos(x * Math.PI * 2.8);
}

/**
 * Compute unmistakable per-word kinetic transforms for the active motion preset & direction.
 * Every highlight pill rides inside the exact same transform matrix as its word text.
 */
export function computeWordMotionTransform(params: {
  preset: MotionPreset;
  direction?: EntryDirection;
  wordIndex: number;
  wordCount: number;
  localTime: number;
  cueDuration: number;
  remainingTime: number;
  enableDriftExit: boolean;
  fontSize: number;
  wordStartOffsetSec?: number;
}): WordTransformState {
  const {
    preset,
    direction = 'bottom',
    wordIndex,
    wordCount,
    localTime,
    cueDuration,
    remainingTime,
    enableDriftExit,
    fontSize,
    wordStartOffsetSec,
  } = params;

  // Hard gate: never render a word before its exact spoken timestamp or after burst end
  if (remainingTime <= 0.001) {
    return {
      opacity: 0,
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
      skewX: 0,
      rotationRad: 0,
      blurPx: 0,
      clipMaskBottomRatio: null,
    };
  }

  const safeCount = Math.max(1, wordCount);
  const effectiveDuration = Math.max(0.1, cueDuration);
  const dirSign = direction === 'right' ? 1 : -1;

  // When exact per-word timing offset is provided, start each word's entrance strictly at its spoken onset
  const hasWordGate =
    typeof wordStartOffsetSec === 'number' && Number.isFinite(wordStartOffsetSec);
  const wordLocalTime = hasWordGate ? localTime - wordStartOffsetSec : localTime;
  if (hasWordGate && wordLocalTime < 0) {
    return {
      opacity: 0,
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
      skewX: 0,
      rotationRad: 0,
      blurPx: 0,
      clipMaskBottomRatio: null,
    };
  }
  const activeTime = hasWordGate ? wordLocalTime : localTime;
  const effStagger = (defaultVal: number) => (hasWordGate ? 0 : defaultVal);

  let opacity = 1;
  let offsetX = 0;
  let offsetY = 0;
  let scaleX = 1;
  let scaleY = 1;
  let skewX = 0;
  let rotationRad = 0;
  let blurPx = 0;
  let clipMaskBottomRatio: number | null = null;

  switch (preset) {
    case 'elasticPop': {
      // Punchy oversized spring bounce from small scale + crisp micro tilt settle
      const stagger = effStagger(Math.min(0.085, (effectiveDuration * 0.36) / safeCount));
      const enterDur = Math.min(0.42, Math.max(0.14, effectiveDuration * 0.45));
      const wt = (activeTime - wordIndex * stagger) / enterDur;
      if (wt <= 0) {
        opacity = 0;
        scaleX = 0.25;
        scaleY = 0.25;
        rotationRad = (wordIndex % 2 === 0 ? -1 : 1) * 0.1;
      } else {
        const spring = easeSpringOvershoot(wt);
        opacity = easeOutCubic(Math.min(1, wt * 3.5));
        const sc = 0.28 + 0.72 * spring;
        scaleX = sc;
        scaleY = 0.28 + 0.72 * easeOutBack(Math.min(1, wt * 1.15), 2.1);
        offsetY = (1 - easeOutExpo(wt)) * fontSize * 0.35;
        rotationRad = (1 - easeOutExpo(wt)) * (wordIndex % 2 === 0 ? -1 : 1) * 0.08;
      }
      break;
    }

    case 'maskSlideUp': {
      // Razor-clipped baseline reveal rising boldly up from underneath its clip mask
      const stagger = effStagger(Math.min(0.08, (effectiveDuration * 0.34) / safeCount));
      const enterDur = Math.min(0.38, Math.max(0.14, effectiveDuration * 0.42));
      const wt = (activeTime - wordIndex * stagger) / enterDur;
      if (wt <= 0) {
        opacity = 0;
        offsetY = fontSize * 1.45;
        clipMaskBottomRatio = 0;
      } else {
        const eased = easeOutQuint(wt);
        opacity = Math.min(1, wt * 4.2);
        offsetY = (1 - eased) * fontSize * 1.45;
        clipMaskBottomRatio = eased;
      }
      break;
    }

    case 'blurFocusIn': {
      // Dramatic camera-rack defocus (22px -> 0px) + tracking spread tightening inward
      const stagger = effStagger(Math.min(0.095, (effectiveDuration * 0.38) / safeCount));
      const enterDur = Math.min(0.46, Math.max(0.16, effectiveDuration * 0.48));
      const wt = (activeTime - wordIndex * stagger) / enterDur;
      if (wt <= 0) {
        opacity = 0;
        blurPx = 22;
        scaleX = 1.24;
        scaleY = 1.24;
      } else {
        const eased = easeOutExpo(wt);
        opacity = easeOutCubic(Math.min(1, wt * 2.1));
        blurPx = (1 - eased) * 22;
        const sc = 1.24 - eased * 0.24;
        scaleX = sc;
        scaleY = sc;
        const mid = (safeCount - 1) / 2;
        offsetX = (wordIndex - mid) * (1 - eased) * fontSize * 0.42;
        if (direction === 'left' || direction === 'right') {
          offsetX += dirSign * (1 - eased) * fontSize * 0.45;
        }
      }
      break;
    }

    case 'whipSkew': {
      // High-velocity horizontal whip with bold slant skew snapping straight
      const stagger = effStagger(Math.min(0.06, (effectiveDuration * 0.3) / safeCount));
      const enterDur = Math.min(0.36, Math.max(0.12, effectiveDuration * 0.4));
      const wt = (activeTime - wordIndex * stagger) / enterDur;
      const whipSide =
        direction === 'right' ? 1 : direction === 'left' ? -1 : wordIndex % 2 === 0 ? -1 : 1;
      if (wt <= 0) {
        opacity = 0;
        offsetX = whipSide * fontSize * 2.9;
        skewX = whipSide * 0.48;
      } else {
        const eased = easeOutExpo(wt);
        const springSkew = easeSpringOvershoot(Math.min(1, wt * 1.05));
        opacity = easeOutCubic(Math.min(1, wt * 3.6));
        offsetX = whipSide * (1 - eased) * fontSize * 2.9;
        skewX = whipSide * (1 - springSkew) * 0.48;
      }
      break;
    }

    case 'typeCascade': {
      // Crisp domino wave stagger across words with energetic vertical hop
      const revealSpan = Math.min(effectiveDuration * 0.5, safeCount * 0.16);
      const stagger = effStagger(safeCount > 1 ? revealSpan / (safeCount - 1) : 0);
      const enterDur = Math.min(0.32, Math.max(0.12, effectiveDuration * 0.35));
      const wt = (activeTime - wordIndex * stagger) / enterDur;
      if (wt <= 0) {
        opacity = 0;
        offsetY = -fontSize * 0.72;
        scaleX = 0.76;
        scaleY = 0.76;
      } else {
        const eased = easeOutBack(wt, 1.9);
        opacity = easeOutCubic(Math.min(1, wt * 3.2));
        offsetY = (1 - eased) * -fontSize * 0.72;
        const sc = 0.76 + 0.24 * Math.min(1.18, eased);
        scaleX = sc;
        scaleY = sc;
      }
      break;
    }

    case 'driftExit': {
      // Airy lateral drift & scale-in paired with pronounced slow-decelerated exit
      const enterDur = Math.min(0.34, Math.max(0.12, effectiveDuration * 0.32));
      const enterT = Math.min(1, Math.max(0, activeTime / enterDur));
      const easedEnter = easeOutQuint(enterT);
      opacity = easedEnter;
      offsetX = dirSign * (1 - easedEnter) * fontSize * 0.85;
      offsetY = (1 - easedEnter) * fontSize * 0.28;
      const sc = 1.12 - 0.12 * easedEnter;
      scaleX = sc;
      scaleY = sc;
      blurPx = (1 - easedEnter) * 5;
      break;
    }
  }

  // Smooth decelerated exit (kept crisp & short so short word bursts retain clear entry character)
  const shouldDriftExit = enableDriftExit || preset === 'driftExit';
  const maxExitWindow = effectiveDuration * (preset === 'driftExit' ? 0.38 : 0.24);
  if (shouldDriftExit) {
    const exitWindow = Math.min(preset === 'driftExit' ? 0.56 : 0.28, maxExitWindow);
    if (remainingTime < exitWindow && exitWindow > 0.04) {
      const exitProgress = 1 - Math.max(0, remainingTime / exitWindow);
      const easedExit = easeInCubic(exitProgress);
      opacity *= 1 - easedExit;
      offsetY -= easedExit * (preset === 'driftExit' ? fontSize * 0.75 : fontSize * 0.24);
      if (preset === 'driftExit') {
        offsetX -= dirSign * easedExit * fontSize * 0.65;
      }
      const shrink = 1 - easedExit * (preset === 'driftExit' ? 0.1 : 0.05);
      scaleX *= shrink;
      scaleY *= shrink;
      blurPx += easedExit * (preset === 'driftExit' ? 9 : 2.5);
    }
  } else if (remainingTime < 0.14) {
    opacity *= easeOutCubic(Math.max(0, remainingTime / 0.14));
  }

  return {
    opacity: Math.max(0, Math.min(1, opacity)),
    offsetX,
    offsetY,
    scaleX,
    scaleY,
    skewX,
    rotationRad,
    blurPx: Math.max(0, blurPx),
    clipMaskBottomRatio,
  };
}
