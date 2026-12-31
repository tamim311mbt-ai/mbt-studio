import type { MotionMode, MotionPreset } from '../types';

export const AUTO_CYCLE_PRESETS: readonly MotionPreset[] = [
  'elasticPop',
  'maskSlideUp',
  'blurFocusIn',
  'whipSkew',
  'typeCascade',
] as const;

export interface WordTransformState {
  opacity: number;
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  blurPx: number;
  clipMaskBottomRatio: number | null; // 0 = hidden, 1 = fully revealed from baseline
}

/**
 * Deterministic per-cue motion resolver so Auto Varied mode produces
 * identical choreography during playback, scrubbing, and MediaRecorder export.
 */
export function resolveCueMotionPreset(
  cueIndex: number,
  motionMode: MotionMode,
  manualPreset: MotionPreset
): MotionPreset {
  if (motionMode === 'manual') return manualPreset;
  const safeIndex = Math.max(0, Math.floor(cueIndex));
  return AUTO_CYCLE_PRESETS[safeIndex % AUTO_CYCLE_PRESETS.length];
}

// Broadcast-grade easing curves (no flat linear motion)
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

/**
 * Spring-damped overshoot curve producing crisp After Effects-style elastic settle.
 */
export function easeSpringOvershoot(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (x === 0 || x === 1) return x;
  const decay = Math.exp(-6.2 * x);
  return 1 - decay * Math.cos(x * Math.PI * 2.65);
}

/**
 * Compute per-word transform metrics for the active motion preset and optional driftExit.
 */
export function computeWordMotionTransform(params: {
  preset: MotionPreset;
  wordIndex: number;
  wordCount: number;
  localTime: number;
  cueDuration: number;
  remainingTime: number;
  enableDriftExit: boolean;
  fontSize: number;
}): WordTransformState {
  const {
    preset,
    wordIndex,
    wordCount,
    localTime,
    cueDuration,
    remainingTime,
    enableDriftExit,
    fontSize,
  } = params;

  const safeWordCount = Math.max(1, wordCount);
  let opacity = 1;
  let offsetX = 0;
  let offsetY = 0;
  let scaleX = 1;
  let scaleY = 1;
  let skewX = 0;
  let blurPx = 0;
  let clipMaskBottomRatio: number | null = null;

  switch (preset) {
    case 'elasticPop': {
      const stagger = Math.min(0.095, (cueDuration * 0.42) / safeWordCount);
      const wt = (localTime - wordIndex * stagger) / 0.56;
      if (wt <= 0) {
        opacity = 0;
        scaleX = 0.52;
        scaleY = 0.52;
        offsetY = fontSize * 0.24;
      } else {
        const spring = easeSpringOvershoot(wt);
        const fade = easeOutCubic(Math.min(1, wt * 2.6));
        opacity = fade;
        const sc = 0.56 + 0.44 * spring;
        scaleX = sc;
        scaleY = sc;
        offsetY = (1 - easeOutExpo(wt)) * fontSize * 0.26;
      }
      break;
    }

    case 'maskSlideUp': {
      const stagger = Math.min(0.085, (cueDuration * 0.4) / safeWordCount);
      const wt = (localTime - wordIndex * stagger) / 0.52;
      if (wt <= 0) {
        opacity = 0;
        offsetY = fontSize * 0.95;
        clipMaskBottomRatio = 0;
      } else {
        const eased = easeOutQuint(wt);
        opacity = Math.min(1, wt * 3.0);
        offsetY = (1 - eased) * fontSize * 0.95;
        clipMaskBottomRatio = Math.min(1, eased * 1.15);
      }
      break;
    }

    case 'blurFocusIn': {
      const stagger = Math.min(0.11, (cueDuration * 0.45) / safeWordCount);
      const wt = (localTime - wordIndex * stagger) / 0.62;
      if (wt <= 0) {
        opacity = 0;
        blurPx = 14;
        scaleX = 1.14;
        scaleY = 1.14;
      } else {
        const eased = easeOutExpo(wt);
        opacity = easeOutCubic(Math.min(1, wt * 1.7));
        blurPx = (1 - eased) * 14;
        const sc = 1.14 - eased * 0.14;
        scaleX = sc;
        scaleY = sc;
        // Subtle horizontal spread tightening toward center word position
        const mid = (safeWordCount - 1) / 2;
        offsetX = (wordIndex - mid) * (1 - eased) * fontSize * 0.22;
      }
      break;
    }

    case 'whipSkew': {
      const stagger = Math.min(0.065, (cueDuration * 0.34) / safeWordCount);
      const wt = (localTime - wordIndex * stagger) / 0.48;
      const direction = wordIndex % 2 === 0 ? -1 : 1;
      if (wt <= 0) {
        opacity = 0;
        offsetX = direction * fontSize * 1.7;
        skewX = direction * 0.34;
      } else {
        const eased = easeOutExpo(wt);
        const springSkew = easeSpringOvershoot(Math.min(1, wt * 1.1));
        opacity = easeOutCubic(Math.min(1, wt * 2.8));
        offsetX = direction * (1 - eased) * fontSize * 1.7;
        skewX = direction * (1 - springSkew) * 0.34;
      }
      break;
    }

    case 'typeCascade': {
      const revealSpan = Math.min(cueDuration * 0.68, safeWordCount * 0.22);
      const stagger = safeWordCount > 1 ? revealSpan / (safeWordCount - 1) : 0;
      const wt = (localTime - wordIndex * stagger) / 0.42;
      if (wt <= 0) {
        opacity = 0;
        offsetY = fontSize * 0.45;
        scaleX = 0.84;
        scaleY = 0.84;
      } else {
        const spring = easeSpringOvershoot(wt);
        opacity = easeOutCubic(Math.min(1, wt * 2.5));
        offsetY = (1 - easeOutExpo(wt)) * fontSize * 0.45;
        const sc = 0.84 + 0.16 * spring;
        scaleX = sc;
        scaleY = sc;
      }
      break;
    }

    case 'driftExit': {
      // Gentle entrance paired with pronounced decelerated drift exit
      const enterT = Math.min(1, Math.max(0, localTime / 0.42));
      const easedEnter = easeOutQuint(enterT);
      opacity = easedEnter;
      offsetY = (1 - easedEnter) * fontSize * 0.32;
      blurPx = (1 - easedEnter) * 4;
      break;
    }
  }

  // Smooth decelerated Drift Exit right before next cue
  const shouldDriftExit = enableDriftExit || preset === 'driftExit';
  if (shouldDriftExit) {
    const exitWindow = preset === 'driftExit' ? Math.min(0.65, cueDuration * 0.38) : 0.36;
    if (remainingTime < exitWindow) {
      const exitProgress = 1 - Math.max(0, remainingTime / Math.max(0.05, exitWindow));
      const easedExit = easeInCubic(exitProgress);
      opacity *= 1 - easedExit;
      offsetY -= easedExit * (preset === 'driftExit' ? fontSize * 0.68 : fontSize * 0.34);
      const shrink = 1 - easedExit * 0.08;
      scaleX *= shrink;
      scaleY *= shrink;
      blurPx += easedExit * (preset === 'driftExit' ? 7 : 4);
    }
  } else if (remainingTime < 0.18) {
    opacity *= easeOutCubic(Math.max(0, remainingTime / 0.18));
  }

  return {
    opacity: Math.max(0, Math.min(1, opacity)),
    offsetX,
    offsetY,
    scaleX,
    scaleY,
    skewX,
    blurPx: Math.max(0, blurPx),
    clipMaskBottomRatio,
  };
}
