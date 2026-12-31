import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertCircle,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  Square,
  Trash2,
  Video,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type { ExportControlState } from '../App';
import { SAMPLE_BENGALI_SCRIPTS } from '../data/sampleScripts';
import { useCanvasMediaGestures } from '../hooks/useCanvasMediaGestures';
import type { DualLogoAssets, DualLogoElements } from '../hooks/useLogoAsset';
import { useMediaAsset } from '../hooks/useMediaAsset';
import {
  MOTION_PRESET_OPTIONS,
  VOICE_OPTIONS,
  VOICE_STYLE_OPTIONS,
  type BackgroundJobStatus,
  type BackgroundPrefs,
  type FontChoice,
  type FontWeightChoice,
  type LogoPrefs,
  type LogoSlot,
  type MediaTransformPrefs,
  type MotionMode,
  type MotionPreset,
  type StudioGenerationResponse,
  type SurfaceChoice,
  type VideoDraft,
  type VoiceId,
  type VoiceStyleChoice,
  type WordsPerChunk,
} from '../types';
import { runAutoHighlight } from '../utils/autoHighlight';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { getCanvasFontFamily, waitForFontsReady } from '../utils/fonts';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import { convertWavBase64ToMp3Blob } from '../utils/mp3Encoder';
import { buildReelBursts, findActiveBurst } from '../utils/reelChunks';
import { drawReelFrame, REEL_HEIGHT, REEL_WIDTH } from '../utils/reelRenderer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { formatShortClock } from '../utils/srtFormat';
import {
  generateVoiceAndCaptionsInBrowser,
  isAbortError,
  splitScriptIntoChunks,
} from '../utils/standaloneGemini';
import { formatTimeShort, parseSubtitles } from '../utils/subtitleParser';
import { stripHighlightMarkers } from '../utils/textParser';
import { BackgroundStudioPanel } from './BackgroundStudioPanel';
import { ExportProgressModal, type ExportModalPhase } from './ExportProgressModal';
import { HighlightColorPicker } from './HighlightColorPicker';
import { HighlightWordBar } from './HighlightWordBar';
import { LogoSetupPanel } from './LogoSetupPanel';
import { MobileDrawerBar, type MobileTabId } from './MobileDrawerBar';

const WORDS_PER_CHUNK_OPTIONS: Array<{ value: WordsPerChunk; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 4, label: '4' },
  { value: 5, label: '5' },
  { value: 6, label: '6' },
];

const REEL_DRAWER_TITLES: Record<MobileTabId, string> = {
  script: 'Script & Generate',
  voice: 'Voiceover & Cues',
  highlight: 'Highlights',
  motion: 'Timing & Motion',
  media: 'Logo & Media',
};

interface ReelStudioProps {
  isActive: boolean;
  restoreModalSignal: number;
  draft: VideoDraft;
  onChange: (next: VideoDraft) => void;
  customAdorLoaded: boolean;
  resetToken: number;
  logoPrefs: LogoPrefs;
  logoAssets: DualLogoAssets;
  logoElements: DualLogoElements;
  removingLogoSlot: LogoSlot | null;
  logoBgProgress: BgRemovalProgress | null;
  logoNotes: Record<LogoSlot, string | null>;
  onUpdateLogoPrefs: (patch: Partial<LogoPrefs>) => void;
  onSelectLogoFile: (slot: LogoSlot, file: File) => void;
  onRemoveLogo: (slot: LogoSlot) => void;
  onRemoveLogoBackground: (slot: LogoSlot) => void;
  onRestoreOriginalLogo: (slot: LogoSlot) => void;
  savedApiKey: string;
  onOpenSettings: () => void;
  onRegisterExport: (fn: (() => void | Promise<void>) | null) => void;
  onExportStateChange: (state: ExportControlState) => void;
  onBackgroundJobChange?: (kind: 'voice' | 'export', job: BackgroundJobStatus | null) => void;
}

interface AudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  bassFilter: BiquadFilterNode;
  limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
  destination: MediaStreamAudioDestinationNode;
}

function pickSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function mimeToExtension(mimeType: string): string {
  return mimeType.includes('mp4') ? 'mp4' : 'webm';
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function ReelStudio({
  isActive,
  restoreModalSignal,
  draft,
  onChange,
  customAdorLoaded,
  resetToken,
  logoPrefs,
  logoAssets,
  logoElements,
  removingLogoSlot,
  logoBgProgress,
  logoNotes,
  onUpdateLogoPrefs,
  onSelectLogoFile,
  onRemoveLogo,
  onRemoveLogoBackground,
  onRestoreOriginalLogo,
  savedApiKey,
  onOpenSettings,
  onRegisterExport,
  onExportStateChange,
  onBackgroundJobChange,
}: ReelStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef(draft);
  const isActiveRef = useRef(isActive);
  const exportModalOpenRef = useRef(false);
  const lastRestoreSignalRef = useRef(restoreModalSignal);
  const voiceAbortControllerRef = useRef<AbortController | null>(null);

  const audioGraphRef = useRef<AudioGraph | null>(null);
  const frequencyDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const smoothLevelRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const virtualStartMsRef = useRef<number>(0);
  const virtualElapsedRef = useRef<number>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordingMimeRef = useRef<string>('video/webm');
  const isCancelledRef = useRef<boolean>(false);

  const [sampleIndex, setSampleIndex] = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState('Generating voiceover...');
  const [voiceCompactStatus, setVoiceCompactStatus] = useState('Reel Voice...');
  const [isVoiceRetrying, setIsVoiceRetrying] = useState(false);
  const [voiceDoneReady, setVoiceDoneReady] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [isEncodingMp3, setIsEncodingMp3] = useState(false);

  const [voiceResult, setVoiceResult] = useState<StudioGenerationResponse | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingProgress, setRecordingProgress] = useState(0);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportDoneReady, setExportDoneReady] = useState(false);
  const [exportPhase, setExportPhase] = useState<ExportModalPhase>('exporting');
  const [exportStatusLabel, setExportStatusLabel] = useState('অডিও ও ফ্রেম সিঙ্ক হচ্ছে...');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedFileName, setExportedFileName] = useState<string | null>(null);
  const [isCanvasDropActive, setIsCanvasDropActive] = useState(false);
  const [exportedVideo, setExportedVideo] = useState<{
    blob: Blob;
    url: string;
    mimeType: string;
    extension: string;
  } | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTabId | null>(null);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    isActiveRef.current = isActive;
    if (isActive) {
      setVoiceDoneReady(false);
    }
  }, [isActive]);

  useEffect(() => {
    exportModalOpenRef.current = exportModalOpen;
  }, [exportModalOpen]);

  // Smoothly update live 120 Hz bass boost filter gain
  useEffect(() => {
    if (audioGraphRef.current) {
      const { ctx, bassFilter } = audioGraphRef.current;
      bassFilter.gain.setTargetAtTime(draft.bassBoostDb, ctx.currentTime, 0.015);
    }
  }, [draft.bassBoostDb]);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((current) => (current === message ? null : current));
    }, 3000);
  }, []);

  const updateField = useCallback(
    <K extends keyof VideoDraft>(key: K, value: VideoDraft[K]) => {
      onChange({ ...draftRef.current, [key]: value });
    },
    [onChange]
  );

  const updateMediaPrefs = useCallback(
    (patch: Partial<MediaTransformPrefs & BackgroundPrefs>) => {
      onChange({ ...draftRef.current, ...patch });
    },
    [onChange]
  );

  const handleApplyShuffle = useCallback(
    (next: { bgPresetId: string; highlightColor: string; surface: SurfaceChoice }) => {
      onChange({
        ...draftRef.current,
        bgPresetId: next.bgPresetId,
        highlightColor: next.highlightColor,
        surface: next.surface,
        contrastMode: 'auto',
      });
    },
    [onChange]
  );

  const media = useMediaAsset({
    autoRemoveBg: draft.autoRemoveBg,
    resetToken,
    onUpdatePrefs: updateMediaPrefs,
  });

  const gestures = useCanvasMediaGestures({
    enabled: Boolean(media.mediaElement) && !isRecording,
    prefs: draft,
    onUpdatePrefs: updateMediaPrefs,
  });

  const parsed = useMemo(() => parseSubtitles(draft.subtitleText), [draft.subtitleText]);
  const { cues, skippedPunctuationCount } = parsed;

  const bursts = useMemo(
    () =>
      buildReelBursts(
        cues,
        draft.wordsPerChunk,
        draft.motionMode,
        draft.motionPreset,
        voiceResult?.cues,
        audioDuration > 0 ? audioDuration : undefined
      ),
    [
      cues,
      draft.wordsPerChunk,
      draft.motionMode,
      draft.motionPreset,
      voiceResult?.cues,
      audioDuration,
    ]
  );

  const activeBurst = useMemo(
    () => findActiveBurst(bursts, currentTime + draft.syncOffsetMs / 1000),
    [bursts, currentTime, draft.syncOffsetMs]
  );

  const scriptMetrics = useMemo(() => {
    const trimmed = draft.scriptText.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = draft.scriptText.length;
    const estSec = words > 0 ? Math.max(2, Math.round(words / 2.2)) : 0;
    const parts = trimmed ? splitScriptIntoChunks(trimmed).length : 0;
    return { words, chars, estSec, parts };
  }, [draft.scriptText]);

  const cueEndDuration = useMemo(() => {
    if (cues.length === 0) return 0;
    return cues[cues.length - 1].endSec + 0.6;
  }, [cues]);

  const totalDuration = audioDuration > 0 ? audioDuration : cueEndDuration;
  const progressRatio = totalDuration > 0 ? Math.min(1, currentTime / totalDuration) : 0;

  const stateRef = useRef({
    draft,
    bursts,
    totalDuration,
    isPlaying,
    isRecording,
    audioUrl,
    customAdorLoaded,
    mediaElement: media.mediaElement,
    logoElement: logoElements,
    logoPrefs,
  });

  useEffect(() => {
    stateRef.current = {
      draft,
      bursts,
      totalDuration,
      isPlaying,
      isRecording,
      audioUrl,
      customAdorLoaded,
      mediaElement: media.mediaElement,
      logoElement: logoElements,
      logoPrefs,
    };
  }, [
    draft,
    bursts,
    totalDuration,
    isPlaying,
    isRecording,
    audioUrl,
    customAdorLoaded,
    media.mediaElement,
    logoElements,
    logoPrefs,
  ]);

  const clearGeneratedAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setVoiceResult(null);
    setAudioDuration(0);
    setCurrentTime(0);
    setIsPlaying(false);
    virtualElapsedRef.current = 0;
    smoothLevelRef.current = 0;
    setExportedVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  // Wipe in-memory media on 15-minute auto-cleanup / explicit Reset trigger
  useEffect(() => {
    if (resetToken === 0) return;
    if (voiceAbortControllerRef.current) {
      voiceAbortControllerRef.current.abort();
      voiceAbortControllerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      isCancelledRef.current = true;
      mediaRecorderRef.current.stop();
    }
    clearGeneratedAudio();
    setIsGenerating(false);
    setIsVoiceRetrying(false);
    setVoiceDoneReady(false);
    setExportDoneReady(false);
    setGenerationError(null);
    setIsRecording(false);
    setRecordingProgress(0);
    setExportModalOpen(false);
    setExportPhase('exporting');
    setExportError(null);
    setExportedFileName(null);
  }, [resetToken, clearGeneratedAudio]);

  // Keep Object URLs in refs for guaranteed revocation on unmount
  const audioUrlRef = useRef<string | null>(null);
  const exportedVideoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    audioUrlRef.current = audioUrl;
  }, [audioUrl]);

  useEffect(() => {
    exportedVideoUrlRef.current = exportedVideo?.url ?? null;
  }, [exportedVideo]);

  useEffect(() => {
    return () => {
      if (voiceAbortControllerRef.current) {
        voiceAbortControllerRef.current.abort();
        voiceAbortControllerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        isCancelledRef.current = true;
        mediaRecorderRef.current.stop();
      }
      if (audioGraphRef.current) {
        void audioGraphRef.current.ctx.close();
        audioGraphRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      if (exportedVideoUrlRef.current) {
        URL.revokeObjectURL(exportedVideoUrlRef.current);
      }
    };
  }, []);

  const ensureAudioGraph = useCallback((): AudioGraph | null => {
    const audioEl = audioRef.current;
    if (!audioEl) return null;

    if (audioGraphRef.current) {
      return audioGraphRef.current;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audioEl);

      // 120 Hz lowshelf bass boost + gentle safety limiter before AnalyserNode & MediaRecorder
      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 120;
      bassFilter.gain.value = draftRef.current.bassBoostDb;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 4;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.05;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;

      const destination = ctx.createMediaStreamDestination();

      source.connect(bassFilter);
      bassFilter.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);
      limiter.connect(destination);

      frequencyDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      const graph: AudioGraph = { ctx, source, bassFilter, limiter, analyser, destination };
      audioGraphRef.current = graph;
      return graph;
    } catch {
      return null;
    }
  }, []);

  const finishRecording = useCallback((stopAudio = true) => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    if (stopAudio && audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setIsRecording(false);
  }, []);

  // Smooth requestAnimationFrame loop driving kinetic typography, media layer, & Web Audio mic wave
  useEffect(() => {
    let active = true;
    let lastUiUpdateMs = 0;
    let lastHiddenIdleDrawMs = 0;

    const tick = (nowMs: number) => {
      if (!active) return;

      const canvas = canvasRef.current;
      const {
        draft: curDraft,
        bursts: curBursts,
        totalDuration: curDuration,
        isPlaying: curPlaying,
        isRecording: curRecording,
        audioUrl: curAudioUrl,
        customAdorLoaded: curCustomFont,
        mediaElement: curMediaElement,
        logoElement: curLogoElement,
        logoPrefs: curLogoPrefs,
      } = stateRef.current;

      // Throttle hidden idle redraws when user is on Card tab and not recording/playing
      if (!isActiveRef.current && !curRecording && !curPlaying) {
        if (nowMs - lastHiddenIdleDrawMs < 350) {
          rafRef.current = window.requestAnimationFrame(tick);
          return;
        }
        lastHiddenIdleDrawMs = nowMs;
      }

      let rawTime = 0;
      const audioEl = audioRef.current;

      if (curAudioUrl && audioEl) {
        rawTime = audioEl.ended ? curDuration : audioEl.currentTime;
      } else if (curPlaying) {
        rawTime = virtualElapsedRef.current + (nowMs - virtualStartMsRef.current) / 1000;
        if (rawTime >= curDuration) {
          if (curRecording) {
            rawTime = curDuration;
            virtualElapsedRef.current = curDuration;
            finishRecording(false);
          } else {
            virtualElapsedRef.current = 0;
            virtualStartMsRef.current = nowMs;
            rawTime = 0;
          }
        }
      } else {
        rawTime = virtualElapsedRef.current;
      }

      let freqData: Uint8Array | null = null;
      let targetLevel = 0;

      if (curAudioUrl && curPlaying && audioGraphRef.current && frequencyDataRef.current) {
        const analyser = audioGraphRef.current.analyser;
        analyser.getByteFrequencyData(frequencyDataRef.current);
        freqData = frequencyDataRef.current;

        let sum = 0;
        const voiceBins = Math.min(freqData.length, 40);
        for (let i = 0; i < voiceBins; i += 1) {
          sum += freqData[i];
        }
        targetLevel = Math.min(1, sum / (voiceBins * 195));
      } else if (curPlaying) {
        targetLevel = 0.16 + (Math.sin(rawTime * 4.5) * 0.5 + 0.5) * 0.14;
      } else {
        targetLevel = 0;
      }

      smoothLevelRef.current += (targetLevel - smoothLevelRef.current) * 0.18;

      if (canvas) {
        const effectiveTime = rawTime + curDraft.syncOffsetMs / 1000;
        drawReelFrame({
          canvas,
          draft: curDraft,
          bursts: curBursts,
          effectiveTime,
          totalDuration: curDuration,
          rawTime,
          isPlaying: curPlaying,
          frequencyData: freqData,
          audioLevel: smoothLevelRef.current,
          customAdorLoaded: curCustomFont,
          mediaElement: curMediaElement,
          logoElement: curLogoElement,
          logoPrefs: curLogoPrefs,
        });
      }

      if (nowMs - lastUiUpdateMs > 40) {
        lastUiUpdateMs = nowMs;
        setCurrentTime(rawTime);
        if (curRecording && curDuration > 0) {
          const pct = Math.min(98, (rawTime / curDuration) * 100);
          setRecordingProgress(pct);
          setExportStatusLabel(
            pct < 12 ? 'অডিও ও ফ্রেম সিঙ্ক হচ্ছে...' : 'রিল রেন্ডার হচ্ছে...'
          );
        }
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    const initialFamily = getCanvasFontFamily(
      draftRef.current.font,
      stateRef.current.customAdorLoaded
    );
    void Promise.all([
      waitForFontsReady(`400 ${draftRef.current.fontSize}px ${initialFamily}`),
      waitForFontsReady(`700 ${draftRef.current.fontSize}px ${initialFamily}`),
    ]).then(() => {
      if (active) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    });

    return () => {
      active = false;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [finishRecording]);

  const handleCycleSample = () => {
    const nextIdx = (sampleIndex + 1) % SAMPLE_BENGALI_SCRIPTS.length;
    setSampleIndex(nextIdx);
    updateField('scriptText', SAMPLE_BENGALI_SCRIPTS[nextIdx].content);
    setGenerationError(null);
    showFeedback(`Loaded sample: ${SAMPLE_BENGALI_SCRIPTS[nextIdx].title}`);
  };

  const handleCancelVoiceGeneration = useCallback(() => {
    if (voiceAbortControllerRef.current) {
      voiceAbortControllerRef.current.abort();
    }
  }, []);

  const handleGenerateVoiceover = async () => {
    if (isGenerating || isRecording) return;

    const trimmedKey = savedApiKey.trim();
    if (!trimmedKey) {
      setGenerationError('Connect your Gemini API key in Settings before generating.');
      return;
    }

    const trimmedScript = draftRef.current.scriptText.trim();
    if (!trimmedScript) {
      setGenerationError('Enter your Bengali narration script above to generate audio and captions.');
      return;
    }

    // Capture and freeze the selected voice identity & delivery settings once before chunking.
    const lockedVoiceSelection = Object.freeze({
      voiceId: draftRef.current.voiceId,
      voiceStyle: draftRef.current.voiceStyle,
      speakingRate: draftRef.current.speakingRate,
    });

    if (voiceAbortControllerRef.current) {
      voiceAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    voiceAbortControllerRef.current = controller;

    // Immediately clear all previous timed cues, subtitle text, audio buffer,
    // waveform, and skipped counters before starting the new generation request.
    clearGeneratedAudio();
    const clearedDraft: VideoDraft = { ...draftRef.current, subtitleText: '' };
    draftRef.current = clearedDraft;
    onChange(clearedDraft);
    stateRef.current = {
      ...stateRef.current,
      draft: clearedDraft,
      bursts: [],
      totalDuration: 0,
      isPlaying: false,
      audioUrl: null,
    };

    const totalEstParts = splitScriptIntoChunks(trimmedScript).length;
    setIsGenerating(true);
    setVoiceDoneReady(false);
    setIsVoiceRetrying(false);
    setVoiceCompactStatus(
      totalEstParts > 1 ? `Reel Voice 1/${totalEstParts}...` : 'Reel Voice...'
    );
    setGenerationProgress(`Locked voice: ${lockedVoiceSelection.voiceId} · Synthesizing...`);
    setGenerationError(null);

    try {
      const result = await generateVoiceAndCaptionsInBrowser(
        trimmedScript,
        trimmedKey,
        setGenerationProgress,
        lockedVoiceSelection,
        {
          signal: controller.signal,
          onStatus: (info) => {
            if (voiceAbortControllerRef.current !== controller) return;
            setVoiceCompactStatus(info.compactLabel);
            setIsVoiceRetrying(info.phase === 'retrying');
          },
        }
      );

      if (controller.signal.aborted) return;

      const wavBlob = base64ToBlob(result.audioBase64, result.mimeType || 'audio/wav');
      const nextUrl = URL.createObjectURL(wavBlob);

      setAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setVoiceResult(result);
      setAudioDuration(result.durationMs / 1000);
      setExportedVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });

      const nextSubtitleText = draftRef.current.autoHighlightOnUpload
        ? runAutoHighlight(result.srt, { isSubtitleMode: true }).text
        : result.srt;

      updateField('subtitleText', nextSubtitleText);
      if (!isActiveRef.current) {
        setVoiceDoneReady(true);
      }
      const partCount = splitScriptIntoChunks(trimmedScript).length;
      showFeedback(
        partCount > 1
          ? `Generated ${formatShortClock(result.durationMs)} (${partCount} parts) · ${result.cues.length} cues`
          : `Generated ${formatShortClock(result.durationMs)} voiceover · ${result.cues.length} cues`
      );
    } catch (err: unknown) {
      if (isAbortError(err)) {
        setGenerationError(null);
        showFeedback('Voice generation cancelled');
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'An unexpected error occurred while generating voiceover.';
        setGenerationError(msg);
      }
    } finally {
      if (voiceAbortControllerRef.current === controller) {
        voiceAbortControllerRef.current = null;
        setIsGenerating(false);
        setIsVoiceRetrying(false);
      }
    }
  };

  const handleReAutoHighlight = () => {
    const current = draftRef.current.subtitleText;
    if (!current.trim()) return;
    const result = runAutoHighlight(current, { isSubtitleMode: true, force: true });
    updateField('subtitleText', result.text);
    showFeedback(
      result.highlightedCount > 0
        ? `Auto-highlighted ${result.highlightedCount} ${
            result.highlightedCount === 1 ? 'word' : 'words'
          }`
        : 'No highlight-worthy words found'
    );
  };

  const handleDownloadMp3 = async () => {
    if (!voiceResult?.audioBase64 || isEncodingMp3) return;
    setIsEncodingMp3(true);
    setGenerationError(null);
    try {
      const mp3Blob = await convertWavBase64ToMp3Blob(
        voiceResult.audioBase64,
        voiceResult.sampleRate,
        voiceResult.channels,
        draftRef.current.bassBoostDb
      );
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob(mp3Blob, `mbt-voiceover-${stamp}.mp3`);
      showFeedback('Saved 128 kbps MP3');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not encode MP3.';
      setGenerationError(msg);
    } finally {
      setIsEncodingMp3(false);
    }
  };

  const handleDownloadSrt = () => {
    const cleanSrt = stripHighlightMarkers(draftRef.current.subtitleText).trim();
    if (!cleanSrt) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadBlob(
      new Blob([cleanSrt], { type: 'text/plain;charset=utf-8' }),
      `mbt-captions-${stamp}.srt`
    );
    showFeedback('Saved UTF-8 .SRT');
  };

  const handleCanvasDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsCanvasDropActive(true);
  };

  const handleCanvasDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsCanvasDropActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file && isSupportedMediaFile(file)) {
      void media.selectFile(file);
      showFeedback(`Added ${file.name}`);
    }
  };

  const handleTogglePlay = async () => {
    if (isRecording) return;
    if (!audioUrl && totalDuration <= 0) return;

    if (audioUrl && audioRef.current) {
      const graph = ensureAudioGraph();
      if (graph && graph.ctx.state === 'suspended') {
        await graph.ctx.resume();
      }
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        if (audioRef.current.ended || audioRef.current.currentTime >= totalDuration - 0.05) {
          audioRef.current.currentTime = 0;
        }
        try {
          await audioRef.current.play();
          setIsPlaying(true);
        } catch {
          showFeedback('Unable to play audio');
        }
      }
      return;
    }

    if (isPlaying) {
      const elapsed =
        virtualElapsedRef.current + (performance.now() - virtualStartMsRef.current) / 1000;
      virtualElapsedRef.current = Math.min(totalDuration, elapsed);
      setIsPlaying(false);
    } else {
      if (virtualElapsedRef.current >= totalDuration - 0.05) {
        virtualElapsedRef.current = 0;
      }
      virtualStartMsRef.current = performance.now();
      setIsPlaying(true);
    }
  };

  const handleSeek = (nextSec: number) => {
    if (isRecording) return;
    const clamped = Math.max(0, Math.min(totalDuration, nextSec));
    if (audioUrl && audioRef.current) {
      audioRef.current.currentTime = clamped;
    } else {
      virtualElapsedRef.current = clamped;
      virtualStartMsRef.current = performance.now();
    }
    setCurrentTime(clamped);
  };

  const handleWaveformClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!waveformRef.current || totalDuration <= 0 || isRecording) return;
    const rect = waveformRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    handleSeek(ratio * totalDuration);
  };

  const handleStartRecording = useCallback(async () => {
    if (isRecording || !canvasRef.current) return;

    if (totalDuration <= 0 && !audioUrl && bursts.length === 0) {
      setExportModalOpen(true);
      setExportPhase('error');
      setExportStatusLabel('ভয়েস ও ক্যাপশন নেই');
      setExportError('রিল এক্সপোর্ট করার আগে আপনার স্ক্রিপ্ট থেকে ভয়েস ও ক্যাপশন তৈরি করুন।');
      showFeedback('Generate voiceover and captions first');
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      setExportModalOpen(true);
      setExportPhase('error');
      setExportStatusLabel('এক্সপোর্ট ব্যর্থ হয়েছে');
      setExportError('এই ব্রাউজারে ভিডিও রেকর্ডিং সমর্থিত নয়।');
      showFeedback('Recording unsupported in this browser');
      return;
    }

    setExportDoneReady(false);
    setExportModalOpen(true);
    setExportPhase('exporting');
    setExportError(null);
    setExportedFileName(null);
    setRecordingProgress(4);
    setExportStatusLabel('অডিও ও ফ্রেম সিঙ্ক হচ্ছে...');

    const activeFamily = getCanvasFontFamily(
      draftRef.current.font,
      stateRef.current.customAdorLoaded
    );
    const activeBaseWeight = draftRef.current.fontWeight === 'bold' ? 700 : 400;
    const activePillWeight = draftRef.current.fontWeight === 'bold' ? 700 : 600;
    await Promise.all([
      waitForFontsReady(`${activeBaseWeight} ${draftRef.current.fontSize}px ${activeFamily}`),
      waitForFontsReady(`${activePillWeight} ${draftRef.current.fontSize}px ${activeFamily}`),
    ]);

    if (media.mediaElement instanceof HTMLVideoElement) {
      media.mediaElement.currentTime = 0;
      void media.mediaElement.play().catch(() => {
        // Ignore if autoplay blocked
      });
    }

    const canvasStream = canvasRef.current.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (audioUrl && audioRef.current) {
      const graph = ensureAudioGraph();
      if (graph) {
        if (graph.ctx.state === 'suspended') {
          await graph.ctx.resume();
        }
        const audioTracks = graph.destination.stream.getAudioTracks();
        tracks.push(...audioTracks);
      }
    }

    const combinedStream = new MediaStream(tracks);
    const mimeType = pickSupportedVideoMimeType();
    recordingMimeRef.current = mimeType || 'video/webm';
    recordedChunksRef.current = [];
    isCancelledRef.current = false;

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(combinedStream, {
            mimeType,
            videoBitsPerSecond: 5_000_000,
          })
        : new MediaRecorder(combinedStream);
    } catch {
      setExportPhase('error');
      setExportStatusLabel('এক্সপোর্ট ব্যর্থ হয়েছে');
      setExportError('ভিডিও রেকর্ডার চালু করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      showFeedback('Could not start video recorder');
      return;
    }

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        recordedChunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      if (isCancelledRef.current) {
        recordedChunksRef.current = [];
        setExportModalOpen(false);
        setRecordingProgress(0);
        return;
      }

      setExportStatusLabel('ভিডিও ফাইল তৈরি হচ্ছে...');
      setRecordingProgress(99);

      const finalMime = recorder.mimeType || recordingMimeRef.current || 'video/webm';
      const blob = new Blob(recordedChunksRef.current, { type: finalMime });
      const extension = mimeToExtension(finalMime);
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const fileName = `mbt-reel-${stamp}.${extension}`;

      setExportedVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { blob, url, mimeType: finalMime, extension };
      });
      setExportedFileName(fileName);
      setRecordingProgress(100);
      setExportPhase('done');
      setExportStatusLabel('ডাউনলোড সম্পন্ন হয়েছে ✓');
      if (!isActiveRef.current || !exportModalOpenRef.current) {
        setExportDoneReady(true);
      }
      downloadBlob(blob, fileName);
      showFeedback(`Reel ready (${extension.toUpperCase()})`);
    };

    setExportedVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });

    setRecordingProgress(6);
    setIsRecording(true);
    recorder.start(250);

    if (audioUrl && audioRef.current) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      try {
        await audioRef.current.play();
        setIsPlaying(true);
      } catch {
        isCancelledRef.current = true;
        finishRecording(true);
        setExportModalOpen(true);
        setExportPhase('error');
        setExportStatusLabel('এক্সপোর্ট ব্যর্থ হয়েছে');
        setExportError('রেকর্ডিংয়ের জন্য অডিও প্লে করা যায়নি। আবার চেষ্টা করুন।');
        showFeedback('Unable to play audio for recording');
      }
    } else {
      virtualElapsedRef.current = 0;
      virtualStartMsRef.current = performance.now();
      setCurrentTime(0);
      setIsPlaying(true);
    }
  }, [audioUrl, ensureAudioGraph, finishRecording, isRecording, media.mediaElement, showFeedback]);

  const handleCancelRecording = useCallback(() => {
    isCancelledRef.current = true;
    finishRecording(true);
    setRecordingProgress(0);
    setExportModalOpen(false);
    showFeedback('Recording cancelled');
  }, [finishRecording, showFeedback]);

  const handleDownloadVideo = useCallback(() => {
    if (!exportedVideo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = exportedFileName ?? `mbt-reel-${stamp}.${exportedVideo.extension}`;
    downloadBlob(exportedVideo.blob, fileName);
    showFeedback(`Saved ${exportedVideo.extension.toUpperCase()} video`);
  }, [exportedFileName, exportedVideo, showFeedback]);

  const handleShareVideo = useCallback(async () => {
    if (!exportedVideo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = exportedFileName ?? `mbt-reel-${stamp}.${exportedVideo.extension}`;
    const outcome = await shareOrDownloadBlob(
      exportedVideo.blob,
      fileName,
      exportedVideo.mimeType
    );
    if (outcome === 'shared') {
      showFeedback('Shared video');
    } else if (outcome === 'downloaded') {
      showFeedback(`Downloaded ${exportedVideo.extension.toUpperCase()} video`);
    }
  }, [exportedFileName, exportedVideo, showFeedback]);

  // Wire top-bar primary Export button directly to Reel Video export when Reel tab is active
  useEffect(() => {
    if (!isActive) return;
    onRegisterExport(isRecording ? null : handleStartRecording);
    return () => onRegisterExport(null);
  }, [handleStartRecording, isActive, isRecording, onRegisterExport]);

  useEffect(() => {
    if (!isActive) return;
    onExportStateChange({
      label: isRecording ? `Exporting · ${Math.round(recordingProgress)}%` : 'Export Reel',
      busy: isRecording,
      disabled: isGenerating || isRecording,
    });
  }, [isActive, isGenerating, isRecording, onExportStateChange, recordingProgress]);

  useEffect(() => {
    if (restoreModalSignal === lastRestoreSignalRef.current) return;
    lastRestoreSignalRef.current = restoreModalSignal;
    if (isRecording || exportedVideo || exportError) {
      setExportModalOpen(true);
      setExportDoneReady(false);
    }
  }, [restoreModalSignal, isRecording, exportedVideo, exportError]);

  useEffect(() => {
    if (!onBackgroundJobChange) return;
    if (isGenerating) {
      onBackgroundJobChange('voice', {
        id: 'reel-voice',
        targetMode: 'video',
        active: true,
        done: false,
        retrying: isVoiceRetrying,
        compactText: voiceCompactStatus,
      });
    } else if (voiceDoneReady) {
      onBackgroundJobChange('voice', {
        id: 'reel-voice',
        targetMode: 'video',
        active: false,
        done: true,
        compactText: 'Reel Voice ✓',
      });
    } else {
      onBackgroundJobChange('voice', null);
    }
  }, [onBackgroundJobChange, isGenerating, isVoiceRetrying, voiceCompactStatus, voiceDoneReady]);

  useEffect(() => {
    if (!onBackgroundJobChange) return;
    if (isRecording) {
      onBackgroundJobChange('export', {
        id: 'reel-export',
        targetMode: 'video',
        active: true,
        done: false,
        isExportModalMinimized: !exportModalOpen,
        compactText: `Reel ${Math.round(recordingProgress)}%`,
      });
    } else if (exportDoneReady && !exportModalOpen) {
      onBackgroundJobChange('export', {
        id: 'reel-export',
        targetMode: 'video',
        active: false,
        done: true,
        isExportModalMinimized: true,
        compactText: 'Reel Ready ✓',
      });
    } else {
      onBackgroundJobChange('export', null);
    }
  }, [onBackgroundJobChange, isRecording, recordingProgress, exportModalOpen, exportDoneReady]);

  const fontFamily =
    draft.font === 'ador'
      ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
      : '"Hind Siliguri", "Anek Bangla", sans-serif';

  // Modular Panel Sections (shared cleanly between Desktop docks and Mobile drawers)
  const scriptSection = (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="reel-script-text" className="text-sm font-semibold text-[#1F2937]">
          Narration Script
        </label>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCycleSample}
            className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white text-[11px] font-medium text-[#1F2937] hover:bg-[#FEF9C3] cursor-pointer whitespace-nowrap"
          >
            Sample
          </button>
          <button
            type="button"
            onClick={() => updateField('scriptText', '')}
            aria-label="Clear script"
            className="h-7 w-7 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <textarea
        id="reel-script-text"
        value={draft.scriptText}
        onChange={(e) => updateField('scriptText', e.target.value)}
        rows={7}
        placeholder="এখানে আপনার বাংলা বা মিশ্র স্ক্রিপ্ট লিখুন বা পেস্ট করুন..."
        style={{
          fontFamily,
          fontWeight: draft.fontWeight === 'bold' ? 700 : 400,
        }}
        className="w-full rounded-xl border border-[#FDE047] bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/30 resize-y"
      />

      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[#4B5563] font-mono tabular-nums">
        <span>
          {scriptMetrics.words}w · ~{formatShortClock(scriptMetrics.estSec * 1000)}
          {scriptMetrics.parts > 1 ? ` · ${scriptMetrics.parts} parts` : ''}
        </span>
        <span>{savedApiKey ? 'API Connected' : 'No API Key'}</span>
      </div>

      {!savedApiKey && !generationError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#EAB308] bg-[#FFFBEB] px-3 py-2 text-xs text-[#713F12]">
          <div className="flex items-center gap-1.5 min-w-0">
            <KeyRound className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
            <span className="truncate">Connect Gemini API key</span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-7 px-2.5 rounded-lg bg-[#1F2937] hover:bg-[#374151] text-[#FEFCE8] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            Settings
          </button>
        </div>
      )}

      {generationError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
            <span className="break-words">{generationError}</span>
          </div>
          <button
            type="button"
            onClick={() => setGenerationError(null)}
            aria-label="Dismiss error"
            className="text-red-600 hover:text-red-800 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Locked Single-Speaker Voice Identity & Pace */}
      <div className="rounded-xl border border-[#FDE047] bg-[#FEF9C3]/65 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#1F2937] inline-flex items-center gap-1">
            <Lock className="w-3 h-3 text-[#854D0E]" />
            <span>Voice Identity</span>
          </span>
          <span className="text-[10px] font-medium text-[#713F12] whitespace-nowrap">
            {isGenerating ? `Locked: ${draft.voiceId}` : 'Single-Speaker Lock'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="Voice speaker"
            value={draft.voiceId}
            disabled={isGenerating || isRecording}
            onChange={(e) => updateField('voiceId', e.target.value as VoiceId)}
            className="h-8 w-full min-w-0 rounded-lg border border-[#EAB308]/80 bg-white px-2 text-xs font-medium text-[#1F2937] focus:outline-none focus:border-[#854D0E] disabled:opacity-60 cursor-pointer"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} ({v.tag})
              </option>
            ))}
          </select>

          <select
            aria-label="Voice style"
            value={draft.voiceStyle}
            disabled={isGenerating || isRecording}
            onChange={(e) => updateField('voiceStyle', e.target.value as VoiceStyleChoice)}
            className="h-8 w-full min-w-0 rounded-lg border border-[#EAB308]/80 bg-white px-2 text-xs font-medium text-[#1F2937] focus:outline-none focus:border-[#854D0E] disabled:opacity-60 cursor-pointer"
          >
            {VOICE_STYLE_OPTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2.5">
          <label
            htmlFor="reel-voice-rate"
            className="text-[11px] font-medium text-[#4B5563] whitespace-nowrap"
          >
            Pace
          </label>
          <input
            id="reel-voice-rate"
            type="range"
            min={0.85}
            max={1.15}
            step={0.05}
            value={draft.speakingRate}
            disabled={isGenerating || isRecording}
            onChange={(e) => updateField('speakingRate', Number(e.target.value))}
            className="studio-slider flex-1 disabled:opacity-60"
          />
          <span className="font-mono text-[11px] text-[#713F12] tabular-nums whitespace-nowrap">
            {draft.speakingRate.toFixed(2)}x
          </span>
        </div>
      </div>

      <div className="flex items-stretch gap-2">
        <button
          type="button"
          onClick={() => void handleGenerateVoiceover()}
          disabled={isGenerating || isRecording}
          className="flex-1 min-h-10 py-2 px-4 rounded-xl bg-[#1F2937] hover:bg-[#374151] disabled:opacity-60 disabled:cursor-not-allowed text-[#FEFCE8] text-xs font-semibold inline-flex items-center justify-center gap-2 text-center leading-snug transition-colors cursor-pointer"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-[#FDE047] shrink-0" />
              <span>{generationProgress}</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-[#FDE047] shrink-0" />
              <span>Generate Voice &amp; Captions</span>
            </>
          )}
        </button>
        {isGenerating && (
          <button
            type="button"
            onClick={handleCancelVoiceGeneration}
            aria-label="Cancel voice generation"
            className="min-h-10 px-3 rounded-xl border border-red-300 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 inline-flex items-center justify-center cursor-pointer whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );

  const voiceAndCuesSection = (
    <div className="space-y-4">
      {voiceResult && audioUrl ? (
        <div className="space-y-3 rounded-xl border border-[#FDE047] bg-white/80 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#1F2937] tabular-nums">
              Voiceover ({voiceResult.voiceId ?? draft.voiceId}) ·{' '}
              {formatShortClock(voiceResult.durationMs)}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleDownloadMp3()}
                disabled={isEncodingMp3}
                className="h-7 px-2 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isEncodingMp3 ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3 text-[#854D0E]" />
                )}
                <span>MP3</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadSrt}
                className="h-7 px-2 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3 h-3 text-[#854D0E]" />
                <span>SRT</span>
              </button>
              <button
                type="button"
                onClick={clearGeneratedAudio}
                aria-label="Clear generated audio"
                className="h-7 w-7 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div
            ref={waveformRef}
            onClick={handleWaveformClick}
            role="presentation"
            className="h-10 flex items-center gap-[2px] cursor-pointer select-none"
          >
            {voiceResult.waveformPeaks.map((peak, idx) => {
              const barPos = idx / voiceResult.waveformPeaks.length;
              const played = barPos <= progressRatio;
              return (
                <div
                  key={idx}
                  className={`flex-1 rounded-full transition-colors duration-75 ${
                    played ? 'bg-[#854D0E]' : 'bg-[#FDE047]'
                  }`}
                  style={{ height: `${Math.max(14, Math.round(peak * 100))}%` }}
                />
              );
            })}
          </div>

          <div className="space-y-1 pt-2 border-t border-[#FDE047]/70">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="reel-bass-boost" className="font-medium text-[#1F2937]">
                Bass Boost (120 Hz)
              </label>
              <div className="flex items-center gap-2">
                {draft.bassBoostDb > 0 && (
                  <button
                    type="button"
                    onClick={() => updateField('bassBoostDb', 0)}
                    className="text-[11px] font-medium text-[#854D0E] hover:text-[#713F12] cursor-pointer"
                  >
                    Reset
                  </button>
                )}
                <span className="font-mono text-[#713F12] tabular-nums">
                  +{draft.bassBoostDb.toFixed(1)} dB
                </span>
              </div>
            </div>
            <input
              id="reel-bass-boost"
              type="range"
              min={0}
              max={12}
              step={0.5}
              value={draft.bassBoostDb}
              onChange={(e) => updateField('bassBoostDb', Number(e.target.value))}
              className="studio-slider"
            />
          </div>
        </div>
      ) : (
        <p className="text-xs text-[#713F12]/80">
          {isGenerating
            ? 'Previous captions cleared. Generating new voiceover and timed cues...'
            : 'Generate a voiceover from your script to unlock waveform scrubbing, MP3/SRT download, and 120 Hz bass boost.'}
        </p>
      )}

      {bursts.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-[#4B5563]">
            <span className="font-semibold text-[#1F2937]">
              {draft.wordsPerChunk === 'auto' ? 'Timed Cues' : 'Word Bursts'}
            </span>
            <span className="tabular-nums">
              {bursts.length} items
              {skippedPunctuationCount > 0 ? ` · ${skippedPunctuationCount} skipped` : ''}
            </span>
          </div>
          <div className="divide-y divide-[#FDE047]/70 border-t border-b border-[#FDE047] max-h-[240px] overflow-y-auto">
            {bursts.map((burst) => {
              const active = activeBurst?.id === burst.id;
              return (
                <button
                  key={burst.id}
                  type="button"
                  onClick={() => {
                    const safeOffset = Math.min(0.015, (burst.endSec - burst.startSec) * 0.2);
                    handleSeek(Math.max(0, burst.startSec - draft.syncOffsetMs / 1000 + safeOffset));
                  }}
                  className={`w-full py-2 px-1.5 text-left flex items-baseline justify-between gap-2 transition-colors cursor-pointer ${
                    active ? 'bg-[#FEF08A]/80' : 'hover:bg-[#FEF9C3]'
                  }`}
                >
                  <span className="font-mono text-[11px] text-[#713F12] tabular-nums shrink-0">
                    {formatTimeShort(burst.startSec)}
                  </span>
                  <span
                    className={`flex-1 text-xs truncate ${
                      active ? 'text-[#1F2937] font-semibold' : 'text-[#4B5563]'
                    }`}
                  >
                    {burst.text}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  const highlightSection = (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5563] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draft.autoHighlightOnUpload}
              onChange={(e) => updateField('autoHighlightOnUpload', e.target.checked)}
              className="w-3.5 h-3.5 accent-[#1F2937] rounded cursor-pointer"
            />
            <span>Auto-Highlight</span>
          </label>
          <button
            type="button"
            onClick={handleReAutoHighlight}
            disabled={!draft.subtitleText.trim()}
            className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <Wand2 className="w-3 h-3 text-[#854D0E]" />
            <span>Re-Auto</span>
          </button>
        </div>

        <HighlightWordBar
          text={draft.subtitleText}
          onChangeText={(nextText) => updateField('subtitleText', nextText)}
          highlightColor={draft.highlightColor}
          font={draft.font}
          isSubtitleMode
        />
      </div>

      <HighlightColorPicker
        value={draft.highlightColor}
        onChange={(hex) => updateField('highlightColor', hex)}
      />
    </div>
  );

  const motionAndTimingSection = (
    <div className="space-y-4">
      {/* Audio-Text Sync Offset */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="sync-offset-number" className="text-xs font-semibold text-[#1F2937]">
            Sync Offset
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="sync-offset-number"
              type="number"
              min={-5000}
              max={5000}
              step={50}
              value={draft.syncOffsetMs}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isFinite(next)) {
                  updateField('syncOffsetMs', Math.max(-5000, Math.min(5000, next)));
                }
              }}
              className="w-20 h-7 px-2 rounded-lg border border-[#FDE047] bg-white text-right font-mono text-xs text-[#1F2937] tabular-nums focus:outline-none focus:border-[#EAB308]"
            />
            <span className="text-[11px] font-mono text-[#4B5563]">ms</span>
            {draft.syncOffsetMs !== 0 && (
              <button
                type="button"
                onClick={() => updateField('syncOffsetMs', 0)}
                className="text-[11px] text-[#854D0E] hover:text-[#713F12] font-medium cursor-pointer"
              >
                Zero
              </button>
            )}
          </div>
        </div>
        <input
          type="range"
          min={-5000}
          max={5000}
          step={50}
          value={draft.syncOffsetMs}
          onChange={(e) => updateField('syncOffsetMs', Number(e.target.value))}
          aria-label="Audio-text sync offset slider"
          className="studio-slider"
        />
        <div className="flex items-center justify-between text-[10px] font-mono text-[#713F12]/80 tabular-nums">
          <span>-5000 ms</span>
          <span>0</span>
          <span>+5000 ms</span>
        </div>
      </div>

      {/* Words on Screen */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#1F2937]">Words on Screen</span>
          <span className="text-[11px] font-mono text-[#713F12] tabular-nums">
            {bursts.length} bursts
          </span>
        </div>
        <div className="grid grid-cols-7 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
          {WORDS_PER_CHUNK_OPTIONS.map((opt) => {
            const active = draft.wordsPerChunk === opt.value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => updateField('wordsPerChunk', opt.value)}
                className={`h-8 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  active ? 'bg-[#1F2937] text-[#FEFCE8]' : 'text-[#4B5563] hover:text-[#1F2937]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Kinetic Motion */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#1F2937]">Kinetic Motion</span>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#4B5563] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draft.enableDriftExit}
              onChange={(e) => updateField('enableDriftExit', e.target.checked)}
              className="w-3.5 h-3.5 accent-[#1F2937] rounded cursor-pointer"
            />
            <span>Drift Exit</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
          {([
            { value: 'auto', label: 'Auto Varied' },
            { value: 'manual', label: 'Manual Preset' },
          ] as Array<{ value: MotionMode; label: string }>).map((opt) => {
            const active = draft.motionMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateField('motionMode', opt.value)}
                className={`h-8 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                  active ? 'bg-[#1F2937] text-[#FEFCE8]' : 'text-[#4B5563] hover:text-[#1F2937]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {draft.motionMode === 'manual' && (
          <div className="grid grid-cols-2 gap-1.5">
            {MOTION_PRESET_OPTIONS.map((preset) => {
              const active = draft.motionPreset === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => updateField('motionPreset', preset.value as MotionPreset)}
                  className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                      : 'border-[#FDE047] bg-white text-[#1F2937] hover:bg-[#FEF9C3]'
                  }`}
                >
                  <span className="text-[11px] font-semibold block truncate">{preset.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Font, Text Size & Mic */}
      <div className="space-y-3 pt-1 border-t border-[#FDE047]/80">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
          {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
            const active = draft.font === fontOption;
            return (
              <button
                key={fontOption}
                type="button"
                onClick={() => updateField('font', fontOption)}
                className={`h-8 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  active ? 'bg-[#1F2937] text-[#FEFCE8]' : 'text-[#4B5563] hover:text-[#1F2937]'
                }`}
              >
                {fontOption === 'ador' ? 'Ador Noirrit' : 'Hind Siliguri'}
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] font-semibold text-[#1F2937] block">Font Weight</span>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
            {([
              { value: 'regular', label: 'সাধারণ (Regular)' },
              { value: 'bold', label: 'বোল্ড (Bold)' },
            ] as Array<{ value: FontWeightChoice; label: string }>).map((weightOpt) => {
              const active = draft.fontWeight === weightOpt.value;
              return (
                <button
                  key={weightOpt.value}
                  type="button"
                  onClick={() => updateField('fontWeight', weightOpt.value)}
                  className={`h-8 rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap ${
                    weightOpt.value === 'bold' ? 'font-bold' : 'font-normal'
                  } ${
                    active ? 'bg-[#1F2937] text-[#FEFCE8]' : 'text-[#4B5563] hover:text-[#1F2937]'
                  }`}
                >
                  {weightOpt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex-1 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="reel-font-size" className="font-medium text-[#1F2937]">
                Text Size
              </label>
              <span className="font-mono text-[#4B5563] tabular-nums">{draft.fontSize} px</span>
            </div>
            <input
              id="reel-font-size"
              type="range"
              min={38}
              max={94}
              step={2}
              value={draft.fontSize}
              onChange={(e) => updateField('fontSize', Number(e.target.value))}
              className="studio-slider"
            />
          </div>

          <button
            type="button"
            onClick={() => updateField('showMicGraphic', !draft.showMicGraphic)}
            className={`h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              draft.showMicGraphic
                ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
            }`}
          >
            {draft.showMicGraphic ? (
              <Mic className="w-3.5 h-3.5 text-[#FDE047]" />
            ) : (
              <MicOff className="w-3.5 h-3.5 text-[#4B5563]" />
            )}
            <span>Mic</span>
          </button>
        </div>
      </div>
    </div>
  );

  const mediaSection = (
    <div className="space-y-5">
      <BackgroundStudioPanel
        mode="reel"
        prefs={draft}
        asset={media.asset}
        highlightColor={draft.highlightColor}
        isRemovingBg={media.isRemovingBg}
        bgProgress={media.bgProgress}
        bgStatusNote={media.bgStatusNote}
        onUpdatePrefs={updateMediaPrefs}
        onApplyShuffle={handleApplyShuffle}
        onSelectFile={(file) => void media.selectFile(file)}
        onRemoveMedia={media.clearMedia}
        onRemoveBackground={media.removeBackground}
        onRestoreOriginal={() => void media.restoreOriginal()}
      />

      <hr className="border-[#FDE047]/80" />

      <LogoSetupPanel
        prefs={logoPrefs}
        assets={logoAssets}
        removingSlot={removingLogoSlot}
        bgProgress={logoBgProgress}
        notes={logoNotes}
        onUpdatePrefs={onUpdateLogoPrefs}
        onSelectFile={onSelectLogoFile}
        onRemoveLogo={onRemoveLogo}
        onRemoveBackground={onRemoveLogoBackground}
        onRestoreOriginal={onRestoreOriginalLogo}
      />
    </div>
  );

  const renderMobileDrawerContent = () => {
    switch (mobileTab) {
      case 'script':
        return scriptSection;
      case 'voice':
        return voiceAndCuesSection;
      case 'highlight':
        return highlightSection;
      case 'motion':
        return motionAndTimingSection;
      case 'media':
        return mediaSection;
      default:
        return null;
    }
  };

  return (
    <section className="h-full w-full max-w-full min-h-0 min-w-0 flex flex-col lg:grid lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(280px,340px)] xl:grid-cols-[minmax(280px,340px)_minmax(0,1fr)_minmax(300px,360px)] overflow-hidden">
      <audio
        ref={audioRef}
        src={audioUrl ?? undefined}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setAudioDuration(d);
        }}
        onEnded={() => {
          if (isRecording) {
            finishRecording(false);
          } else {
            setIsPlaying(false);
          }
        }}
        className="hidden"
      />

      {/* Desktop Left Dock: Text-Only Script, Voice Generation, Waveform & Timed Cues */}
      <aside className="hidden lg:flex lg:flex-col min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-r border-[#FDE047] bg-[#FFFBEB]/85 p-5 space-y-5">
        {scriptSection}
        <hr className="border-[#FDE047]/80" />
        {voiceAndCuesSection}
      </aside>

      {/* Center Live 9:16 Stage (Desktop Center Column & Mobile Pinned Preview) */}
      <div className="flex-1 min-h-0 min-w-0 w-full flex flex-col items-center justify-center px-3 sm:px-5 py-2 lg:py-4 overflow-hidden bg-[#FEFCE8]">
        <div className="flex-1 min-h-0 min-w-0 w-full flex items-center justify-center p-1 sm:p-1.5 overflow-hidden [container-type:size]">
          <div
            onDragOver={handleCanvasDragOver}
            onDragLeave={() => setIsCanvasDropActive(false)}
            onDrop={handleCanvasDrop}
            className={`aspect-[9/16] max-w-full max-h-full w-[min(calc(100cqw-10px),calc((100cqh-10px)*9/16))] h-[min(calc(100cqh-10px),calc((100cqw-10px)*16/9))] rounded-2xl overflow-hidden transition-all shadow-[0_14px_38px_-18px_rgba(133,77,14,0.3)] ${
              isCanvasDropActive
                ? 'border-2 border-[#854D0E] ring-4 ring-[#FDE047]/60'
                : 'border border-[#EAB308]/80'
            }`}
          >
            <canvas
              ref={canvasRef}
              width={REEL_WIDTH}
              height={REEL_HEIGHT}
              aria-label="9:16 kinetic typography reel preview"
              className={`w-full h-full block touch-none ${
                media.mediaElement && !isRecording ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
              {...gestures}
            />
          </div>
        </div>

        {/* Compact Pinned Transport & Export Bar */}
        <div className="shrink-0 w-full max-w-[380px] mt-2 space-y-1.5">
          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDuration)}
            step={0.05}
            value={Math.min(currentTime, totalDuration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={isRecording || totalDuration <= 0}
            aria-label="Seek timeline"
            className="studio-slider"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleTogglePlay()}
              disabled={isRecording || totalDuration <= 0}
              className="h-9 px-3.5 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#374151] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSeek(currentTime - 5)}
              disabled={isRecording || totalDuration <= 0}
              aria-label="Rewind 5 seconds"
              className="h-9 w-9 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center hover:bg-[#FEF08A] disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleSeek(currentTime + 5)}
              disabled={isRecording || totalDuration <= 0}
              aria-label="Forward 5 seconds"
              className="h-9 w-9 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center hover:bg-[#FEF08A] disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            <span className="ml-auto font-mono text-[11px] text-[#4B5563] tabular-nums whitespace-nowrap">
              {formatTimeShort(currentTime)} / {formatTimeShort(totalDuration)}
            </span>

            {!isRecording ? (
              <button
                type="button"
                onClick={() => void handleStartRecording()}
                title="Export 9:16 Reel Video"
                className="hidden sm:inline-flex h-9 px-3 rounded-xl bg-[#854D0E] hover:bg-[#713F12] text-white text-xs font-semibold items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Record</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCancelRecording}
                className="h-9 px-3 rounded-xl border border-red-300 bg-red-50 text-xs font-semibold text-red-700 inline-flex items-center gap-1 hover:bg-red-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>{Math.round(recordingProgress)}%</span>
              </button>
            )}
          </div>

          {exportedVideo && !isRecording && (
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleDownloadVideo}
                className="flex-1 h-8 px-3 rounded-lg bg-[#1F2937] text-[#FEFCE8] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#374151] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {exportedVideo.extension.toUpperCase()}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleShareVideo()}
                className="h-8 px-3 rounded-lg border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#FEF08A] cursor-pointer whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px] text-[#713F12] min-h-[16px]">
            <span className="tabular-nums truncate">
              {activeBurst
                ? `Cue ${activeBurst.cueIndex + 1} · ${activeBurst.words.length}w · ${
                    MOTION_PRESET_OPTIONS.find((o) => o.value === activeBurst.motion.preset)
                      ?.label ?? activeBurst.motion.preset
                  }`
                : '1080 × 1920 · 9:16'}
            </span>
            {feedback && (
              <span className="text-[#854D0E] font-medium truncate">{feedback}</span>
            )}
          </div>
        </div>
      </div>

      {/* Desktop Right Inspector: Sync, Words/Chunk, Motion, Font, Highlights & Media/BG Removal */}
      <aside className="hidden lg:flex lg:flex-col min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-l border-[#FDE047] bg-[#FFFBEB]/85 p-5 space-y-5">
        {motionAndTimingSection}
        <hr className="border-[#FDE047]/80" />
        {highlightSection}
        <hr className="border-[#FDE047]/80" />
        {mediaSection}
      </aside>

      {/* Mobile Bottom Docked 5-Tab Bar + Collapsible Drawer */}
      <MobileDrawerBar
        activeTab={mobileTab}
        onSelectTab={setMobileTab}
        drawerTitle={mobileTab ? REEL_DRAWER_TITLES[mobileTab] : ''}
      >
        {renderMobileDrawerContent()}
      </MobileDrawerBar>

      {/* Non-dismissible Export Progress Modal with Auto-Hashtags */}
      <ExportProgressModal
        open={exportModalOpen && isActive}
        mode="reel"
        phase={exportPhase}
        progress={recordingProgress}
        statusLabel={exportStatusLabel}
        errorMessage={exportError}
        sourceText={draft.scriptText || draft.subtitleText}
        fileName={exportedFileName}
        onDownloadAgain={handleDownloadVideo}
        onShare={handleShareVideo}
        onMinimizeToBackground={() => setExportModalOpen(false)}
        onClose={() => {
          setExportModalOpen(false);
          setExportDoneReady(false);
        }}
        onCancelExport={isRecording ? handleCancelRecording : undefined}
      />
    </section>
  );
}
