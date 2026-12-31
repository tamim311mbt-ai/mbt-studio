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
import { SAMPLE_BENGALI_SCRIPTS } from '../data/sampleScripts';
import { useCanvasMediaGestures } from '../hooks/useCanvasMediaGestures';
import type { ActiveLogoAsset } from '../hooks/useLogoAsset';
import { useMediaAsset } from '../hooks/useMediaAsset';
import {
  MOTION_PRESET_OPTIONS,
  type FontChoice,
  type LogoPrefs,
  type MediaTransformPrefs,
  type MotionMode,
  type MotionPreset,
  type StudioGenerationResponse,
  type SurfaceChoice,
  type VideoDraft,
  type WordsPerChunk,
} from '../types';
import { runAutoHighlight } from '../utils/autoHighlight';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { waitForFontsReady } from '../utils/fonts';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import { convertWavBase64ToMp3Blob } from '../utils/mp3Encoder';
import { buildReelBursts, findActiveBurst } from '../utils/reelChunks';
import { drawReelFrame, REEL_HEIGHT, REEL_WIDTH } from '../utils/reelRenderer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { formatShortClock } from '../utils/srtFormat';
import {
  generateVoiceAndCaptionsInBrowser,
  splitScriptIntoChunks,
} from '../utils/standaloneGemini';
import { formatTimeShort, parseSubtitles } from '../utils/subtitleParser';
import { stripHighlightMarkers } from '../utils/textParser';
import { HighlightColorPicker } from './HighlightColorPicker';
import { HighlightWordBar } from './HighlightWordBar';
import { LogoSetupPanel } from './LogoSetupPanel';
import { MediaLayerPanel } from './MediaLayerPanel';

const WORDS_PER_CHUNK_OPTIONS: Array<{ value: WordsPerChunk; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 4, label: '4' },
  { value: 5, label: '5' },
  { value: 6, label: '6' },
];

interface ReelStudioProps {
  draft: VideoDraft;
  onChange: (next: VideoDraft) => void;
  customAdorLoaded: boolean;
  resetToken: number;
  logoPrefs: LogoPrefs;
  logoAsset: ActiveLogoAsset | null;
  logoElement: HTMLImageElement | null;
  isRemovingLogoBg: boolean;
  logoBgProgress: BgRemovalProgress | null;
  logoNote: string | null;
  onUpdateLogoPrefs: (patch: Partial<LogoPrefs>) => void;
  onSelectLogoFile: (file: File) => void;
  onRemoveLogo: () => void;
  onRemoveLogoBackground: () => void;
  onRestoreOriginalLogo: () => void;
  savedApiKey: string;
  onOpenSettings: () => void;
}

interface AudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  bassFilter: BiquadFilterNode;
  limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
  destination: MediaStreamAudioDestinationNode;
}

const SURFACE_OPTIONS: Array<{ value: SurfaceChoice; label: string; swatch: string }> = [
  { value: 'soft', label: 'Yellow', swatch: '#FEF9C3' },
  { value: 'cream', label: 'Cream', swatch: '#FFFBEB' },
  { value: 'white', label: 'White', swatch: '#FFFFFF' },
  { value: 'dark', label: 'Ink', swatch: '#1F2937' },
];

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
  draft,
  onChange,
  customAdorLoaded,
  resetToken,
  logoPrefs,
  logoAsset,
  logoElement,
  isRemovingLogoBg,
  logoBgProgress,
  logoNote,
  onUpdateLogoPrefs,
  onSelectLogoFile,
  onRemoveLogo,
  onRemoveLogoBackground,
  onRestoreOriginalLogo,
  savedApiKey,
  onOpenSettings,
}: ReelStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef(draft);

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
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [isEncodingMp3, setIsEncodingMp3] = useState(false);

  const [voiceResult, setVoiceResult] = useState<StudioGenerationResponse | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingProgress, setRecordingProgress] = useState(0);
  const [isCanvasDropActive, setIsCanvasDropActive] = useState(false);
  const [exportedVideo, setExportedVideo] = useState<{
    blob: Blob;
    url: string;
    mimeType: string;
    extension: string;
  } | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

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
    (patch: Partial<MediaTransformPrefs>) => {
      onChange({ ...draftRef.current, ...patch });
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
    if (cues.length === 0) return 6;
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
    logoElement,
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
      logoElement,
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
    logoElement,
    logoPrefs,
  ]);

  const clearGeneratedAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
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

  // Wipe in-memory media on 15-minute auto-cleanup trigger
  useEffect(() => {
    if (resetToken === 0) return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      isCancelledRef.current = true;
      mediaRecorderRef.current.stop();
    }
    clearGeneratedAudio();
    setGenerationError(null);
    setIsRecording(false);
    setRecordingProgress(0);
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
          setRecordingProgress(Math.min(100, (rawTime / curDuration) * 100));
        }
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    void waitForFontsReady().then(() => {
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

    setIsGenerating(true);
    setGenerationProgress('Synthesizing Charon voiceover...');
    setGenerationError(null);

    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setCurrentTime(0);
    virtualElapsedRef.current = 0;

    try {
      const result = await generateVoiceAndCaptionsInBrowser(
        trimmedScript,
        trimmedKey,
        setGenerationProgress
      );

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

      // Feed generated SRT cues straight into the Reel renderer with optional smart auto-highlight
      const nextSubtitleText = draftRef.current.autoHighlightOnUpload
        ? runAutoHighlight(result.srt, { isSubtitleMode: true }).text
        : result.srt;

      updateField('subtitleText', nextSubtitleText);
      const partCount = splitScriptIntoChunks(trimmedScript).length;
      showFeedback(
        partCount > 1
          ? `Generated ${formatShortClock(result.durationMs)} (${partCount} parts) · ${result.cues.length} cues`
          : `Generated ${formatShortClock(result.durationMs)} voiceover · ${result.cues.length} cues`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while generating voiceover.';
      setGenerationError(msg);
    } finally {
      setIsGenerating(false);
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

  const handleRestart = () => {
    if (isRecording) return;
    if (audioUrl && audioRef.current) {
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
    } else {
      virtualElapsedRef.current = 0;
      virtualStartMsRef.current = performance.now();
      setCurrentTime(0);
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

  const handleStartRecording = async () => {
    if (isRecording || !canvasRef.current) return;

    if (typeof MediaRecorder === 'undefined') {
      showFeedback('Recording unsupported in this browser');
      return;
    }

    await waitForFontsReady();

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
        return;
      }

      const finalMime = recorder.mimeType || recordingMimeRef.current || 'video/webm';
      const blob = new Blob(recordedChunksRef.current, { type: finalMime });
      const extension = mimeToExtension(finalMime);
      const url = URL.createObjectURL(blob);

      setExportedVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { blob, url, mimeType: finalMime, extension };
      });
      setRecordingProgress(100);
      showFeedback(`Reel ready (${extension.toUpperCase()})`);
    };

    setExportedVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });

    setRecordingProgress(0);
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
        showFeedback('Unable to play audio for recording');
      }
    } else {
      virtualElapsedRef.current = 0;
      virtualStartMsRef.current = performance.now();
      setCurrentTime(0);
      setIsPlaying(true);
    }
  };

  const handleCancelRecording = () => {
    isCancelledRef.current = true;
    finishRecording(true);
    setRecordingProgress(0);
    showFeedback('Recording cancelled');
  };

  const handleDownloadVideo = () => {
    if (!exportedVideo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadBlob(exportedVideo.blob, `mbt-reel-${stamp}.${exportedVideo.extension}`);
    showFeedback(`Saved ${exportedVideo.extension.toUpperCase()} video`);
  };

  const handleShareVideo = async () => {
    if (!exportedVideo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const outcome = await shareOrDownloadBlob(
      exportedVideo.blob,
      `mbt-reel-${stamp}.${exportedVideo.extension}`,
      exportedVideo.mimeType
    );
    if (outcome === 'shared') {
      showFeedback('Shared video');
    } else if (outcome === 'downloaded') {
      showFeedback(`Downloaded ${exportedVideo.extension.toUpperCase()} video`);
    }
  };

  const fontFamily =
    draft.font === 'ador'
      ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
      : '"Hind Siliguri", "Anek Bangla", sans-serif';

  return (
    <section className="w-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Live 9:16 Vertical Preview Column */}
        <div className="lg:col-span-5 flex flex-col items-center lg:sticky lg:top-24">
          <div
            onDragOver={handleCanvasDragOver}
            onDragLeave={() => setIsCanvasDropActive(false)}
            onDrop={handleCanvasDrop}
            className={`w-full max-w-[330px] aspect-[9/16] rounded-2xl overflow-hidden transition-all shadow-[0_14px_38px_-18px_rgba(133,77,14,0.3)] ${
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

          <div className="w-full max-w-[330px] mt-4 space-y-2.5">
            <input
              type="range"
              min={0}
              max={Math.max(0.1, totalDuration)}
              step={0.05}
              value={Math.min(currentTime, totalDuration)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              disabled={isRecording}
              aria-label="Seek timeline"
              className="studio-slider"
            />

            <div className="flex items-center justify-between text-xs text-[#4B5563] font-mono tabular-nums">
              <span>{formatTimeShort(currentTime)}</span>
              <span>{formatTimeShort(totalDuration)}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                disabled={isRecording}
                className="flex-1 h-10 px-4 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#374151] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSeek(currentTime - 5)}
                disabled={isRecording}
                aria-label="Rewind 5 seconds"
                className="h-10 w-10 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center transition-colors hover:bg-[#FEF08A] disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleSeek(currentTime + 5)}
                disabled={isRecording}
                aria-label="Forward 5 seconds"
                className="h-10 w-10 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center transition-colors hover:bg-[#FEF08A] disabled:opacity-50 cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
              </button>
            </div>

            {!isRecording ? (
              <button
                type="button"
                onClick={() => void handleStartRecording()}
                className="w-full h-11 px-4 rounded-xl bg-[#854D0E] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#713F12] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FEFCE8] cursor-pointer whitespace-nowrap"
              >
                <Video className="w-4 h-4 shrink-0" />
                <span>Export Reel Video</span>
              </button>
            ) : (
              <div className="space-y-2 pt-1">
                <div className="w-full h-2 rounded-full bg-[#FEF08A] overflow-hidden">
                  <div
                    className="h-full bg-[#854D0E] transition-[width] duration-100"
                    style={{ width: `${recordingProgress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#854D0E] tabular-nums">
                    Recording · {Math.round(recordingProgress)}%
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelRecording}
                    className="h-8 px-3 rounded-lg border border-red-300 bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1.5 hover:bg-red-100 cursor-pointer whitespace-nowrap"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
            )}

            {exportedVideo && !isRecording && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleDownloadVideo}
                  className="flex-1 h-10 px-4 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#374151] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download {exportedVideo.extension.toUpperCase()}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareVideo()}
                  className="h-10 px-4 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#FEF08A] cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>Share</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-[#4B5563] pt-0.5 min-h-[18px]">
              <span className="tabular-nums">1080 × 1920 px · 9:16</span>
              {feedback && (
                <span className="text-[#854D0E] font-medium truncate ml-2">{feedback}</span>
              )}
            </div>

            {activeBurst && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#713F12] tabular-nums">
                <span>
                  Cue {activeBurst.cueIndex + 1}
                  {activeBurst.totalChunksInCue > 1
                    ? ` · Chunk ${activeBurst.chunkIndex + 1}/${activeBurst.totalChunksInCue}`
                    : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeBurst.words.length}{' '}
                  {activeBurst.words.length === 1 ? 'word' : 'words'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#1F2937]">
                  {MOTION_PRESET_OPTIONS.find((o) => o.value === activeBurst.motion.preset)
                    ?.label ?? activeBurst.motion.preset}
                </span>
                <span aria-hidden="true">({activeBurst.motion.direction})</span>
              </div>
            )}
          </div>
        </div>

        {/* Controls Column (Text-Only Auto-Voiceover & Auto-Subtitle Pipeline) */}
        <div className="lg:col-span-7 w-full space-y-6 rounded-2xl border border-[#FDE047] bg-[#FEF9C3]/55 p-5 sm:p-6">
          {/* Script Input & Auto-Voiceover Generator */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label htmlFor="reel-script-text" className="text-sm font-semibold text-[#1F2937]">
                  Narration Script
                </label>
                <p className="text-xs text-[#4B5563]">
                  Enter text to auto-generate Charon voiceover &amp; timed Bengali captions.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCycleSample}
                  className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] hover:bg-[#FEF9C3] cursor-pointer whitespace-nowrap"
                >
                  Cycle Sample
                </button>
                <button
                  type="button"
                  onClick={() => updateField('scriptText', '')}
                  aria-label="Clear script"
                  className="h-8 w-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <textarea
              id="reel-script-text"
              value={draft.scriptText}
              onChange={(e) => updateField('scriptText', e.target.value)}
              rows={6}
              placeholder="এখানে আপনার বাংলা বা মিশ্র স্ক্রিপ্ট লিখুন বা পেস্ট করুন..."
              style={{ fontFamily }}
              className="w-full rounded-xl border border-[#FDE047] bg-white px-4 py-3 text-[15px] leading-relaxed text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/30 resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563] font-mono tabular-nums">
              <span>
                {scriptMetrics.words} words · {scriptMetrics.chars} chars · ~
                {formatShortClock(scriptMetrics.estSec * 1000)}
                {scriptMetrics.parts > 1 ? ` · ${scriptMetrics.parts} parts (auto-stitched)` : ''}
              </span>
              <span>{savedApiKey ? 'API Key: Connected' : 'API Key: Not Connected'}</span>
            </div>

            {/* Inline prompt when no API key is connected (no upload fallback) */}
            {!savedApiKey && !generationError && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAB308] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#713F12]">
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 text-[#B45309] shrink-0" />
                  <span>
                    Connect your Gemini API key in Settings before generating voiceover &amp;
                    subtitles.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="h-8 px-3 rounded-lg bg-[#1F2937] hover:bg-[#374151] text-[#FEFCE8] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  Open Settings
                </button>
              </div>
            )}

            {/* Inline generation error message */}
            {generationError && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span className="break-words">{generationError}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!savedApiKey && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="h-7 px-2.5 rounded-lg bg-[#1F2937] text-[#FEFCE8] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Settings
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setGenerationError(null)}
                    aria-label="Dismiss error"
                    className="text-red-600 hover:text-red-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleGenerateVoiceover()}
              disabled={isGenerating || isRecording}
              className="w-full min-h-11 py-2 px-5 rounded-xl bg-[#1F2937] hover:bg-[#374151] disabled:opacity-60 disabled:cursor-not-allowed text-[#FEFCE8] text-sm font-semibold inline-flex items-center justify-center gap-2 text-center leading-snug transition-colors cursor-pointer"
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

            {/* Generated Voiceover Waveform + 120 Hz Bass Boost */}
            {voiceResult && audioUrl && (
              <div className="space-y-3 rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]">
                  <span className="font-semibold text-[#1F2937]">
                    Generated Voiceover · {formatShortClock(voiceResult.durationMs)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleDownloadMp3()}
                      disabled={isEncodingMp3}
                      className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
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
                      className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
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

                {/* Real PCM Waveform Scrubber */}
                <div
                  ref={waveformRef}
                  onClick={handleWaveformClick}
                  role="presentation"
                  className="h-11 flex items-center gap-[2px] cursor-pointer select-none"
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

                {/* 120 Hz Lowshelf Bass Boost (live Web Audio + MP3 + MediaRecorder) */}
                <div className="space-y-1.5 pt-1 border-t border-[#FDE047]/70">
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
            )}

            {/* Cue summary + Auto-Highlight controls + Interactive Word-Chip Bar */}
            <div className="pt-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5563]">
                  <span className="tabular-nums">{cues.length} active cues</span>
                  {skippedPunctuationCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-[#854D0E] font-medium">
                        {skippedPunctuationCount} punctuation-only{' '}
                        {skippedPunctuationCount === 1 ? 'line' : 'lines'} skipped
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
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
                    <span>Re-Auto Highlight</span>
                  </button>
                </div>
              </div>

              <HighlightWordBar
                text={draft.subtitleText}
                onChangeText={(nextText) => updateField('subtitleText', nextText)}
                highlightColor={draft.highlightColor}
                font={draft.font}
                isSubtitleMode
              />
            </div>
          </div>

          <hr className="border-[#FDE047]/80" />

          {/* Highlight Pill Color Picker */}
          <HighlightColorPicker
            value={draft.highlightColor}
            onChange={(hex) => updateField('highlightColor', hex)}
          />

          <hr className="border-[#FDE047]/80" />

          {/* Top-Right Logo Setup */}
          <LogoSetupPanel
            prefs={logoPrefs}
            asset={logoAsset}
            isRemovingBg={isRemovingLogoBg}
            bgProgress={logoBgProgress}
            note={logoNote}
            onUpdatePrefs={onUpdateLogoPrefs}
            onSelectFile={onSelectLogoFile}
            onRemoveLogo={onRemoveLogo}
            onRemoveBackground={onRemoveLogoBackground}
            onRestoreOriginal={onRestoreOriginalLogo}
          />

          <hr className="border-[#FDE047]/80" />

          {/* Media Layering, Scaling & Auto Background Removal */}
          <MediaLayerPanel
            prefs={draft}
            asset={media.asset}
            isRemovingBg={media.isRemovingBg}
            bgProgress={media.bgProgress}
            bgStatusNote={media.bgStatusNote}
            onUpdatePrefs={updateMediaPrefs}
            onSelectFile={(file) => void media.selectFile(file)}
            onRemoveMedia={media.clearMedia}
            onRemoveBackground={media.removeBackground}
            onRestoreOriginal={() => void media.restoreOriginal()}
          />

          <hr className="border-[#FDE047]/80" />

          {/* Audio-Text Sync Offset */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="sync-offset-number" className="text-sm font-semibold text-[#1F2937]">
                Audio-Text Sync Offset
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
                  className="w-24 h-8 px-2.5 rounded-lg border border-[#FDE047] bg-white text-right font-mono text-xs text-[#1F2937] tabular-nums focus:outline-none focus:border-[#EAB308]"
                />
                <span className="text-xs font-mono text-[#4B5563]">ms</span>
                {draft.syncOffsetMs !== 0 && (
                  <button
                    type="button"
                    onClick={() => updateField('syncOffsetMs', 0)}
                    className="h-8 px-2 text-xs text-[#854D0E] hover:text-[#713F12] font-medium cursor-pointer"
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
            <div className="flex items-center justify-between text-[11px] font-mono text-[#713F12]/80 tabular-nums">
              <span>-5000 ms (delay text)</span>
              <span>0 ms</span>
              <span>+5000 ms (advance text)</span>
            </div>
          </div>

          <hr className="border-[#FDE047]/80" />

          {/* Reel Styling Controls */}
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="text-sm font-semibold text-[#1F2937] block">Reel Surface</span>
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
                {SURFACE_OPTIONS.map((opt) => {
                  const active = draft.surface === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateField('surface', opt.value)}
                      className={`h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#1F2937] text-[#FEFCE8]'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                        style={{ backgroundColor: opt.swatch }}
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#1F2937]">Kinetic Motion</span>
                <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.enableDriftExit}
                    onChange={(e) => updateField('enableDriftExit', e.target.checked)}
                    className="w-4 h-4 accent-[#1F2937] rounded cursor-pointer"
                  />
                  <span>Smooth Drift Exit</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
                {([
                  { value: 'auto', label: 'Auto Varied (Per Cue)' },
                  { value: 'manual', label: 'Manual Preset' },
                ] as Array<{ value: MotionMode; label: string }>).map((opt) => {
                  const active = draft.motionMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateField('motionMode', opt.value)}
                      className={`h-9 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#1F2937] text-[#FEFCE8]'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {draft.motionMode === 'manual' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MOTION_PRESET_OPTIONS.map((preset) => {
                    const active = draft.motionPreset === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => updateField('motionPreset', preset.value as MotionPreset)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                            : 'border-[#FDE047] bg-white text-[#1F2937] hover:bg-[#FEF9C3]'
                        }`}
                      >
                        <span className="text-xs font-semibold block">{preset.label}</span>
                        <span
                          className={`text-[11px] block mt-0.5 leading-snug ${
                            active ? 'text-[#FEF08A]' : 'text-[#4B5563]'
                          }`}
                        >
                          {preset.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#4B5563] leading-relaxed">
                  Deterministically hashes each cue and chunk to assign distinct non-repeating
                  presets and entry directions (left, right, bottom, scale) across preview and
                  export.
                </p>
              )}

              {/* Configurable Words on Screen / Burst Count */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#1F2937]">Words on Screen</span>
                  <span className="text-xs font-mono text-[#713F12] tabular-nums">
                    {bursts.length} {bursts.length === 1 ? 'burst' : 'bursts'}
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
                        className={`h-9 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                          active
                            ? 'bg-[#1F2937] text-[#FEFCE8]'
                            : 'text-[#4B5563] hover:text-[#1F2937]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold text-[#1F2937] block">Font</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
                {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
                  const active = draft.font === fontOption;
                  return (
                    <button
                      key={fontOption}
                      type="button"
                      onClick={() => updateField('font', fontOption)}
                      className={`h-9 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#1F2937] text-[#FEFCE8]'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {fontOption === 'ador' ? 'Ador Noirrit' : 'Hind Siliguri'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor="reel-font-size" className="font-medium text-[#1F2937]">
                    Text Size
                  </label>
                  <span className="font-mono text-xs text-[#4B5563] tabular-nums">
                    {draft.fontSize} px
                  </span>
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
                className={`h-10 px-4 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  draft.showMicGraphic
                    ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                    : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
                }`}
              >
                {draft.showMicGraphic ? (
                  <Mic className="w-4 h-4 text-[#FDE047]" />
                ) : (
                  <MicOff className="w-4 h-4 text-[#4B5563]" />
                )}
                <span>Mic Graphic {draft.showMicGraphic ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          {/* Clickable Parsed Cue / Burst List */}
          {bursts.length > 0 && (
            <div className="pt-2">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-sm font-semibold text-[#1F2937]">
                  {draft.wordsPerChunk === 'auto' ? 'Parsed Cues' : 'Scheduled Bursts'}
                </span>
                <span className="text-xs text-[#4B5563] tabular-nums">
                  {bursts.length} {bursts.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              <div className="divide-y divide-[#FDE047]/70 border-t border-b border-[#FDE047] max-h-[220px] overflow-y-auto">
                {bursts.map((burst) => {
                  const active = activeBurst?.id === burst.id;
                  const presetLabel =
                    MOTION_PRESET_OPTIONS.find((o) => o.value === burst.motion.preset)
                      ?.label ?? burst.motion.preset;
                  return (
                    <button
                      key={burst.id}
                      type="button"
                      onClick={() => {
                        const safeOffset = Math.min(0.015, (burst.endSec - burst.startSec) * 0.2);
                        handleSeek(Math.max(0, burst.startSec - draft.syncOffsetMs / 1000 + safeOffset));
                      }}
                      className={`w-full py-2.5 px-2 text-left flex items-baseline justify-between gap-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#FEF08A]/80' : 'hover:bg-[#FEF9C3]'
                      }`}
                    >
                      <div className="flex items-baseline gap-3 min-w-0">
                        <span className="font-mono text-xs text-[#713F12] tabular-nums shrink-0">
                          {formatTimeShort(burst.startSec)}
                        </span>
                        <span
                          className={`text-sm truncate ${
                            active ? 'text-[#1F2937] font-semibold' : 'text-[#4B5563]'
                          }`}
                        >
                          {burst.text}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#854D0E] whitespace-nowrap shrink-0">
                        {presetLabel} · {burst.motion.direction}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
