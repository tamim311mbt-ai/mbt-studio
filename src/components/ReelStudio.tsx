import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import {
  Download,
  FileText,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Square,
  Trash2,
  Video,
  Wand2,
} from 'lucide-react';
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
  type SurfaceChoice,
  type VideoDraft,
  type WordsPerChunk,
} from '../types';
import { hasInlineHighlights, runAutoHighlight } from '../utils/autoHighlight';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { waitForFontsReady } from '../utils/fonts';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import { buildReelBursts, findActiveBurst } from '../utils/reelChunks';
import { drawReelFrame, REEL_HEIGHT, REEL_WIDTH } from '../utils/reelRenderer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { formatTimeShort, parseSubtitles } from '../utils/subtitleParser';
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
}

interface AudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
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
}: ReelStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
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

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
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

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((current) => (current === message ? null : current));
    }, 2800);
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
      buildReelBursts(cues, draft.wordsPerChunk, draft.motionMode, draft.motionPreset),
    [cues, draft.wordsPerChunk, draft.motionMode, draft.motionPreset]
  );

  const activeBurst = useMemo(
    () => findActiveBurst(bursts, currentTime + draft.syncOffsetMs / 1000),
    [bursts, currentTime, draft.syncOffsetMs]
  );

  const cueEndDuration = useMemo(() => {
    if (cues.length === 0) return 6;
    return cues[cues.length - 1].endSec + 0.6;
  }, [cues]);

  const totalDuration = audioDuration > 0 ? audioDuration : cueEndDuration;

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

  const clearAudioMedia = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setAudioFileName(null);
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
    clearAudioMedia();
    setIsRecording(false);
    setRecordingProgress(0);
  }, [resetToken, clearAudioMedia]);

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
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;

      const destination = ctx.createMediaStreamDestination();

      source.connect(analyser);
      analyser.connect(ctx.destination);
      source.connect(destination);

      frequencyDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      const graph: AudioGraph = { ctx, source, analyser, destination };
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

  // Smooth requestAnimationFrame loop driving kinetic typography, media layer, & Web Audio mic graphic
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
        rawTime = audioEl.currentTime;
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

      if (nowMs - lastUiUpdateMs > 65) {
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

  const handleAudioUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const url = URL.createObjectURL(file);
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    setAudioFileName(file.name);
    setCurrentTime(0);
    setIsPlaying(false);
    virtualElapsedRef.current = 0;
    setExportedVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    showFeedback(`Loaded ${file.name}`);
  };

  const handleSubtitleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (draftRef.current.autoHighlightOnUpload && !hasInlineHighlights(text)) {
        const result = runAutoHighlight(text, { isSubtitleMode: true });
        updateField('subtitleText', result.text);
        showFeedback(
          result.highlightedCount > 0
            ? `Imported ${file.name} · Auto-highlighted ${result.highlightedCount}`
            : `Imported ${file.name}`
        );
      } else {
        updateField('subtitleText', text);
        showFeedback(`Imported ${file.name}`);
      }
    } catch {
      showFeedback('Could not read subtitle file');
    }
  };

  const handleSubtitlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text/plain');
    if (!draftRef.current.autoHighlightOnUpload || !pasted.trim()) return;
    if (hasInlineHighlights(pasted)) return;

    const el = event.currentTarget;
    const current = draftRef.current.subtitleText;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const nextText = current.slice(0, start) + pasted + current.slice(end);

    if (hasInlineHighlights(nextText)) return;

    const isReplacingAll = start === 0 && end === current.length;
    const wordCount = pasted.trim().split(/\s+/).length;
    if (!isReplacingAll && current.trim().length > 0 && wordCount < 2) return;

    event.preventDefault();
    const result = runAutoHighlight(nextText, { isSubtitleMode: true });
    updateField('subtitleText', result.text);
    if (result.highlightedCount > 0) {
      showFeedback(
        `Auto-highlighted ${result.highlightedCount} ${
          result.highlightedCount === 1 ? 'word' : 'words'
        }`
      );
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

  return (
    <section className="w-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      <audio
        ref={audioRef}
        src={audioUrl ?? undefined}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setAudioDuration(Number.isFinite(d) && d > 0 ? d : 0);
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
                onClick={handleRestart}
                disabled={isRecording}
                aria-label="Restart playback"
                className="h-10 w-10 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center transition-colors hover:bg-[#FEF08A] disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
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
              {feedback && <span className="text-[#854D0E] font-medium truncate ml-2">{feedback}</span>}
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
                  {MOTION_PRESET_OPTIONS.find((o) => o.value === activeBurst.motion.preset)?.label ??
                    activeBurst.motion.preset}
                </span>
                <span aria-hidden="true">({activeBurst.motion.direction})</span>
              </div>
            )}
          </div>
        </div>

        {/* Controls Column */}
        <div className="lg:col-span-7 w-full space-y-6 rounded-2xl border border-[#FDE047] bg-[#FEF9C3]/55 p-5 sm:p-6">
          {/* Audio Upload */}
          <div className="space-y-2.5">
            <span className="text-sm font-semibold text-[#1F2937] block">Audio Track</span>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="h-10 px-4 rounded-xl border border-[#EAB308] bg-white text-sm font-medium text-[#1F2937] inline-flex items-center gap-2 transition-colors hover:bg-[#FEF9C3] cursor-pointer whitespace-nowrap"
              >
                <Music className="w-4 h-4 text-[#854D0E]" />
                <span>{audioFileName ? 'Replace Audio' : 'Upload MP3 / WAV / M4A'}</span>
              </button>

              {audioFileName && (
                <>
                  <span className="text-xs text-[#4B5563] truncate max-w-[240px]">
                    {audioFileName}
                  </span>
                  <button
                    type="button"
                    onClick={clearAudioMedia}
                    aria-label="Remove audio file"
                    className="h-8 w-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*,.mp3,.wav,.m4a"
                onChange={handleAudioUpload}
                className="hidden"
              />
            </div>
          </div>

          <hr className="border-[#FDE047]/80" />

          {/* Subtitle Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="reel-subtitles" className="text-sm font-semibold text-[#1F2937]">
                Subtitles (SRT, VTT, or timestamped)
              </label>
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-[#854D0E]" />
                <span>Import file</span>
              </button>
              <input
                ref={subtitleInputRef}
                type="file"
                accept=".srt,.vtt,.txt"
                onChange={(e) => void handleSubtitleFileUpload(e)}
                className="hidden"
              />
            </div>

            <textarea
              id="reel-subtitles"
              value={draft.subtitleText}
              onChange={(e) => updateField('subtitleText', e.target.value)}
              onPaste={handleSubtitlePaste}
              rows={6}
              placeholder="00:00:00,000 --> 00:00:03,000&#10;আপনার ==ক্যাপশন== এখানে লিখুন"
              className="w-full rounded-xl border border-[#FDE047] bg-white px-4 py-3 text-[13px] leading-relaxed font-mono text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/30 resize-y"
            />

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
                  <span>Auto-Highlight on Upload</span>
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

            <div className="pt-1">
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
                  Deterministically hashes each cue and chunk to assign distinct non-repeating presets and entry directions (left, right, bottom, scale) across preview and export.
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
                    MOTION_PRESET_OPTIONS.find((o) => o.value === burst.motion.preset)?.label ??
                    burst.motion.preset;
                  return (
                    <button
                      key={burst.id}
                      type="button"
                      onClick={() =>
                        handleSeek(Math.max(0, burst.startSec - draft.syncOffsetMs / 1000 + 0.04))
                      }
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
