import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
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
} from 'lucide-react';
import type { FontChoice, KineticStyle, ThemeChoice, VideoDraft } from '../types';
import { waitForFontsReady } from '../utils/fonts';
import { drawReelFrame, REEL_HEIGHT, REEL_WIDTH } from '../utils/reelRenderer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { formatTimeShort, parseSubtitles } from '../utils/subtitleParser';

interface ReelStudioProps {
  draft: VideoDraft;
  onChange: (next: VideoDraft) => void;
  customAdorLoaded: boolean;
  resetToken: number;
}

interface AudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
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

export function ReelStudio({
  draft,
  onChange,
  customAdorLoaded,
  resetToken,
}: ReelStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);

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
  const [exportedVideo, setExportedVideo] = useState<{
    blob: Blob;
    url: string;
    mimeType: string;
    extension: string;
  } | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((current) => (current === message ? null : current));
    }, 2800);
  }, []);

  const parsed = useMemo(() => parseSubtitles(draft.subtitleText), [draft.subtitleText]);
  const { cues, skippedPunctuationCount } = parsed;

  const cueEndDuration = useMemo(() => {
    if (cues.length === 0) return 6;
    return cues[cues.length - 1].endSec + 0.6;
  }, [cues]);

  const totalDuration = audioDuration > 0 ? audioDuration : cueEndDuration;

  // Keep latest reactive values in refs for the 60fps requestAnimationFrame loop
  const stateRef = useRef({
    draft,
    cues,
    totalDuration,
    isPlaying,
    isRecording,
    audioUrl,
    customAdorLoaded,
  });

  useEffect(() => {
    stateRef.current = {
      draft,
      cues,
      totalDuration,
      isPlaying,
      isRecording,
      audioUrl,
      customAdorLoaded,
    };
  }, [draft, cues, totalDuration, isPlaying, isRecording, audioUrl, customAdorLoaded]);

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

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

  // Continuous requestAnimationFrame loop driving kinetic typography + Web Audio mic graphic
  useEffect(() => {
    let active = true;
    let lastUiUpdateMs = 0;

    const tick = (nowMs: number) => {
      if (!active) return;

      const canvas = canvasRef.current;
      const {
        draft: curDraft,
        cues: curCues,
        totalDuration: curDuration,
        isPlaying: curPlaying,
        isRecording: curRecording,
        audioUrl: curAudioUrl,
        customAdorLoaded: curCustomFont,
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

      // Sample live Web Audio AnalyserNode energy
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
        // Subtle idle breath when previewing cues without audio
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
          cues: curCues,
          effectiveTime,
          totalDuration: curDuration,
          rawTime,
          isPlaying: curPlaying,
          frequencyData: freqData,
          audioLevel: smoothLevelRef.current,
          customAdorLoaded: curCustomFont,
        });
      }

      // Throttle React state updates for timeline & progress bar (~15fps)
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

  const updateField = <K extends keyof VideoDraft>(key: K, value: VideoDraft[K]) => {
    onChange({ ...draft, [key]: value });
  };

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
      updateField('subtitleText', text);
      showFeedback(`Imported ${file.name}`);
    } catch {
      showFeedback('Could not read subtitle file');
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

    // Virtual preview clock when no audio file is attached
    if (isPlaying) {
      const elapsed = virtualElapsedRef.current + (performance.now() - virtualStartMsRef.current) / 1000;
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
    downloadBlob(exportedVideo.blob, `katha-reel-${stamp}.${exportedVideo.extension}`);
    showFeedback(`Saved ${exportedVideo.extension.toUpperCase()} video`);
  };

  const handleShareVideo = async () => {
    if (!exportedVideo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const outcome = await shareOrDownloadBlob(
      exportedVideo.blob,
      `katha-reel-${stamp}.${exportedVideo.extension}`,
      exportedVideo.mimeType
    );
    if (outcome === 'shared') {
      showFeedback('Shared video');
    } else if (outcome === 'downloaded') {
      showFeedback(`Downloaded ${exportedVideo.extension.toUpperCase()} video`);
    }
  };

  return (
    <section className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      {/* Hidden native audio element connected to Web Audio API */}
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
          <div className="w-full max-w-[330px] aspect-[9/16] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_14px_38px_-18px_rgba(15,23,42,0.2)]">
            <canvas
              ref={canvasRef}
              width={REEL_WIDTH}
              height={REEL_HEIGHT}
              aria-label="9:16 kinetic typography reel preview"
              className="w-full h-full block"
            />
          </div>

          {/* Playback Transport */}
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

            <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
              <span>{formatTimeShort(currentTime)}</span>
              <span>{formatTimeShort(totalDuration)}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                disabled={isRecording}
                className="flex-1 h-10 px-4 rounded-xl bg-slate-900 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={handleRestart}
                disabled={isRecording}
                aria-label="Restart playback"
                className="h-10 w-10 rounded-xl border border-slate-200 bg-white text-slate-700 inline-flex items-center justify-center transition-colors hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Recording & Export Controls */}
            {!isRecording ? (
              <button
                type="button"
                onClick={() => void handleStartRecording()}
                className="w-full h-11 px-4 rounded-xl bg-[#157A7A] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#106363] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer whitespace-nowrap"
              >
                <Video className="w-4 h-4 shrink-0" />
                <span>Export Reel Video</span>
              </button>
            ) : (
              <div className="space-y-2 pt-1">
                <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-[#157A7A] transition-[width] duration-100"
                    style={{ width: `${recordingProgress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#157A7A] tabular-nums">
                    Recording · {Math.round(recordingProgress)}%
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelRecording}
                    className="h-8 px-3 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1.5 hover:bg-red-100 cursor-pointer whitespace-nowrap"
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
                  className="flex-1 h-10 px-4 rounded-xl border border-[#157A7A] bg-[#EBF5F5] text-[#0E5858] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#DCEEEE] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download {exportedVideo.extension.toUpperCase()}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareVideo()}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors hover:border-[#157A7A]/40 hover:bg-[#EBF5F5]/60 cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>Share</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-500 pt-0.5 min-h-[18px]">
              <span className="tabular-nums">1080 × 1920 px · 9:16</span>
              {feedback && <span className="text-[#157A7A] font-medium truncate ml-2">{feedback}</span>}
            </div>
          </div>
        </div>

        {/* Controls Column */}
        <div className="lg:col-span-7 w-full space-y-6">
          {/* Audio Upload */}
          <div className="space-y-2.5">
            <span className="text-sm font-semibold text-slate-900 block">Audio Track</span>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 inline-flex items-center gap-2 transition-colors hover:border-[#157A7A]/50 hover:bg-[#EBF5F5]/60 hover:text-[#0E5858] cursor-pointer whitespace-nowrap"
              >
                <Music className="w-4 h-4 text-[#157A7A]" />
                <span>{audioFileName ? 'Replace Audio' : 'Upload MP3 / WAV / M4A'}</span>
              </button>

              {audioFileName && (
                <>
                  <span className="text-xs text-slate-600 truncate max-w-[240px]">
                    {audioFileName}
                  </span>
                  <button
                    type="button"
                    onClick={clearAudioMedia}
                    aria-label="Remove audio file"
                    className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 inline-flex items-center justify-center hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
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

          <hr className="border-slate-100" />

          {/* Subtitle Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="reel-subtitles" className="text-sm font-semibold text-slate-900">
                Subtitles (SRT, VTT, or timestamped)
              </label>
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 hover:border-[#157A7A]/50 hover:bg-[#EBF5F5]/60 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-[#157A7A]" />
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
              rows={7}
              placeholder="00:00:00,000 --> 00:00:03,000&#10;আপনার ==ক্যাপশন== এখানে লিখুন"
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-[13px] leading-relaxed font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#157A7A] focus:ring-2 focus:ring-[#157A7A]/15 resize-y"
            />

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="tabular-nums">{cues.length} active cues</span>
              {skippedPunctuationCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-[#157A7A]">
                    {skippedPunctuationCount} punctuation-only{' '}
                    {skippedPunctuationCount === 1 ? 'line' : 'lines'} skipped
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>
                Use <span className="font-mono text-slate-700">==word==</span> or{' '}
                <span className="font-mono text-slate-700">*word*</span> to emphasize
              </span>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Audio-Text Sync Offset */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="sync-offset-number" className="text-sm font-semibold text-slate-900">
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
                  className="w-24 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-right font-mono text-xs text-slate-900 tabular-nums focus:outline-none focus:border-[#157A7A]"
                />
                <span className="text-xs font-mono text-slate-500">ms</span>
                {draft.syncOffsetMs !== 0 && (
                  <button
                    type="button"
                    onClick={() => updateField('syncOffsetMs', 0)}
                    className="h-8 px-2 text-xs text-[#157A7A] hover:text-[#106363] font-medium cursor-pointer"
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
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
              <span>-5000 ms (delay text)</span>
              <span>0 ms</span>
              <span>+5000 ms (advance text)</span>
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Reel Styling Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <span className="text-sm font-semibold text-slate-900 block">Font</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
                  const active = draft.font === fontOption;
                  return (
                    <button
                      key={fontOption}
                      type="button"
                      onClick={() => updateField('font', fontOption)}
                      className={`h-9 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {fontOption === 'ador' ? 'Ador' : 'Hind'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold text-slate-900 block">Surface</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['teal', 'light'] as ThemeChoice[]).map((themeOption) => {
                  const active = draft.theme === themeOption;
                  return (
                    <button
                      key={themeOption}
                      type="button"
                      onClick={() => updateField('theme', themeOption)}
                      className={`h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-3 h-3 rounded-full border ${
                          themeOption === 'teal'
                            ? 'bg-[#157A7A] border-[#0D4F4F]'
                            : 'bg-white border-slate-300'
                        }`}
                      />
                      <span>{themeOption === 'light' ? 'Light' : 'Teal'}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold text-slate-900 block">Motion</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['word', 'line'] as KineticStyle[]).map((motion) => {
                  const active = draft.kineticStyle === motion;
                  return (
                    <button
                      key={motion}
                      type="button"
                      onClick={() => updateField('kineticStyle', motion)}
                      className={`h-9 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {motion === 'word' ? 'Word' : 'Line'}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-end">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="reel-font-size" className="font-medium text-slate-700">
                  Text Size
                </label>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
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
                  ? 'border-[#157A7A]/40 bg-[#EBF5F5] text-[#0E5858]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {draft.showMicGraphic ? (
                <Mic className="w-4 h-4 text-[#157A7A]" />
              ) : (
                <MicOff className="w-4 h-4 text-slate-400" />
              )}
              <span>Microphone Graphic {draft.showMicGraphic ? 'On' : 'Off'}</span>
            </button>
          </div>

          {/* Clickable Parsed Cue List */}
          {cues.length > 0 && (
            <div className="pt-2">
              <span className="text-sm font-semibold text-slate-900 block mb-2.5">
                Parsed Cues
              </span>
              <div className="divide-y divide-slate-100 border-t border-b border-slate-100 max-h-[210px] overflow-y-auto">
                {cues.map((cue) => {
                  const eff = currentTime + draft.syncOffsetMs / 1000;
                  const active = eff >= cue.startSec && eff <= cue.endSec;
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onClick={() =>
                        handleSeek(Math.max(0, cue.startSec - draft.syncOffsetMs / 1000 + 0.05))
                      }
                      className={`w-full py-2.5 px-2 text-left flex items-baseline gap-4 transition-colors cursor-pointer ${
                        active ? 'bg-[#EBF5F5]/75' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                        {formatTimeShort(cue.startSec)}
                      </span>
                      <span
                        className={`text-sm truncate ${
                          active ? 'text-[#0E5858] font-medium' : 'text-slate-700'
                        }`}
                      >
                        {cue.text.replace(/\n/g, ' ')}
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
