export type FontChoice = 'ador' | 'hind';
export type FontWeightChoice = 'regular' | 'bold';
export type SurfaceChoice = 'soft' | 'cream' | 'white' | 'dark';
export type AlignChoice = 'left' | 'center' | 'right';
export type StudioMode = 'card' | 'video';
export type MediaPlacement = 'background' | 'overlay';
export type MediaKind = 'image' | 'video';
export type ContrastMode = 'auto' | 'dark' | 'light';
export type BgTintMode = 'dark' | 'light';
export type TextShadowMode = 'none' | 'soft';
export type LogoSlot = 'lightBg' | 'darkBg';
export type LogoSelectionMode = 'auto' | 'force-light-logo' | 'force-dark-logo';

export type MotionPreset =
  | 'elasticPop'
  | 'maskSlideUp'
  | 'blurFocusIn'
  | 'whipSkew'
  | 'typeCascade'
  | 'driftExit';

export type MotionMode = 'auto' | 'manual';
export type EntryDirection = 'left' | 'right' | 'bottom' | 'scale';
export type WordsPerChunk = 'auto' | 1 | 2 | 3 | 4 | 5 | 6;
export type VoiceId = 'Charon' | 'Fenrir' | 'Orus' | 'Puck' | 'Kore' | 'Aoede';
export type VoiceStyleChoice = 'documentary' | 'calm' | 'energetic';

export interface VoiceLockConfig {
  voiceId: VoiceId;
  languageCode: 'bn-BD';
  voiceStyle: VoiceStyleChoice;
  speakingRate: number;
  stylePrompt: string;
  temperature: number;
}

export interface MediaTransformPrefs {
  mediaScale: number; // 0.25 to 3.0
  mediaOffsetX: number; // -100 to 100 (% of canvas half-width)
  mediaOffsetY: number; // -100 to 100 (% of canvas half-height)
  mediaPlacement: MediaPlacement;
  mediaOpacity: number; // 0.15 to 1.0
  mediaScrim: number; // 0 to 0.7 (subtle overlay for text readability when behind text)
  autoRemoveBg: boolean;
  mediaName: string | null;
  mediaKind: MediaKind | null;
}

export interface BackgroundPrefs {
  bgPresetId: string;
  bgCustomTintMode: BgTintMode;
  bgDim: number; // 0 to 0.8 (0% - 80%)
  bgBlur: number; // 0 to 16 px
  bgVignette: boolean;
  contrastMode: ContrastMode;
  textShadow: TextShadowMode;
  cardFrame: boolean;
}

export interface CardDraft extends MediaTransformPrefs, BackgroundPrefs {
  text: string;
  font: FontChoice;
  fontWeight: FontWeightChoice;
  fontSize: number; // Logical px on 2048x2048 canvas (44 - 144)
  lineHeight: number; // Multiplier (1.48 - 2.0)
  align: AlignChoice;
  surface: SurfaceChoice;
  padding: number; // Logical px on 2048x2048 canvas (96 - 340)
  highlightColor: string; // Hex color for highlight pill/box (text color auto-adapts)
  autoHighlightOnUpload: boolean;
}

export interface VideoDraft extends MediaTransformPrefs, BackgroundPrefs {
  scriptText: string;
  subtitleText: string;
  voiceId: VoiceId;
  voiceStyle: VoiceStyleChoice;
  speakingRate: number; // 0.85 to 1.15
  syncOffsetMs: number; // -5000 to +5000 ms
  bassBoostDb: number; // 0 to 12 dB (120 Hz lowshelf)
  font: FontChoice;
  fontWeight: FontWeightChoice;
  fontSize: number; // Logical px on 1080x1920 canvas (38 - 94)
  surface: SurfaceChoice;
  motionMode: MotionMode;
  motionPreset: MotionPreset;
  enableDriftExit: boolean;
  wordsPerChunk: WordsPerChunk;
  showMicGraphic: boolean;
  highlightColor: string; // Hex color for highlight pill/box (text color auto-adapts)
  autoHighlightOnUpload: boolean;
}

export interface TextSpan {
  text: string;
  highlighted: boolean;
}

export interface WordTiming {
  text: string;
  startSec: number;
  endSec: number;
}

export interface SubtitleCue {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  spans: TextSpan[];
  words: TextSpan[];
  wordTimings?: WordTiming[];
}

export interface LogoPrefs {
  visible: boolean;
  mode: LogoSelectionMode;
  scale: number; // 0.4 to 2.2
  padding: number; // Logical px from top-right corner on 2048px card scale (36 - 220)
  opacity: number; // 0.25 to 1.0
  fileName: string | null;
  lightBgFileName: string | null;
  darkBgFileName: string | null;
}

export interface ActiveMediaAsset {
  kind: MediaKind;
  fileName: string;
  originalUrl: string;
  activeUrl: string;
  bgRemoved: boolean;
  removalMethod: 'none' | 'imgly' | 'canvas-fallback';
  width: number;
  height: number;
}

export const DEFAULT_LOGO_PREFS: LogoPrefs = {
  visible: true,
  mode: 'auto',
  scale: 1.0,
  padding: 96,
  opacity: 0.95,
  fileName: null,
  lightBgFileName: null,
  darkBgFileName: null,
};

export const HIGHLIGHT_COLOR_PRESETS: Array<{ label: string; hex: string }> = [
  { label: 'Charcoal', hex: '#1F2937' },
  { label: 'Amber', hex: '#B45309' },
  { label: 'Crimson', hex: '#B91C1C' },
  { label: 'Espresso', hex: '#7C2D12' },
  { label: 'Forest', hex: '#15803D' },
  { label: 'Indigo', hex: '#4338CA' },
  { label: 'Berry', hex: '#BE185D' },
  { label: 'Slate', hex: '#334155' },
];

export const MOTION_PRESET_OPTIONS: Array<{
  value: MotionPreset;
  label: string;
  description: string;
}> = [
  { value: 'elasticPop', label: 'Elastic Pop', description: 'Overshoot spring scale & settle' },
  { value: 'maskSlideUp', label: 'Mask Slide Up', description: 'Clipped baseline reveal' },
  { value: 'blurFocusIn', label: 'Blur Focus', description: 'Defocus-to-sharp entrance' },
  { value: 'whipSkew', label: 'Whip Skew', description: 'Directional snap & skew settle' },
  { value: 'typeCascade', label: 'Type Cascade', description: 'Staggered word wave reveal' },
  { value: 'driftExit', label: 'Drift Exit', description: 'Soft decelerated drift motion' },
];

export const VOICE_OPTIONS: Array<{
  id: VoiceId;
  label: string;
  tag: string;
}> = [
  { id: 'Charon', label: 'Charon', tag: 'Deep Male · Documentary' },
  { id: 'Fenrir', label: 'Fenrir', tag: 'Bold Male · Resonant' },
  { id: 'Orus', label: 'Orus', tag: 'Crisp Male · Analytical' },
  { id: 'Puck', label: 'Puck', tag: 'Warm Male · Conversational' },
  { id: 'Kore', label: 'Kore', tag: 'Calm Female · Narrator' },
  { id: 'Aoede', label: 'Aoede', tag: 'Warm Female · Storytelling' },
];

export const VOICE_STYLE_OPTIONS: Array<{
  id: VoiceStyleChoice;
  label: string;
}> = [
  { id: 'documentary', label: 'Documentary' },
  { id: 'calm', label: 'Calm' },
  { id: 'energetic', label: 'Energetic' },
];

export const DEFAULT_MEDIA_PREFS: MediaTransformPrefs = {
  mediaScale: 1.0,
  mediaOffsetX: 0,
  mediaOffsetY: 0,
  mediaPlacement: 'background',
  mediaOpacity: 1.0,
  mediaScrim: 0.2,
  autoRemoveBg: false,
  mediaName: null,
  mediaKind: null,
};

export const DEFAULT_BACKGROUND_PREFS: BackgroundPrefs = {
  bgPresetId: 'grad-light-yellow',
  bgCustomTintMode: 'dark',
  bgDim: 0.35,
  bgBlur: 0,
  bgVignette: false,
  contrastMode: 'auto',
  textShadow: 'none',
  cardFrame: true,
};

export const DEFAULT_CARD_DRAFT: CardDraft = {
  text: 'কিছু কথা খুব ==নীরবে== মনে গেঁথে যায়, যা কখনো *ভুলে যাওয়া* যায় না।\n\nSilence often speaks louder than a thousand words.',
  font: 'ador',
  fontWeight: 'regular',
  fontSize: 82,
  lineHeight: 1.56,
  align: 'center',
  surface: 'soft',
  padding: 192,
  highlightColor: '#B45309',
  autoHighlightOnUpload: true,
  ...DEFAULT_MEDIA_PREFS,
  ...DEFAULT_BACKGROUND_PREFS,
};

export const DEFAULT_VIDEO_DRAFT: VideoDraft = {
  scriptText: '',
  subtitleText: '',
  voiceId: 'Charon',
  voiceStyle: 'documentary',
  speakingRate: 1.0,
  syncOffsetMs: 0,
  bassBoostDb: 0,
  font: 'ador',
  fontWeight: 'bold',
  fontSize: 64,
  surface: 'soft',
  motionMode: 'auto',
  motionPreset: 'elasticPop',
  enableDriftExit: true,
  wordsPerChunk: 'auto',
  showMicGraphic: true,
  highlightColor: '#1F2937',
  autoHighlightOnUpload: true,
  ...DEFAULT_MEDIA_PREFS,
  ...DEFAULT_BACKGROUND_PREFS,
};

export interface AlignedWordTiming {
  text: string;
  startMs: number;
  endMs: number;
}

export interface AlignedSubtitleCue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  words?: AlignedWordTiming[];
}

export interface StudioGenerationResponse {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  channels: number;
  durationMs: number;
  waveformPeaks: number[];
  cues: AlignedSubtitleCue[];
  srt: string;
  ttsModel: string;
  captionModel: string;
  voiceId?: VoiceId;
}

export type GenerationJobState = 'synthesizing' | 'aligning' | 'completed' | 'failed';

export interface SynthesisJobResult {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  channels: number;
  ttsModel: string;
}

export interface AlignmentJobResult {
  cues: AlignedSubtitleCue[];
  srt: string;
  captionModel: string;
}

export interface GenerationJobResponse {
  jobId: string;
  status: GenerationJobState;
  progressMessage: string;
  synthesis?: SynthesisJobResult;
  alignment?: AlignmentJobResult;
  result?: StudioGenerationResponse;
  error?: string;
}

export interface BackgroundJobStatus {
  id: 'reel-voice' | 'reel-export' | 'card-export';
  targetMode: StudioMode;
  active: boolean;
  done: boolean;
  retrying?: boolean;
  compactText: string;
  isExportModalMinimized?: boolean;
}

