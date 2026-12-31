import {
  AlignChoice,
  CardDraft,
  DEFAULT_CARD_DRAFT,
  DEFAULT_VIDEO_DRAFT,
  FontChoice,
  HighlightStyle,
  KineticStyle,
  ThemeChoice,
  VideoDraft,
} from '../types';

export const CARD_DRAFT_KEY = 'cardDraft';
export const VIDEO_DRAFT_KEY = 'videoDraft';
export const LAST_ACTIVE_KEY = 'katha_last_active_at';
export const INACTIVITY_LIMIT_MS = 900_000; // 15 minutes

const FONT_VALUES: ReadonlySet<string> = new Set<FontChoice>(['ador', 'hind']);
const THEME_VALUES: ReadonlySet<string> = new Set<ThemeChoice>(['light', 'teal']);
const ALIGN_VALUES: ReadonlySet<string> = new Set<AlignChoice>(['left', 'center', 'right']);
const KINETIC_VALUES: ReadonlySet<string> = new Set<KineticStyle>(['word', 'line']);
const HIGHLIGHT_VALUES: ReadonlySet<string> = new Set<HighlightStyle>(['band', 'color']);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely parse stored cardDraft.
 * Legacy fields such as `title`, `heading`, `subtitle`, `footer`, or `credit`
 * are intentionally ignored for backward compatibility.
 */
export function loadCardDraft(): CardDraft {
  try {
    const raw = window.localStorage.getItem(CARD_DRAFT_KEY);
    if (!raw) return { ...DEFAULT_CARD_DRAFT };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...DEFAULT_CARD_DRAFT };

    return {
      text: typeof parsed.text === 'string' ? parsed.text : DEFAULT_CARD_DRAFT.text,
      font: FONT_VALUES.has(String(parsed.font))
        ? (parsed.font as FontChoice)
        : DEFAULT_CARD_DRAFT.font,
      fontSize: clampNumber(parsed.fontSize, 44, 144, DEFAULT_CARD_DRAFT.fontSize),
      lineHeight: clampNumber(parsed.lineHeight, 1.2, 2.0, DEFAULT_CARD_DRAFT.lineHeight),
      align: ALIGN_VALUES.has(String(parsed.align))
        ? (parsed.align as AlignChoice)
        : DEFAULT_CARD_DRAFT.align,
      theme: THEME_VALUES.has(String(parsed.theme))
        ? (parsed.theme as ThemeChoice)
        : DEFAULT_CARD_DRAFT.theme,
      padding: clampNumber(parsed.padding, 96, 360, DEFAULT_CARD_DRAFT.padding),
      highlightStyle: HIGHLIGHT_VALUES.has(String(parsed.highlightStyle))
        ? (parsed.highlightStyle as HighlightStyle)
        : DEFAULT_CARD_DRAFT.highlightStyle,
    };
  } catch {
    return { ...DEFAULT_CARD_DRAFT };
  }
}

export function saveCardDraft(draft: CardDraft): void {
  try {
    // Persist only active schema fields; never carry over legacy keys.
    const sanitized: CardDraft = {
      text: draft.text,
      font: draft.font,
      fontSize: draft.fontSize,
      lineHeight: draft.lineHeight,
      align: draft.align,
      theme: draft.theme,
      padding: draft.padding,
      highlightStyle: draft.highlightStyle,
    };
    window.localStorage.setItem(CARD_DRAFT_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

/**
 * Safely parse stored videoDraft.
 * Legacy fields such as `title`, `heading`, etc. are ignored.
 */
export function loadVideoDraft(): VideoDraft {
  try {
    const raw = window.localStorage.getItem(VIDEO_DRAFT_KEY);
    if (!raw) return { ...DEFAULT_VIDEO_DRAFT };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...DEFAULT_VIDEO_DRAFT };

    return {
      subtitleText:
        typeof parsed.subtitleText === 'string'
          ? parsed.subtitleText
          : DEFAULT_VIDEO_DRAFT.subtitleText,
      syncOffsetMs: clampNumber(
        parsed.syncOffsetMs,
        -5000,
        5000,
        DEFAULT_VIDEO_DRAFT.syncOffsetMs
      ),
      font: FONT_VALUES.has(String(parsed.font))
        ? (parsed.font as FontChoice)
        : DEFAULT_VIDEO_DRAFT.font,
      fontSize: clampNumber(parsed.fontSize, 38, 96, DEFAULT_VIDEO_DRAFT.fontSize),
      theme: THEME_VALUES.has(String(parsed.theme))
        ? (parsed.theme as ThemeChoice)
        : DEFAULT_VIDEO_DRAFT.theme,
      kineticStyle: KINETIC_VALUES.has(String(parsed.kineticStyle))
        ? (parsed.kineticStyle as KineticStyle)
        : DEFAULT_VIDEO_DRAFT.kineticStyle,
      showMicGraphic:
        typeof parsed.showMicGraphic === 'boolean'
          ? parsed.showMicGraphic
          : DEFAULT_VIDEO_DRAFT.showMicGraphic,
    };
  } catch {
    return { ...DEFAULT_VIDEO_DRAFT };
  }
}

export function saveVideoDraft(draft: VideoDraft): void {
  try {
    const sanitized: VideoDraft = {
      subtitleText: draft.subtitleText,
      syncOffsetMs: clampNumber(draft.syncOffsetMs, -5000, 5000, 0),
      font: draft.font,
      fontSize: draft.fontSize,
      theme: draft.theme,
      kineticStyle: draft.kineticStyle,
      showMicGraphic: draft.showMicGraphic,
    };
    window.localStorage.setItem(VIDEO_DRAFT_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

export function readLastActiveTimestamp(): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_ACTIVE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function touchLastActiveTimestamp(now: number = Date.now()): void {
  try {
    window.localStorage.setItem(LAST_ACTIVE_KEY, String(now));
  } catch {
    // Ignore storage failures.
  }
}

export function isSessionExpired(now: number = Date.now()): boolean {
  const lastActive = readLastActiveTimestamp();
  if (lastActive === null) return false;
  return now - lastActive >= INACTIVITY_LIMIT_MS;
}

export function clearAllDraftsAndSession(): void {
  try {
    window.localStorage.removeItem(CARD_DRAFT_KEY);
    window.localStorage.removeItem(VIDEO_DRAFT_KEY);
    window.localStorage.removeItem(LAST_ACTIVE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
