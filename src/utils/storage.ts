import {
  DEFAULT_BACKGROUND_PREFS,
  DEFAULT_CARD_DRAFT,
  DEFAULT_LOGO_PREFS,
  DEFAULT_VIDEO_DRAFT,
  type AlignChoice,
  type BackgroundPrefs,
  type BgTintMode,
  type CardDraft,
  type ContrastMode,
  type FontChoice,
  type FontWeightChoice,
  type LogoPrefs,
  type LogoSelectionMode,
  type MediaKind,
  type MediaPlacement,
  type MediaTransformPrefs,
  type MotionMode,
  type MotionPreset,
  type SurfaceChoice,
  type TextShadowMode,
  type VideoDraft,
  type VoiceId,
  type VoiceStyleChoice,
  type WordsPerChunk,
} from '../types';
import { surfaceToDefaultPresetId } from './backgroundEngine';

export const CARD_DRAFT_KEY = 'cardDraft';
export const VIDEO_DRAFT_KEY = 'videoDraft';
export const LOGO_PREFS_KEY = 'mbt_logo_prefs';
export const LAST_ACTIVE_KEY = 'mbt_last_active_at';
export const GEMINI_API_KEY_STORAGE_KEY = 'mbt_gemini_api_key';
export const INACTIVITY_LIMIT_MS = 900_000; // 15 minutes

const FONT_VALUES: ReadonlySet<string> = new Set<FontChoice>(['ador', 'hind']);
const FONT_WEIGHT_VALUES: ReadonlySet<string> = new Set<FontWeightChoice>(['regular', 'bold']);
const SURFACE_VALUES: ReadonlySet<string> = new Set<SurfaceChoice>(['soft', 'cream', 'white', 'dark']);
const ALIGN_VALUES: ReadonlySet<string> = new Set<AlignChoice>(['left', 'center', 'right']);
const MOTION_MODE_VALUES: ReadonlySet<string> = new Set<MotionMode>(['auto', 'manual']);
const MOTION_PRESET_VALUES: ReadonlySet<string> = new Set<MotionPreset>([
  'elasticPop',
  'maskSlideUp',
  'blurFocusIn',
  'whipSkew',
  'typeCascade',
  'driftExit',
]);
const PLACEMENT_VALUES: ReadonlySet<string> = new Set<MediaPlacement>(['background', 'overlay']);
const MEDIA_KIND_VALUES: ReadonlySet<string> = new Set<MediaKind>(['image', 'video']);
const CONTRAST_MODE_VALUES: ReadonlySet<string> = new Set<ContrastMode>(['auto', 'dark', 'light']);
const TINT_MODE_VALUES: ReadonlySet<string> = new Set<BgTintMode>(['dark', 'light']);
const SHADOW_MODE_VALUES: ReadonlySet<string> = new Set<TextShadowMode>(['none', 'soft']);
const LOGO_MODE_VALUES: ReadonlySet<string> = new Set<LogoSelectionMode>([
  'auto',
  'force-light-logo',
  'force-dark-logo',
]);
const VOICE_ID_VALUES: ReadonlySet<string> = new Set<VoiceId>([
  'Charon',
  'Fenrir',
  'Orus',
  'Puck',
  'Kore',
  'Aoede',
]);
const VOICE_STYLE_VALUES: ReadonlySet<string> = new Set<VoiceStyleChoice>([
  'documentary',
  'calm',
  'energetic',
]);
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

function sanitizeWordsPerChunk(value: unknown): WordsPerChunk {
  if (value === 'auto') return 'auto';
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6) {
    return value as WordsPerChunk;
  }
  return 'auto';
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && HEX_COLOR_REGEX.test(value.trim())) {
    return value.trim().toUpperCase();
  }
  return fallback;
}

function sanitizeSurface(value: unknown, fallback: SurfaceChoice): SurfaceChoice {
  const str = String(value);
  if (SURFACE_VALUES.has(str)) return str as SurfaceChoice;
  // Gracefully map old theme names without breaking drafts
  if (str === 'light') return 'cream';
  if (str === 'teal') return 'soft';
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeMediaPrefs(
  parsed: Record<string, unknown>,
  fallback: MediaTransformPrefs
): MediaTransformPrefs {
  return {
    mediaScale: clampNumber(parsed.mediaScale, 0.25, 3.0, fallback.mediaScale),
    mediaOffsetX: clampNumber(parsed.mediaOffsetX, -100, 100, fallback.mediaOffsetX),
    mediaOffsetY: clampNumber(parsed.mediaOffsetY, -100, 100, fallback.mediaOffsetY),
    mediaPlacement: PLACEMENT_VALUES.has(String(parsed.mediaPlacement))
      ? (parsed.mediaPlacement as MediaPlacement)
      : fallback.mediaPlacement,
    mediaOpacity: clampNumber(parsed.mediaOpacity, 0.15, 1.0, fallback.mediaOpacity),
    mediaScrim: clampNumber(parsed.mediaScrim, 0, 0.7, fallback.mediaScrim),
    autoRemoveBg:
      typeof parsed.autoRemoveBg === 'boolean' ? parsed.autoRemoveBg : fallback.autoRemoveBg,
    mediaName: typeof parsed.mediaName === 'string' ? parsed.mediaName : null,
    mediaKind: MEDIA_KIND_VALUES.has(String(parsed.mediaKind))
      ? (parsed.mediaKind as MediaKind)
      : null,
  };
}

function sanitizeBackgroundPrefs(
  parsed: Record<string, unknown>,
  surfaceFallback: SurfaceChoice
): BackgroundPrefs {
  return {
    bgPresetId:
      typeof parsed.bgPresetId === 'string' && parsed.bgPresetId.trim()
        ? parsed.bgPresetId.trim()
        : surfaceToDefaultPresetId(surfaceFallback),
    bgCustomTintMode: TINT_MODE_VALUES.has(String(parsed.bgCustomTintMode))
      ? (parsed.bgCustomTintMode as BgTintMode)
      : DEFAULT_BACKGROUND_PREFS.bgCustomTintMode,
    bgDim: clampNumber(parsed.bgDim, 0, 0.8, DEFAULT_BACKGROUND_PREFS.bgDim),
    bgBlur: clampNumber(parsed.bgBlur, 0, 16, DEFAULT_BACKGROUND_PREFS.bgBlur),
    bgVignette:
      typeof parsed.bgVignette === 'boolean'
        ? parsed.bgVignette
        : DEFAULT_BACKGROUND_PREFS.bgVignette,
    contrastMode: CONTRAST_MODE_VALUES.has(String(parsed.contrastMode))
      ? (parsed.contrastMode as ContrastMode)
      : DEFAULT_BACKGROUND_PREFS.contrastMode,
    textShadow: SHADOW_MODE_VALUES.has(String(parsed.textShadow))
      ? (parsed.textShadow as TextShadowMode)
      : DEFAULT_BACKGROUND_PREFS.textShadow,
    cardFrame:
      typeof parsed.cardFrame === 'boolean'
        ? parsed.cardFrame
        : DEFAULT_BACKGROUND_PREFS.cardFrame,
  };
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
      fontWeight: FONT_WEIGHT_VALUES.has(String(parsed.fontWeight))
        ? (parsed.fontWeight as FontWeightChoice)
        : DEFAULT_CARD_DRAFT.fontWeight,
      fontSize: clampNumber(parsed.fontSize, 44, 144, DEFAULT_CARD_DRAFT.fontSize),
      lineHeight: clampNumber(parsed.lineHeight, 1.2, 2.0, DEFAULT_CARD_DRAFT.lineHeight),
      align: ALIGN_VALUES.has(String(parsed.align))
        ? (parsed.align as AlignChoice)
        : DEFAULT_CARD_DRAFT.align,
      surface: sanitizeSurface(parsed.surface ?? parsed.theme, DEFAULT_CARD_DRAFT.surface),
      padding: clampNumber(parsed.padding, 96, 360, DEFAULT_CARD_DRAFT.padding),
      highlightColor: sanitizeHexColor(parsed.highlightColor, DEFAULT_CARD_DRAFT.highlightColor),
      autoHighlightOnUpload:
        typeof parsed.autoHighlightOnUpload === 'boolean'
          ? parsed.autoHighlightOnUpload
          : DEFAULT_CARD_DRAFT.autoHighlightOnUpload,
      ...sanitizeMediaPrefs(parsed, DEFAULT_CARD_DRAFT),
      ...sanitizeBackgroundPrefs(
        parsed,
        sanitizeSurface(parsed.surface ?? parsed.theme, DEFAULT_CARD_DRAFT.surface)
      ),
    };
  } catch {
    return { ...DEFAULT_CARD_DRAFT };
  }
}

export function saveCardDraft(draft: CardDraft): void {
  try {
    const sanitized: CardDraft = {
      text: draft.text,
      font: draft.font,
      fontWeight: FONT_WEIGHT_VALUES.has(draft.fontWeight) ? draft.fontWeight : 'regular',
      fontSize: draft.fontSize,
      lineHeight: draft.lineHeight,
      align: draft.align,
      surface: draft.surface,
      padding: draft.padding,
      highlightColor: sanitizeHexColor(draft.highlightColor, DEFAULT_CARD_DRAFT.highlightColor),
      autoHighlightOnUpload: draft.autoHighlightOnUpload,
      mediaScale: clampNumber(draft.mediaScale, 0.25, 3.0, 1.0),
      mediaOffsetX: clampNumber(draft.mediaOffsetX, -100, 100, 0),
      mediaOffsetY: clampNumber(draft.mediaOffsetY, -100, 100, 0),
      mediaPlacement: draft.mediaPlacement,
      mediaOpacity: clampNumber(draft.mediaOpacity, 0.15, 1.0, 1.0),
      mediaScrim: clampNumber(draft.mediaScrim, 0, 0.7, 0.2),
      autoRemoveBg: draft.autoRemoveBg,
      mediaName: draft.mediaName,
      mediaKind: draft.mediaKind,
      bgPresetId: draft.bgPresetId,
      bgCustomTintMode: draft.bgCustomTintMode,
      bgDim: clampNumber(draft.bgDim, 0, 0.8, DEFAULT_BACKGROUND_PREFS.bgDim),
      bgBlur: clampNumber(draft.bgBlur, 0, 16, DEFAULT_BACKGROUND_PREFS.bgBlur),
      bgVignette: draft.bgVignette,
      contrastMode: draft.contrastMode,
      textShadow: draft.textShadow,
      cardFrame: draft.cardFrame,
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

    const rawScriptText =
      typeof parsed.scriptText === 'string'
        ? parsed.scriptText
        : DEFAULT_VIDEO_DRAFT.scriptText;
    const rawSubtitleText =
      typeof parsed.subtitleText === 'string'
        ? parsed.subtitleText
        : DEFAULT_VIDEO_DRAFT.subtitleText;
    const isLegacyDemoSeed =
      rawSubtitleText.includes('কিছু মুহূর্ত ==চিরদিন== মনে থেকে যায়') &&
      rawSubtitleText.includes('Every quiet step carries ==meaning== forward');

    return {
      scriptText: isLegacyDemoSeed ? '' : rawScriptText,
      subtitleText: isLegacyDemoSeed ? '' : rawSubtitleText,
      voiceId: VOICE_ID_VALUES.has(String(parsed.voiceId))
        ? (parsed.voiceId as VoiceId)
        : DEFAULT_VIDEO_DRAFT.voiceId,
      voiceStyle: VOICE_STYLE_VALUES.has(String(parsed.voiceStyle))
        ? (parsed.voiceStyle as VoiceStyleChoice)
        : DEFAULT_VIDEO_DRAFT.voiceStyle,
      speakingRate: clampNumber(
        parsed.speakingRate,
        0.85,
        1.15,
        DEFAULT_VIDEO_DRAFT.speakingRate
      ),
      syncOffsetMs: clampNumber(
        parsed.syncOffsetMs,
        -5000,
        5000,
        DEFAULT_VIDEO_DRAFT.syncOffsetMs
      ),
      bassBoostDb: clampNumber(parsed.bassBoostDb, 0, 12, DEFAULT_VIDEO_DRAFT.bassBoostDb),
      font: FONT_VALUES.has(String(parsed.font))
        ? (parsed.font as FontChoice)
        : DEFAULT_VIDEO_DRAFT.font,
      fontWeight: FONT_WEIGHT_VALUES.has(String(parsed.fontWeight))
        ? (parsed.fontWeight as FontWeightChoice)
        : DEFAULT_VIDEO_DRAFT.fontWeight,
      fontSize: clampNumber(parsed.fontSize, 38, 96, DEFAULT_VIDEO_DRAFT.fontSize),
      surface: sanitizeSurface(parsed.surface ?? parsed.theme, DEFAULT_VIDEO_DRAFT.surface),
      motionMode: MOTION_MODE_VALUES.has(String(parsed.motionMode))
        ? (parsed.motionMode as MotionMode)
        : DEFAULT_VIDEO_DRAFT.motionMode,
      motionPreset: MOTION_PRESET_VALUES.has(String(parsed.motionPreset))
        ? (parsed.motionPreset as MotionPreset)
        : DEFAULT_VIDEO_DRAFT.motionPreset,
      enableDriftExit:
        typeof parsed.enableDriftExit === 'boolean'
          ? parsed.enableDriftExit
          : DEFAULT_VIDEO_DRAFT.enableDriftExit,
      wordsPerChunk: sanitizeWordsPerChunk(parsed.wordsPerChunk),
      showMicGraphic:
        typeof parsed.showMicGraphic === 'boolean'
          ? parsed.showMicGraphic
          : DEFAULT_VIDEO_DRAFT.showMicGraphic,
      highlightColor: sanitizeHexColor(parsed.highlightColor, DEFAULT_VIDEO_DRAFT.highlightColor),
      autoHighlightOnUpload:
        typeof parsed.autoHighlightOnUpload === 'boolean'
          ? parsed.autoHighlightOnUpload
          : DEFAULT_VIDEO_DRAFT.autoHighlightOnUpload,
      ...sanitizeMediaPrefs(parsed, DEFAULT_VIDEO_DRAFT),
      ...sanitizeBackgroundPrefs(
        parsed,
        sanitizeSurface(parsed.surface ?? parsed.theme, DEFAULT_VIDEO_DRAFT.surface)
      ),
    };
  } catch {
    return { ...DEFAULT_VIDEO_DRAFT };
  }
}

export function saveVideoDraft(draft: VideoDraft): void {
  try {
    const sanitized: VideoDraft = {
      scriptText: draft.scriptText,
      subtitleText: draft.subtitleText,
      voiceId: VOICE_ID_VALUES.has(draft.voiceId) ? draft.voiceId : DEFAULT_VIDEO_DRAFT.voiceId,
      voiceStyle: VOICE_STYLE_VALUES.has(draft.voiceStyle)
        ? draft.voiceStyle
        : DEFAULT_VIDEO_DRAFT.voiceStyle,
      speakingRate: clampNumber(draft.speakingRate, 0.85, 1.15, DEFAULT_VIDEO_DRAFT.speakingRate),
      syncOffsetMs: clampNumber(draft.syncOffsetMs, -5000, 5000, 0),
      bassBoostDb: clampNumber(draft.bassBoostDb, 0, 12, 0),
      font: draft.font,
      fontWeight: FONT_WEIGHT_VALUES.has(draft.fontWeight) ? draft.fontWeight : 'bold',
      fontSize: draft.fontSize,
      surface: draft.surface,
      motionMode: draft.motionMode,
      motionPreset: draft.motionPreset,
      enableDriftExit: draft.enableDriftExit,
      wordsPerChunk: sanitizeWordsPerChunk(draft.wordsPerChunk),
      showMicGraphic: draft.showMicGraphic,
      highlightColor: sanitizeHexColor(draft.highlightColor, DEFAULT_VIDEO_DRAFT.highlightColor),
      autoHighlightOnUpload: draft.autoHighlightOnUpload,
      mediaScale: clampNumber(draft.mediaScale, 0.25, 3.0, 1.0),
      mediaOffsetX: clampNumber(draft.mediaOffsetX, -100, 100, 0),
      mediaOffsetY: clampNumber(draft.mediaOffsetY, -100, 100, 0),
      mediaPlacement: draft.mediaPlacement,
      mediaOpacity: clampNumber(draft.mediaOpacity, 0.15, 1.0, 1.0),
      mediaScrim: clampNumber(draft.mediaScrim, 0, 0.7, 0.2),
      autoRemoveBg: draft.autoRemoveBg,
      mediaName: draft.mediaName,
      mediaKind: draft.mediaKind,
      bgPresetId: draft.bgPresetId,
      bgCustomTintMode: draft.bgCustomTintMode,
      bgDim: clampNumber(draft.bgDim, 0, 0.8, DEFAULT_BACKGROUND_PREFS.bgDim),
      bgBlur: clampNumber(draft.bgBlur, 0, 16, DEFAULT_BACKGROUND_PREFS.bgBlur),
      bgVignette: draft.bgVignette,
      contrastMode: draft.contrastMode,
      textShadow: draft.textShadow,
      cardFrame: draft.cardFrame,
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

export function loadLogoPrefs(): LogoPrefs {
  try {
    const raw = window.localStorage.getItem(LOGO_PREFS_KEY);
    if (!raw) return { ...DEFAULT_LOGO_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...DEFAULT_LOGO_PREFS };

    return {
      visible: typeof parsed.visible === 'boolean' ? parsed.visible : DEFAULT_LOGO_PREFS.visible,
      mode: LOGO_MODE_VALUES.has(String(parsed.mode))
        ? (parsed.mode as LogoSelectionMode)
        : DEFAULT_LOGO_PREFS.mode,
      scale: clampNumber(parsed.scale, 0.4, 2.2, DEFAULT_LOGO_PREFS.scale),
      padding: clampNumber(parsed.padding, 36, 220, DEFAULT_LOGO_PREFS.padding),
      opacity: clampNumber(parsed.opacity, 0.25, 1.0, DEFAULT_LOGO_PREFS.opacity),
      fileName: typeof parsed.fileName === 'string' ? parsed.fileName : null,
      lightBgFileName:
        typeof parsed.lightBgFileName === 'string' ? parsed.lightBgFileName : null,
      darkBgFileName:
        typeof parsed.darkBgFileName === 'string' ? parsed.darkBgFileName : null,
    };
  } catch {
    return { ...DEFAULT_LOGO_PREFS };
  }
}

export function saveLogoPrefs(prefs: LogoPrefs): void {
  try {
    const sanitized: LogoPrefs = {
      visible: prefs.visible,
      mode: LOGO_MODE_VALUES.has(prefs.mode) ? prefs.mode : 'auto',
      scale: clampNumber(prefs.scale, 0.4, 2.2, 1.0),
      padding: clampNumber(prefs.padding, 36, 220, 96),
      opacity: clampNumber(prefs.opacity, 0.25, 1.0, 0.95),
      fileName: prefs.fileName,
      lightBgFileName: prefs.lightBgFileName,
      darkBgFileName: prefs.darkBgFileName,
    };
    window.localStorage.setItem(LOGO_PREFS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
}

/**
 * 15-minute inactivity auto-cleanup removes temporary drafts only.
 * Persistent Dual Logos and the saved Gemini API Key remain safely stored
 * until the user explicitly clicks Remove/Clear.
 */
export function clearAllDrafts(): void {
  try {
    window.localStorage.removeItem(CARD_DRAFT_KEY);
    window.localStorage.removeItem(VIDEO_DRAFT_KEY);
    window.localStorage.removeItem(LAST_ACTIVE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
