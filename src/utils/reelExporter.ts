import {
  ArrayBufferTarget as Mp4ArrayBufferTarget,
  Muxer as Mp4Muxer,
} from 'mp4-muxer';
import {
  ArrayBufferTarget as WebmArrayBufferTarget,
  Muxer as WebmMuxer,
} from 'webm-muxer';
import type { LogoPrefs, VideoDraft } from '../types';
import type { DualLogoElements } from './backgroundEngine';
import { getCanvasFontFamily, waitForFontsReady } from './fonts';
import type { DrawableMediaElement } from './mediaLayer';
import type { ReelBurstChunk } from './reelChunks';
import { drawReelFrame, REEL_HEIGHT, REEL_WIDTH } from './reelRenderer';

export const EXPORT_FPS = 30;

export interface DeterministicReelExportParams {
  draft: VideoDraft;
  bursts: ReelBurstChunk[];
  totalDuration: number;
  audioBlob: Blob | null;
  customAdorLoaded: boolean;
  mediaElement: DrawableMediaElement | null;
  logoElement: HTMLImageElement | DualLogoElements | null;
  logoPrefs: LogoPrefs;
  signal: AbortSignal;
  onProgress: (progressPct: number, statusLabel: string) => void;
}

export interface DeterministicReelExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

interface PreparedAudioTrack {
  buffer: AudioBuffer;
  monoPcm: Float32Array;
  sampleRate: number;
  channels: number;
  durationSec: number;
}

type WebCodecsExportStrategy =
  | {
      container: 'mp4';
      extension: 'mp4';
      mimeType: 'video/mp4';
      videoConfig: VideoEncoderConfig;
      audioConfig: AudioEncoderConfig | null;
    }
  | {
      container: 'webm';
      extension: 'webm';
      mimeType: 'video/webm';
      webmVideoCodec: 'V_VP9' | 'V_VP8';
      videoConfig: VideoEncoderConfig;
      audioConfig: AudioEncoderConfig | null;
    };

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException('Export cancelled by user.', 'AbortError');
  }
}

/**
 * Yield to the event loop without hitting rAF background-tab pauses.
 * Uses a fast MessageChannel macrotask with a setTimeout(0) fallback.
 */
function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => resolve();
      ch.port2.postMessage(undefined);
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOfflineAudioContextCtor(): typeof OfflineAudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  return w.OfflineAudioContext || w.webkitOfflineAudioContext || null;
}

/**
 * Decode uploaded audio blob and render it offline through the exact
 * 120 Hz bass-boost + safety limiter chain at 48 kHz for deterministic muxing.
 */
async function prepareOfflineAudioTrack(
  audioBlob: Blob,
  bassBoostDb: number,
  signal: AbortSignal
): Promise<PreparedAudioTrack> {
  throwIfAborted(signal);
  const AudioCtx = getAudioContextCtor();
  const OfflineCtx = getOfflineAudioContextCtor();
  if (!AudioCtx || !OfflineCtx) {
    throw new Error('Web Audio API is unavailable in this browser.');
  }

  const rawBytes = await audioBlob.arrayBuffer();
  throwIfAborted(signal);

  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(rawBytes.slice(0));
  } finally {
    await decodeCtx.close().catch(() => {});
  }
  throwIfAborted(signal);

  const targetSampleRate = 48000;
  const channels = Math.min(2, Math.max(1, decoded.numberOfChannels || 1));
  const lengthInFrames = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));

  const offline = new OfflineCtx(channels, lengthInFrames, targetSampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;

  const bassFilter = offline.createBiquadFilter();
  bassFilter.type = 'lowshelf';
  bassFilter.frequency.value = 120;
  bassFilter.gain.value = bassBoostDb;

  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 4;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.05;

  source.connect(bassFilter);
  bassFilter.connect(limiter);
  limiter.connect(offline.destination);
  source.start(0);

  const rendered = await offline.startRendering();
  throwIfAborted(signal);

  // Mix down to mono PCM for deterministic per-frame mic equalizer analysis
  const mono = new Float32Array(rendered.length);
  const ch0 = rendered.getChannelData(0);
  if (rendered.numberOfChannels >= 2) {
    const ch1 = rendered.getChannelData(1);
    for (let i = 0; i < rendered.length; i += 1) {
      mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
  } else {
    mono.set(ch0);
  }

  return {
    buffer: rendered,
    monoPcm: mono,
    sampleRate: rendered.sampleRate,
    channels: rendered.numberOfChannels,
    durationSec: rendered.duration,
  };
}

/**
 * Compute deterministic reactive spectrum bins and normalized audio energy at exact frame time `t`.
 * Replaces live AnalyserNode sampling during faster-than-realtime export.
 */
function sampleDeterministicAudioFrame(
  monoPcm: Float32Array,
  sampleRate: number,
  timeSec: number,
  binsOut: Uint8Array
): number {
  const binCount = binsOut.length;
  const centerSample = Math.floor(timeSec * sampleRate);
  const windowHalf = Math.floor(sampleRate * 0.018); // ~36 ms analysis window
  const start = Math.max(0, centerSample - windowHalf);
  const end = Math.min(monoPcm.length, centerSample + windowHalf);

  if (end <= start) {
    binsOut.fill(0);
    return 0;
  }

  const sliceLen = end - start;
  const subStride = Math.max(1, Math.floor(sliceLen / (binCount * 2)));
  let rmsSum = 0;
  let rmsCount = 0;
  for (let i = start; i < end; i += subStride) {
    const v = monoPcm[i];
    rmsSum += v * v;
    rmsCount += 1;
  }
  const rms = rmsCount > 0 ? Math.sqrt(rmsSum / rmsCount) : 0;
  const baseEnergy = Math.min(1, rms * 2.8);

  // Fill pseudo-spectral envelope across bins modulated by local transient differences
  const segmentSize = Math.max(1, Math.floor(sliceLen / 16));
  for (let b = 0; b < binCount; b += 1) {
    const bandRatio = b / binCount;
    const segIdx = Math.min(15, Math.floor(bandRatio * 16));
    const segStart = start + segIdx * segmentSize;
    const segEnd = Math.min(end, segStart + segmentSize);
    let bandPeak = 0;
    const step = Math.max(1, Math.floor((segEnd - segStart) / 8));
    for (let s = segStart; s < segEnd; s += step) {
      const a = Math.abs(monoPcm[s]);
      if (a > bandPeak) bandPeak = a;
    }
    const taper = Math.max(0.18, 1 - bandRatio * 0.72);
    const val = Math.min(255, Math.round(Math.min(1, bandPeak * 2.6 * taper) * 255));
    binsOut[b] = val;
  }

  return baseEnergy;
}

async function seekBackgroundVideoDeterministic(
  video: HTMLVideoElement,
  targetSec: number
): Promise<void> {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const wrapped = targetSec % video.duration;
  if (Math.abs(video.currentTime - wrapped) < 0.015) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, 90);
    video.addEventListener('seeked', done, { once: true });
    try {
      video.currentTime = wrapped;
    } catch {
      done();
    }
  });
}

async function detectWebCodecsStrategy(
  hasAudio: boolean,
  channels: number,
  sampleRate: number
): Promise<WebCodecsExportStrategy | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  if (hasAudio && (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined')) {
    return null;
  }

  // Tier 1: Try MP4 (H.264 + AAC)
  const h264Candidates = ['avc1.4d002a', 'avc1.420028', 'avc1.640028', 'avc1.42E01E'];
  let mp4VideoConfig: VideoEncoderConfig | null = null;
  for (const codec of h264Candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: REEL_WIDTH,
        height: REEL_HEIGHT,
        bitrate: 5_000_000,
        framerate: EXPORT_FPS,
      });
      if (support.supported && support.config) {
        mp4VideoConfig = support.config;
        break;
      }
    } catch {
      // Try next profile
    }
  }

  if (mp4VideoConfig) {
    if (!hasAudio) {
      return {
        container: 'mp4',
        extension: 'mp4',
        mimeType: 'video/mp4',
        videoConfig: mp4VideoConfig,
        audioConfig: null,
      };
    }

    try {
      const aacSupport = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: channels,
        bitrate: 128_000,
      });
      if (aacSupport.supported && aacSupport.config) {
        return {
          container: 'mp4',
          extension: 'mp4',
          mimeType: 'video/mp4',
          videoConfig: mp4VideoConfig,
          audioConfig: aacSupport.config,
        };
      }
    } catch {
      // Fall through to WebM Opus
    }
  }

  // Tier 2: Try WebM (VP9/VP8 + Opus)
  const webmCandidates: Array<{ codec: string; muxerCodec: 'V_VP9' | 'V_VP8' }> = [
    { codec: 'vp09.00.10.08', muxerCodec: 'V_VP9' },
    { codec: 'vp8', muxerCodec: 'V_VP8' },
  ];
  let webmVideoConfig: VideoEncoderConfig | null = null;
  let webmMuxerCodec: 'V_VP9' | 'V_VP8' = 'V_VP8';

  for (const candidate of webmCandidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: candidate.codec,
        width: REEL_WIDTH,
        height: REEL_HEIGHT,
        bitrate: 5_000_000,
        framerate: EXPORT_FPS,
      });
      if (support.supported && support.config) {
        webmVideoConfig = support.config;
        webmMuxerCodec = candidate.muxerCodec;
        break;
      }
    } catch {
      // Try next codec
    }
  }

  if (!webmVideoConfig) return null;

  if (!hasAudio) {
    return {
      container: 'webm',
      extension: 'webm',
      mimeType: 'video/webm',
      webmVideoCodec: webmMuxerCodec,
      videoConfig: webmVideoConfig,
      audioConfig: null,
    };
  }

  try {
    const opusSupport = await AudioEncoder.isConfigSupported({
      codec: 'opus',
      sampleRate,
      numberOfChannels: channels,
      bitrate: 128_000,
    });
    if (opusSupport.supported && opusSupport.config) {
      return {
        container: 'webm',
        extension: 'webm',
        mimeType: 'video/webm',
        webmVideoCodec: webmMuxerCodec,
        videoConfig: webmVideoConfig,
        audioConfig: opusSupport.config,
      };
    }
  } catch {
    // Fall through to deterministic MediaRecorder fallback
  }

  return null;
}

async function encodeAudioBufferChunks(
  audioEncoder: AudioEncoder,
  audioBuffer: AudioBuffer,
  signal: AbortSignal
): Promise<void> {
  const { sampleRate, numberOfChannels, length } = audioBuffer;
  const chunkFrames = 2048;

  for (let offset = 0; offset < length; offset += chunkFrames) {
    throwIfAborted(signal);
    while (audioEncoder.encodeQueueSize >= 16) {
      throwIfAborted(signal);
      await yieldMacrotask();
    }

    const frameCount = Math.min(chunkFrames, length - offset);
    const planar = new Float32Array(numberOfChannels * frameCount);
    for (let ch = 0; ch < numberOfChannels; ch += 1) {
      const chSlice = audioBuffer.getChannelData(ch).subarray(offset, offset + frameCount);
      planar.set(chSlice, ch * frameCount);
    }

    const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frameCount,
      numberOfChannels,
      timestamp: timestampUs,
      data: planar,
    });

    try {
      audioEncoder.encode(audioData);
    } finally {
      audioData.close();
    }
  }
}

async function exportWithWebCodecs(
  strategy: WebCodecsExportStrategy,
  params: DeterministicReelExportParams,
  audioTrack: PreparedAudioTrack | null,
  exportDurationSec: number
): Promise<DeterministicReelExportResult> {
  const {
    draft,
    bursts,
    customAdorLoaded,
    mediaElement,
    logoElement,
    logoPrefs,
    signal,
    onProgress,
  } = params;

  const offscreen = document.createElement('canvas');
  offscreen.width = REEL_WIDTH;
  offscreen.height = REEL_HEIGHT;

  let encoderError: Error | null = null;

  let finalizeTarget: () => ArrayBuffer;
  let addVideoChunk: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
  let addAudioChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;

  if (strategy.container === 'mp4') {
    const target = new Mp4ArrayBufferTarget();
    const muxer = new Mp4Muxer({
      target,
      video: {
        codec: 'avc',
        width: REEL_WIDTH,
        height: REEL_HEIGHT,
        frameRate: EXPORT_FPS,
      },
      audio:
        audioTrack && strategy.audioConfig
          ? {
              codec: 'aac',
              numberOfChannels: audioTrack.channels,
              sampleRate: audioTrack.sampleRate,
            }
          : undefined,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    addVideoChunk = (chunk, meta) => muxer.addVideoChunk(chunk, meta);
    addAudioChunk = (chunk, meta) => muxer.addAudioChunk(chunk, meta);
    finalizeTarget = () => {
      muxer.finalize();
      return target.buffer;
    };
  } else {
    const target = new WebmArrayBufferTarget();
    const muxer = new WebmMuxer({
      target,
      video: {
        codec: strategy.webmVideoCodec,
        width: REEL_WIDTH,
        height: REEL_HEIGHT,
        frameRate: EXPORT_FPS,
      },
      audio:
        audioTrack && strategy.audioConfig
          ? {
              codec: 'A_OPUS',
              numberOfChannels: audioTrack.channels,
              sampleRate: audioTrack.sampleRate,
            }
          : undefined,
      firstTimestampBehavior: 'offset',
    });
    addVideoChunk = (chunk, meta) => muxer.addVideoChunk(chunk, meta);
    addAudioChunk = (chunk, meta) => muxer.addAudioChunk(chunk, meta);
    finalizeTarget = () => {
      muxer.finalize();
      return target.buffer;
    };
  }

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  let audioEncoder: AudioEncoder | null = null;
  if (audioTrack && strategy.audioConfig) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => addAudioChunk(chunk, meta),
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
  }

  try {
    videoEncoder.configure(strategy.videoConfig);
    if (audioEncoder && strategy.audioConfig) {
      audioEncoder.configure(strategy.audioConfig);
    }

    const totalFrames = Math.max(1, Math.ceil(exportDurationSec * EXPORT_FPS));
    const frameDurationUs = Math.round(1_000_000 / EXPORT_FPS);
    const freqBins = new Uint8Array(128);
    let smoothLevel = 0;

    if (mediaElement instanceof HTMLVideoElement) {
      mediaElement.pause();
    }

    onProgress(10, 'অডিও ও ফ্রেম সিঙ্ক হচ্ছে...');

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
      throwIfAborted(signal);
      if (encoderError) throw encoderError;

      while (videoEncoder.encodeQueueSize >= 6) {
        throwIfAborted(signal);
        if (encoderError) throw encoderError;
        await yieldMacrotask();
      }

      const rawTime = frameIndex / EXPORT_FPS;
      const effectiveTime = rawTime + draft.syncOffsetMs / 1000;
      const timestampUs = Math.round((frameIndex * 1_000_000) / EXPORT_FPS);

      if (mediaElement instanceof HTMLVideoElement) {
        await seekBackgroundVideoDeterministic(mediaElement, rawTime);
      }

      let targetLevel = 0;
      if (audioTrack) {
        targetLevel = sampleDeterministicAudioFrame(
          audioTrack.monoPcm,
          audioTrack.sampleRate,
          rawTime,
          freqBins
        );
      } else {
        targetLevel = 0.16 + (Math.sin(rawTime * 4.5) * 0.5 + 0.5) * 0.14;
      }
      smoothLevel += (targetLevel - smoothLevel) * 0.28;

      drawReelFrame({
        canvas: offscreen,
        draft,
        bursts,
        effectiveTime,
        totalDuration: exportDurationSec,
        rawTime,
        isPlaying: true,
        frequencyData: audioTrack ? freqBins : null,
        audioLevel: smoothLevel,
        customAdorLoaded,
        mediaElement,
        logoElement,
        logoPrefs,
      });

      const frame = new VideoFrame(offscreen, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      try {
        videoEncoder.encode(frame, { keyFrame: frameIndex % (EXPORT_FPS * 2) === 0 });
      } finally {
        frame.close();
      }

      if (frameIndex % 4 === 0 || frameIndex === totalFrames - 1) {
        const videoShare = audioEncoder ? 84 : 92;
        const pct = Math.min(95, 10 + ((frameIndex + 1) / totalFrames) * videoShare);
        onProgress(pct, 'রিল রেন্ডার হচ্ছে...');
        await yieldMacrotask();
      }
    }

    if (audioEncoder && audioTrack) {
      onProgress(95, 'অডিও ও ফ্রেম সিঙ্ক হচ্ছে...');
      await encodeAudioBufferChunks(audioEncoder, audioTrack.buffer, signal);
    }

    throwIfAborted(signal);
    if (encoderError) throw encoderError;

    onProgress(98, 'ভিডিও ফাইল তৈরি হচ্ছে...');
    await videoEncoder.flush();
    if (audioEncoder) {
      await audioEncoder.flush();
    }
    if (encoderError) throw encoderError;

    const buffer = finalizeTarget();
    const blob = new Blob([buffer], { type: strategy.mimeType });
    if (!blob || blob.size < 128) {
      throw new Error('Exported video buffer was empty.');
    }

    return {
      blob,
      mimeType: strategy.mimeType,
      extension: strategy.extension,
    };
  } finally {
    if (videoEncoder.state !== 'closed') {
      try {
        videoEncoder.close();
      } catch {
        // Ignore close errors
      }
    }
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try {
        audioEncoder.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}

/**
 * Fallback deterministic frame-by-frame exporter for browsers without WebCodecs:
 * uses offscreen `captureStream(0)` + explicit `requestFrame()` at 30fps, synced
 * against an offline-rendered `AudioBufferSourceNode` and strictly awaiting `recorder.onstop`.
 */
async function exportWithDeterministicMediaRecorder(
  params: DeterministicReelExportParams,
  audioTrack: PreparedAudioTrack | null,
  exportDurationSec: number
): Promise<DeterministicReelExportResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('এই ব্রাউজারে ভিডিও রেকর্ডিং সমর্থিত নয়।');
  }

  const {
    draft,
    bursts,
    customAdorLoaded,
    mediaElement,
    logoElement,
    logoPrefs,
    signal,
    onProgress,
  } = params;

  const offscreen = document.createElement('canvas');
  offscreen.width = REEL_WIDTH;
  offscreen.height = REEL_HEIGHT;

  const stream = offscreen.captureStream(0);
  const videoTrack = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;

  const tracks: MediaStreamTrack[] = [...stream.getVideoTracks()];
  let playCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;

  if (audioTrack) {
    const AudioCtx = getAudioContextCtor();
    if (AudioCtx) {
      playCtx = new AudioCtx({ sampleRate: audioTrack.sampleRate });
      if (playCtx.state === 'suspended') {
        await playCtx.resume();
      }
      const dest = playCtx.createMediaStreamDestination();
      audioSource = playCtx.createBufferSource();
      audioSource.buffer = audioTrack.buffer;
      audioSource.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }
  }

  const mimeCandidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const combinedStream = new MediaStream(tracks);
  const chunks: BlobPart[] = [];

  const recorder = selectedMime
    ? new MediaRecorder(combinedStream, {
        mimeType: selectedMime,
        videoBitsPerSecond: 5_000_000,
      })
    : new MediaRecorder(combinedStream);

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => {
      reject(new Error('ভিডিও রেকর্ডার ব্যর্থ হয়েছে।'));
    };
    recorder.onstop = () => {
      const finalMime = recorder.mimeType || selectedMime || 'video/webm';
      const blob = new Blob(chunks, { type: finalMime });
      if (blob.size < 128) {
        reject(new Error('ভিডিও ফাইল খালি তৈরি হয়েছে।'));
      } else {
        resolve(blob);
      }
    };
  });

  const frameMs = 1000 / EXPORT_FPS;
  const totalFrames = Math.max(1, Math.ceil(exportDurationSec * EXPORT_FPS));
  const freqBins = new Uint8Array(128);
  let smoothLevel = 0;

  try {
    recorder.start(250);
    if (audioSource) {
      audioSource.start(0);
    }

    const startWallMs = performance.now();

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
      throwIfAborted(signal);
      const rawTime = frameIndex / EXPORT_FPS;
      const effectiveTime = rawTime + draft.syncOffsetMs / 1000;

      if (mediaElement instanceof HTMLVideoElement) {
        await seekBackgroundVideoDeterministic(mediaElement, rawTime);
      }

      const targetLevel = audioTrack
        ? sampleDeterministicAudioFrame(
            audioTrack.monoPcm,
            audioTrack.sampleRate,
            rawTime,
            freqBins
          )
        : 0.16 + (Math.sin(rawTime * 4.5) * 0.5 + 0.5) * 0.14;
      smoothLevel += (targetLevel - smoothLevel) * 0.28;

      drawReelFrame({
        canvas: offscreen,
        draft,
        bursts,
        effectiveTime,
        totalDuration: exportDurationSec,
        rawTime,
        isPlaying: true,
        frequencyData: audioTrack ? freqBins : null,
        audioLevel: smoothLevel,
        customAdorLoaded,
        mediaElement,
        logoElement,
        logoPrefs,
      });

      videoTrack?.requestFrame?.();

      const pct = Math.min(97, 8 + ((frameIndex + 1) / totalFrames) * 89);
      if (frameIndex % 3 === 0 || frameIndex === totalFrames - 1) {
        onProgress(pct, 'রিল রেন্ডার হচ্ছে...');
      }

      const nextTickTargetMs = startWallMs + (frameIndex + 1) * frameMs;
      const waitMs = Math.max(0, nextTickTargetMs - performance.now());
      await new Promise<void>((resolve) => window.setTimeout(resolve, waitMs));
    }

    onProgress(99, 'ভিডিও ফাইল তৈরি হচ্ছে...');
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const blob = await stopPromise;
    throwIfAborted(signal);

    const mimeType = blob.type || selectedMime || 'video/webm';
    return {
      blob,
      mimeType,
      extension: mimeType.includes('mp4') ? 'mp4' : 'webm',
    };
  } catch (err) {
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during abort
      }
    }
    throw err;
  } finally {
    try {
      audioSource?.stop();
    } catch {
      // Ignore
    }
    if (playCtx) {
      await playCtx.close().catch(() => {});
    }
    tracks.forEach((t) => t.stop());
  }
}

/**
 * Deterministic 30fps Reel exporter:
 * 1. Awaits Bangla/English font faces + offline-renders bass-boosted audio at 48 kHz.
 * 2. Renders & encodes frame-by-frame by exact `t = frameIndex / 30` (immune to rAF tab throttling).
 * 3. Muxes MP4 (H.264+AAC) or WebM (VP9/VP8+Opus) with WebCodecs, falling back to `captureStream(0)` MediaRecorder.
 * 4. Strictly awaits encoder/recorder finalization and verifies non-empty Blob before returning.
 */
export async function exportReelVideoDeterministic(
  params: DeterministicReelExportParams
): Promise<DeterministicReelExportResult> {
  const { draft, totalDuration, audioBlob, customAdorLoaded, signal, onProgress } = params;

  throwIfAborted(signal);
  onProgress(3, 'ফন্ট ও অডিও প্রস্তুত হচ্ছে...');

  const activeFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
  const activeBaseWeight = draft.fontWeight === 'bold' ? 700 : 400;
  const activePillWeight = draft.fontWeight === 'bold' ? 700 : 600;
  await Promise.all([
    waitForFontsReady(`${activeBaseWeight} ${draft.fontSize}px ${activeFamily}`),
    waitForFontsReady(`${activePillWeight} ${draft.fontSize}px ${activeFamily}`),
  ]);
  throwIfAborted(signal);

  let audioTrack: PreparedAudioTrack | null = null;
  if (audioBlob) {
    onProgress(6, 'অডিও ডিকোড ও সিঙ্ক হচ্ছে...');
    audioTrack = await prepareOfflineAudioTrack(audioBlob, draft.bassBoostDb, signal);
  }

  const exportDurationSec = Math.max(
    0.5,
    totalDuration,
    audioTrack ? audioTrack.durationSec : 0
  );

  const strategy = await detectWebCodecsStrategy(
    Boolean(audioTrack),
    audioTrack?.channels ?? 1,
    audioTrack?.sampleRate ?? 48000
  );

  throwIfAborted(signal);

  if (strategy) {
    try {
      return await exportWithWebCodecs(strategy, params, audioTrack, exportDurationSec);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall back cleanly if browser WebCodecs encoder fails mid-flight on specific hardware
    }
  }

  return exportWithDeterministicMediaRecorder(params, audioTrack, exportDurationSec);
}
