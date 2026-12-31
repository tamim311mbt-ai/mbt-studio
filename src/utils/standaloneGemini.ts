import type {
  AlignedSubtitleCue,
  StudioGenerationResponse,
  VoiceId,
  VoiceLockConfig,
  VoiceStyleChoice,
} from '../types';
import {
  analyzeFloatSamples,
  decodeAudioBlobWithWebAudio,
  type SpeechInterval,
} from './audioAnalysis';
import {
  buildAudioSyncedSrtPrompt,
  buildProportionalFallbackCues,
  normalizeAndAlignCues,
  serializeCuesToSrt,
  type RawAlignedCueInput,
} from './srtFormat';

const TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const PRIMARY_SRT_MODEL = 'gemini-2.5-flash';
const FALLBACK_SRT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_VOICE_ID: VoiceId = 'Charon';
const LOCKED_LANGUAGE_CODE = 'bn-BD' as const;
const LOCKED_TTS_TEMPERATURE = 0.15;
const ALLOWED_VOICE_IDS: ReadonlySet<VoiceId> = new Set<VoiceId>([
  'Charon',
  'Fenrir',
  'Orus',
  'Puck',
  'Kore',
  'Aoede',
]);

export interface VoiceSelectionOptions {
  voiceId?: VoiceId;
  voiceStyle?: VoiceStyleChoice;
  speakingRate?: number;
}

function buildLockedStylePrompt(
  voiceId: VoiceId,
  voiceStyle: VoiceStyleChoice,
  speakingRate: number
): string {
  const isFemale = voiceId === 'Kore' || voiceId === 'Aoede';
  const voiceTimbre = isFemale
    ? 'Use a steady, clear female narrator voice with consistent vocal pitch and warm resonance.'
    : 'Use a steady, deep male narrator voice with consistent vocal pitch and resonant bass.';

  const styleLine =
    voiceStyle === 'calm'
      ? 'Deliver in a calm, reflective, composed documentary tone with gentle, unhurried phrasing.'
      : voiceStyle === 'energetic'
        ? 'Deliver in an engaging, crisp, confident documentary host tone with clear emphasis on key words.'
        : 'Deliver like a serious, analytical, investigative Bangladeshi documentary narrator (like Decode Bangla) with measured, authoritative phrasing.';

  let paceLine =
    'Maintain a steady, natural 1.0x narration pace with deliberate pauses at dari (।), commas, and paragraph breaks.';
  if (speakingRate <= 0.92) {
    paceLine = `Speak at a slower, deliberate ${speakingRate.toFixed(2)}x pace with unhurried articulation and clear pauses at dari (।), commas, and paragraph breaks.`;
  } else if (speakingRate >= 1.08) {
    paceLine = `Speak at a brisk, tight ${speakingRate.toFixed(2)}x pace while keeping every word crisp and pauses natural at dari (।) and commas.`;
  }

  return (
    `[Voice & Pronunciation Direction — DO NOT SPEAK THESE INSTRUCTIONS]\n` +
    `1. Language & Accent: Speak in pure, natural, authentic Bangladeshi Standard Bangla (বিশুদ্ধ প্রমিত বাংলা উচ্চারণ) with native Dhaka pronunciation. Strictly avoid any English/Western phonetic accent on Bangla text, code-mixed English cadence, or Kolkata/West Bengal sing-song intonation.\n` +
    `2. Bangla Phonetics: Articulate every Bangla vowel, dental vs. retroflex stop (ত/থ/দ/ধ vs ট/ঠ/ড/ঢ), aspirated consonant (খ, ঘ, ছ, ঝ, ঠ, ঢ, থ, ধ, ফ, ভ), nasalized vowel (ঁ), and conjunct (যুক্তবর্ণ) cleanly and naturally.\n` +
    `3. Locked Speaker Identity: ${voiceTimbre} ${styleLine} ${paceLine} Keep the exact same speaker voice, pitch register, and prosody across every segment.\n\n` +
    `Read ONLY the script below aloud:\n`
  );
}

/**
 * Capture and freeze the selected voiceId and delivery settings once before
 * chunked synthesis begins so every chunk uses identical voice parameters.
 */
export function createLockedVoiceConfig(
  options?: VoiceSelectionOptions
): Readonly<VoiceLockConfig> {
  const rawVoice = options?.voiceId ?? DEFAULT_VOICE_ID;
  const voiceId: VoiceId = ALLOWED_VOICE_IDS.has(rawVoice) ? rawVoice : DEFAULT_VOICE_ID;
  const voiceStyle: VoiceStyleChoice =
    options?.voiceStyle === 'calm' ||
    options?.voiceStyle === 'energetic' ||
    options?.voiceStyle === 'documentary'
      ? options.voiceStyle
      : 'documentary';
  const rawRate = options?.speakingRate ?? 1.0;
  const speakingRate = Number.isFinite(rawRate)
    ? Math.min(1.15, Math.max(0.85, Math.round(rawRate * 100) / 100))
    : 1.0;

  return Object.freeze({
    voiceId,
    languageCode: LOCKED_LANGUAGE_CODE,
    voiceStyle,
    speakingRate,
    stylePrompt: buildLockedStylePrompt(voiceId, voiceStyle, speakingRate),
    temperature: LOCKED_TTS_TEMPERATURE,
  });
}

export interface VoiceJobProgressInfo {
  phase: 'synthesizing' | 'aligning' | 'retrying' | 'stitching';
  currentPart: number;
  totalParts: number;
  voiceId: VoiceId;
  compactLabel: string;
  detailMessage: string;
}

const INTER_CHUNK_PAUSE_MS = 260;
const CHUNK_PACING_DELAY_MS = 600;
const SINGLE_CHUNK_MAX_WORDS = 95;
const TARGET_CHUNK_MAX_WORDS = 80;
const MIN_TRAILING_CHUNK_WORDS = 24;
const MAX_MERGED_CHUNK_WORDS = 108;
const MIN_SUBSPLIT_WORDS = 26;

const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 20000;
const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_API_STATUSES = new Set([
  'UNAVAILABLE',
  'INTERNAL',
  'DEADLINE_EXCEEDED',
  'RESOURCE_EXHAUSTED',
]);

class GeminiHttpError extends Error {
  public readonly httpStatus: number;
  public readonly apiStatus: string;
  public readonly retryAfterMs?: number;

  constructor(
    message: string,
    httpStatus: number,
    apiStatus = '',
    retryAfterMs?: number
  ) {
    super(message);
    this.name = 'GeminiHttpError';
    this.httpStatus = httpStatus;
    this.apiStatus = apiStatus;
    this.retryAfterMs = retryAfterMs;
  }
}

function createAbortError(): Error {
  return new DOMException('Voice generation cancelled.', 'AbortError');
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(MAX_RETRY_DELAY_MS, Math.max(1000, Math.round(seconds * 1000)));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.max(1000, diff));
    }
  }
  return undefined;
}

function isRetryableGeminiError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof GeminiHttpError) {
    if (RETRYABLE_HTTP_STATUSES.has(err.httpStatus)) return true;
    if (err.apiStatus && RETRYABLE_API_STATUSES.has(err.apiStatus.toUpperCase())) return true;
    const lower = err.message.toLowerCase();
    return (
      lower.includes('unavailable') ||
      lower.includes('overloaded') ||
      lower.includes('high demand') ||
      lower.includes('try again')
    );
  }
  // Fetch network drops / transient browser socket errors
  if (err instanceof TypeError) {
    return true;
  }
  return false;
}

function getRetryReasonLabel(err: unknown): string {
  if (err instanceof GeminiHttpError) {
    if (err.httpStatus && err.apiStatus) return `HTTP ${err.httpStatus} / ${err.apiStatus}`;
    if (err.httpStatus) return `HTTP ${err.httpStatus}`;
    if (err.apiStatus) return err.apiStatus;
  }
  return 'Network / Server';
}

function computeBackoffMs(attemptIndex: number, err: unknown): number {
  if (err instanceof GeminiHttpError && err.retryAfterMs) {
    return err.retryAfterMs;
  }
  const exponential = BASE_RETRY_DELAY_MS * Math.pow(2, attemptIndex);
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(MAX_RETRY_DELAY_MS, exponential + jitter);
}

async function waitWithRetryCountdown(
  delayMs: number,
  retryNum: number,
  maxRetries: number,
  reasonLabel: string,
  onProgress?: (message: string, isRetrying?: boolean) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!onProgress) {
    await sleep(delayMs, signal);
    return;
  }

  let remainingSec = Math.max(1, Math.ceil(delayMs / 1000));
  const startedAt = Date.now();

  while (true) {
    throwIfAborted(signal);
    const elapsed = Date.now() - startedAt;
    const leftMs = delayMs - elapsed;
    if (leftMs <= 0) break;

    remainingSec = Math.max(1, Math.ceil(leftMs / 1000));
    onProgress(
      `সার্ভার ব্যস্ত (${reasonLabel}) — ${remainingSec} সেকেন্ড পরে আবার চেষ্টা (${retryNum}/${maxRetries}) · Retrying in ${remainingSec}s`,
      true
    );
    await sleep(Math.min(1000, leftMs), signal);
  }
}

interface ParsedPcm {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function readAscii(view: DataView, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(view.getUint8(start + i));
  }
  return out;
}

function writeAscii(view: DataView, start: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(start + i, text.charCodeAt(i));
  }
}

function parseSampleRateFromMimeType(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = /rate=(\d+)/i.exec(mimeType);
  if (match) {
    const rate = Number(match[1]);
    if (Number.isFinite(rate) && rate >= 8000 && rate <= 96000) {
      return rate;
    }
  }
  return 24000;
}

function parseAudioBytes(audioBytes: Uint8Array, mimeType?: string): ParsedPcm {
  if (audioBytes.length >= 44) {
    const view = new DataView(
      audioBytes.buffer,
      audioBytes.byteOffset,
      audioBytes.byteLength
    );
    if (readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'WAVE') {
      let offset = 12;
      let sampleRate = 24000;
      let channels = 1;
      let bitsPerSample = 16;
      let pcmData = audioBytes.subarray(44);

      while (offset + 8 <= audioBytes.length) {
        const chunkId = readAscii(view, offset, 4);
        const chunkSize = view.getUint32(offset + 4, true);
        const chunkStart = offset + 8;

        if (chunkId === 'fmt ' && chunkStart + 16 <= audioBytes.length) {
          channels = view.getUint16(chunkStart + 2, true);
          sampleRate = view.getUint32(chunkStart + 4, true);
          bitsPerSample = view.getUint16(chunkStart + 14, true);
        } else if (chunkId === 'data') {
          const end = Math.min(chunkStart + chunkSize, audioBytes.length);
          pcmData = audioBytes.subarray(chunkStart, end);
          break;
        }

        offset = chunkStart + chunkSize + (chunkSize % 2);
      }

      return { sampleRate, channels, bitsPerSample, pcmData };
    }
  }

  return {
    sampleRate: parseSampleRateFromMimeType(mimeType),
    channels: 1,
    bitsPerSample: 16,
    pcmData: audioBytes,
  };
}

function buildWavBytes(
  pcmData: Uint8Array,
  sampleRate: number,
  channels: number,
  bitsPerSample: number
): Uint8Array {
  const out = new Uint8Array(44 + pcmData.length);
  const view = new DataView(out.buffer);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + pcmData.length, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, pcmData.length, true);
  out.set(pcmData, 44);

  return out;
}

function downsampleWavBytes(wavBytes: Uint8Array): Uint8Array {
  const parsed = parseAudioBytes(wavBytes, 'audio/wav');
  const totalSamples = Math.floor(parsed.pcmData.length / (2 * parsed.channels));
  if (totalSamples === 0) return wavBytes;

  const pcmView = new DataView(
    parsed.pcmData.buffer,
    parsed.pcmData.byteOffset,
    parsed.pcmData.byteLength
  );
  const downsampledCount = Math.floor(totalSamples / 2);
  const outPcm = new Uint8Array(downsampledCount * 2);
  const outView = new DataView(outPcm.buffer);

  for (let i = 0; i < downsampledCount; i++) {
    const sample = pcmView.getInt16(i * 2 * 2 * parsed.channels, true);
    outView.setInt16(i * 2, sample, true);
  }
  return buildWavBytes(outPcm, Math.round(parsed.sampleRate / 2), 1, 16);
}

function countWords(text: string): number {
  const matches = text.trim().match(/\S+/g);
  return matches ? matches.length : 0;
}

function splitLongSegmentByWords(segment: string, maxWords: number): string[] {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [segment.trim()];
  const count = Math.ceil(words.length / maxWords);
  const perChunk = Math.ceil(words.length / count);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += perChunk) {
    out.push(words.slice(i, i + perChunk).join(' '));
  }
  return out;
}

function splitParagraphIntoUnits(paragraph: string, targetMaxWords: number): string[] {
  if (countWords(paragraph) <= targetMaxWords) {
    return [paragraph];
  }
  const sentences = paragraph
    .split(/(?<=[।?!.])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const sentence of sentences) {
    if (countWords(sentence) <= SINGLE_CHUNK_MAX_WORDS) {
      units.push(sentence);
    } else {
      const clauses = sentence
        .split(/(?<=[,;—–:])\s+/)
        .map((c) => c.trim())
        .filter(Boolean);
      for (const clause of clauses) {
        if (countWords(clause) <= SINGLE_CHUNK_MAX_WORDS) {
          units.push(clause);
        } else {
          units.push(...splitLongSegmentByWords(clause, targetMaxWords));
        }
      }
    }
  }
  return units;
}

/**
 * Split long narration scripts at paragraph, sentence, or clause boundaries into
 * balanced ~60–90 word chunks (~30–45s each). Keeps short scripts as a single chunk.
 */
export function splitScriptIntoChunks(
  script: string,
  targetMaxWords = TARGET_CHUNK_MAX_WORDS,
  singleChunkMaxWords = SINGLE_CHUNK_MAX_WORDS
): string[] {
  const cleaned = script.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (countWords(cleaned) <= singleChunkMaxWords) {
    return [cleaned];
  }

  const paragraphs = cleaned
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';
  let currentWords = 0;

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) {
      chunks.push(trimmed);
    }
    current = '';
    currentWords = 0;
  };

  for (const paragraph of paragraphs) {
    const pWords = countWords(paragraph);
    if (pWords <= targetMaxWords) {
      if (current && currentWords + pWords > targetMaxWords) {
        flush();
      }
      current = current ? `${current}\n${paragraph}` : paragraph;
      currentWords += pWords;
      continue;
    }

    const units = splitParagraphIntoUnits(paragraph, targetMaxWords);
    for (let u = 0; u < units.length; u++) {
      const unit = units[u];
      const uWords = countWords(unit);
      if (current && currentWords + uWords > targetMaxWords) {
        flush();
      }
      const sep = current ? (u === 0 ? '\n' : ' ') : '';
      current = current ? `${current}${sep}${unit}` : unit;
      currentWords += uWords;
    }
  }
  flush();

  // Merge tiny trailing orphan chunk back into the previous chunk if still manageable
  if (chunks.length >= 2) {
    const lastIdx = chunks.length - 1;
    const lastWords = countWords(chunks[lastIdx]);
    const prevWords = countWords(chunks[lastIdx - 1]);
    if (lastWords < MIN_TRAILING_CHUNK_WORDS && prevWords + lastWords <= MAX_MERGED_CHUNK_WORDS) {
      chunks[lastIdx - 1] = `${chunks[lastIdx - 1]}\n${chunks[lastIdx]}`;
      chunks.pop();
    }
  }

  return chunks;
}

/**
 * Convert a parsed PCM chunk into interleaved 16-bit PCM matching the canonical
 * sample rate and channel count so stitched audio has zero speed or pitch drift.
 */
function normalizeChunkPcmToCanonical(
  chunk: ParsedPcm,
  targetSampleRate: number,
  targetChannels: number
): Int16Array {
  const srcChannels = Math.max(1, chunk.channels || 1);
  const srcRate = Math.max(8000, chunk.sampleRate || targetSampleRate);
  const srcBytesPerSample = chunk.bitsPerSample === 8 ? 1 : 2;
  const srcFrames = Math.floor(chunk.pcmData.length / (srcBytesPerSample * srcChannels));
  if (srcFrames === 0) return new Int16Array(0);

  const view = new DataView(
    chunk.pcmData.buffer,
    chunk.pcmData.byteOffset,
    chunk.pcmData.byteLength
  );

  const readSample = (frameIdx: number, ch: number): number => {
    const clampedCh = Math.min(ch, srcChannels - 1);
    const offset = (frameIdx * srcChannels + clampedCh) * srcBytesPerSample;
    if (srcBytesPerSample === 1) {
      return ((view.getUint8(offset) - 128) / 128) * 32767;
    }
    return view.getInt16(offset, true);
  };

  const outFrames =
    srcRate === targetSampleRate
      ? srcFrames
      : Math.max(1, Math.round((srcFrames * targetSampleRate) / srcRate));

  const out = new Int16Array(outFrames * targetChannels);

  for (let i = 0; i < outFrames; i++) {
    const srcPos = srcRate === targetSampleRate ? i : (i * srcRate) / targetSampleRate;
    const f0 = Math.min(srcFrames - 1, Math.floor(srcPos));
    const f1 = Math.min(srcFrames - 1, f0 + 1);
    const frac = srcPos - f0;

    for (let ch = 0; ch < targetChannels; ch++) {
      let val0: number;
      let val1: number;
      if (srcChannels === 1 || targetChannels === srcChannels) {
        val0 = readSample(f0, ch);
        val1 = readSample(f1, ch);
      } else {
        // Downmix multi-channel source cleanly to mono
        let sum0 = 0;
        let sum1 = 0;
        for (let sc = 0; sc < srcChannels; sc++) {
          sum0 += readSample(f0, sc);
          sum1 += readSample(f1, sc);
        }
        val0 = sum0 / srcChannels;
        val1 = sum1 / srcChannels;
      }
      const interpolated = val0 + (val1 - val0) * frac;
      out[i * targetChannels + ch] = Math.max(-32768, Math.min(32767, Math.round(interpolated)));
    }
  }

  return out;
}

function applyChunkEdgeFade(pcm: Int16Array, sampleRate: number, channels: number): void {
  const frames = Math.floor(pcm.length / Math.max(1, channels));
  const fadeFrames = Math.min(Math.floor(frames / 4), Math.round(sampleRate * 0.012));
  if (fadeFrames <= 1) return;

  for (let i = 0; i < fadeFrames; i++) {
    const gainIn = i / fadeFrames;
    const gainOut = i / fadeFrames;
    const endFrame = frames - 1 - i;

    for (let ch = 0; ch < channels; ch++) {
      const inIdx = i * channels + ch;
      const outIdx = endFrame * channels + ch;
      pcm[inIdx] = Math.round(pcm[inIdx] * gainIn);
      pcm[outIdx] = Math.round(pcm[outIdx] * gainOut);
    }
  }
}

function int16ToMonoFloat32(pcm: Int16Array, channels: number): Float32Array {
  const frames = Math.floor(pcm.length / Math.max(1, channels));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    if (channels <= 1) {
      mono[i] = pcm[i] / 32768;
    } else {
      let sum = 0;
      for (let ch = 0; ch < channels; ch++) {
        sum += pcm[i * channels + ch];
      }
      mono[i] = sum / (channels * 32768);
    }
  }
  return mono;
}

function isAuthOrKeyError(err: unknown): boolean {
  if (err instanceof GeminiHttpError) {
    return err.httpStatus === 400 || err.httpStatus === 401 || err.httpStatus === 403;
  }
  return false;
}

async function callGeminiRestOnce(
  model: string,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  throwIfAborted(signal);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new GeminiHttpError(
      `Gemini API error (HTTP ${res.status}): ${text.slice(0, 200)}`,
      res.status,
      res.status === 503 ? 'UNAVAILABLE' : '',
      retryAfterMs
    );
  }

  if (!res.ok) {
    const errObj = parsed.error as
      | { code?: number; message?: string; status?: string }
      | undefined;
    const code = errObj?.code ?? res.status;
    const msg = errObj?.message || `Gemini API error (HTTP ${res.status})`;
    const apiStatus = errObj?.status ?? '';
    const statusSuffix = apiStatus ? ` (${apiStatus})` : '';
    throw new GeminiHttpError(`${code} ${msg}${statusSuffix}`, code, apiStatus, retryAfterMs);
  }

  return parsed;
}

async function callGeminiRest(
  model: string,
  apiKey: string,
  body: Record<string, unknown>,
  onProgress?: (message: string, isRetrying?: boolean) => void,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    throwIfAborted(signal);
    try {
      if (attempt > 0) {
        onProgress?.(
          `আবার চেষ্টা করা হচ্ছে (${attempt}/${MAX_RETRIES})... · Retrying (${attempt}/${MAX_RETRIES})...`,
          true
        );
      }
      return await callGeminiRestOnce(model, apiKey, body, signal);
    } catch (err: unknown) {
      if (isAbortError(err)) throw err;
      lastError = err;
      const canRetry = isRetryableGeminiError(err) && attempt < MAX_RETRIES;
      if (!canRetry) {
        if (isRetryableGeminiError(err) && attempt >= MAX_RETRIES) {
          const reason = getRetryReasonLabel(err);
          throw new Error(
            `সার্ভার সাময়িকভাবে ব্যস্ত (${reason})। ${MAX_RETRIES} বার চেষ্টা করার পরেও সফল হয়নি — কিছুক্ষণ পর আবার চেষ্টা করুন। (Temporary server spike after ${MAX_RETRIES} retries; please try again shortly.)`
          );
        }
        throw err;
      }

      const delayMs = computeBackoffMs(attempt, err);
      const reasonLabel = getRetryReasonLabel(err);
      await waitWithRetryCountdown(
        delayMs,
        attempt + 1,
        MAX_RETRIES,
        reasonLabel,
        onProgress,
        signal
      );
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Gemini API request failed.');
}

async function synthesizeTtsChunkBrowser(
  text: string,
  apiKey: string,
  lockedVoice: Readonly<VoiceLockConfig>,
  onProgress?: (message: string, isRetrying?: boolean) => void,
  signal?: AbortSignal
): Promise<ParsedPcm> {
  if (!ALLOWED_VOICE_IDS.has(lockedVoice.voiceId)) {
    throw new Error(`Invalid locked voice identity "${lockedVoice.voiceId}".`);
  }

  // Always send the exact same locked voiceName and generation settings across retries & chunks.
  const data = await callGeminiRest(
    TTS_MODEL,
    apiKey,
    {
      contents: [{ parts: [{ text: `${lockedVoice.stylePrompt}${text}` }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        temperature: lockedVoice.temperature,
        speechConfig: {
          languageCode: lockedVoice.languageCode,
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: lockedVoice.voiceId,
            },
          },
        },
      },
    },
    onProgress,
    signal
  );

  const candidates =
    (data.candidates as Array<{
      finishReason?: string;
      content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
    }>) ?? [];

  const parts = candidates[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error(
      `Gemini TTS (${TTS_MODEL}) returned no audio data. Finish reason: ${
        candidates[0]?.finishReason ?? 'unknown'
      }`
    );
  }

  const rawBytes = base64ToUint8Array(audioPart.inlineData.data);
  return parseAudioBytes(rawBytes, audioPart.inlineData.mimeType);
}

/**
 * Synthesize a chunk with automatic smaller sub-chunk fallback if a long single
 * chunk hits length/empty-audio limits, always reusing the exact same locked voice.
 */
async function synthesizeChunkWithAutoSubSplit(
  chunkText: string,
  apiKey: string,
  lockedVoice: Readonly<VoiceLockConfig>,
  onProgress?: (message: string, isRetrying?: boolean) => void,
  signal?: AbortSignal,
  depth = 0
): Promise<ParsedPcm> {
  try {
    return await synthesizeTtsChunkBrowser(chunkText, apiKey, lockedVoice, onProgress, signal);
  } catch (err: unknown) {
    if (isAbortError(err) || isAuthOrKeyError(err)) {
      throw err;
    }

    const words = countWords(chunkText);
    const errMsg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    const looksLikeLengthOrEmptyLimit =
      errMsg.includes('no audio data') ||
      errMsg.includes('max_tokens') ||
      errMsg.includes('too long') ||
      errMsg.includes('length') ||
      errMsg.includes('413');

    // Only auto-split when single pass exceeds TTS limits / length and chunk is splittable
    if (depth === 0 && words >= MIN_SUBSPLIT_WORDS && looksLikeLengthOrEmptyLimit) {
      const halfWords = Math.max(18, Math.ceil(words / 2));
      const subChunks = splitScriptIntoChunks(chunkText, halfWords, halfWords);
      if (subChunks.length > 1) {
        onProgress?.(
          `অংশটি বড় হওয়ায় ${subChunks.length} ভাগে (${lockedVoice.voiceId} লকড) তৈরি হচ্ছে...`
        );
        let rate = 24000;
        let channels = 1;
        const pcms: Int16Array[] = [];
        for (let s = 0; s < subChunks.length; s++) {
          throwIfAborted(signal);
          if (s > 0) await sleep(CHUNK_PACING_DELAY_MS, signal);
          const parsed = await synthesizeChunkWithAutoSubSplit(
            subChunks[s],
            apiKey,
            lockedVoice,
            onProgress,
            signal,
            depth + 1
          );
          if (s === 0) {
            rate = parsed.sampleRate || 24000;
            channels = Math.max(1, Math.min(2, parsed.channels || 1));
          }
          const norm = normalizeChunkPcmToCanonical(parsed, rate, channels);
          applyChunkEdgeFade(norm, rate, channels);
          pcms.push(norm);
        }
        const totalSamples = pcms.reduce((acc, arr) => acc + arr.length, 0);
        const combined = new Int16Array(totalSamples);
        let offset = 0;
        for (const p of pcms) {
          combined.set(p, offset);
          offset += p.length;
        }
        return {
          sampleRate: rate,
          channels,
          bitsPerSample: 16,
          pcmData: new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength),
        };
      }
    }

    throw err;
  }
}

async function alignSubtitlesWithModelBrowser(
  model: string,
  apiKey: string,
  script: string,
  wavBytes: Uint8Array,
  exactDurationMs: number,
  exactDurationSec: number,
  firstSpeechMs: number,
  lastSpeechMs: number,
  speechIntervals: SpeechInterval[],
  onProgress?: (message: string, isRetrying?: boolean) => void,
  signal?: AbortSignal
): Promise<AlignedSubtitleCue[]> {
  const audioForAlignment =
    wavBytes.length > 14 * 1024 * 1024 ? downsampleWavBytes(wavBytes) : wavBytes;

  const prompt = buildAudioSyncedSrtPrompt({
    script,
    exactDurationMs,
    exactDurationSec,
    firstSpeechMs,
    lastSpeechMs,
    speechIntervals,
  });

  const data = await callGeminiRest(
    model,
    apiKey,
    {
      systemInstruction: {
        parts: [
          {
            text: 'You listen to spoken Bengali audio and output drift-free, millisecond-accurate forced-aligned 3-to-5-word subtitle cues in strict HH:MM:SS,mmm SRT format using exact Shuddho Bangla spelling from the reference script.',
          },
        ],
      },
      contents: [
        {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/wav',
                data: uint8ArrayToBase64(audioForAlignment),
              },
            },
            { text: prompt },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            cues: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  startTime: {
                    type: 'STRING',
                    description: 'Strict valid SRT start timestamp formatted as HH:MM:SS,mmm',
                  },
                  endTime: {
                    type: 'STRING',
                    description: 'Strict valid SRT end timestamp formatted as HH:MM:SS,mmm',
                  },
                  text: {
                    type: 'STRING',
                    description: 'Short 3-to-5-word exact Shuddho Bangla phrase',
                  },
                  words: {
                    type: 'ARRAY',
                    description: 'Exact word-by-word timing inside this cue',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        startTime: {
                          type: 'STRING',
                          description: 'Word start timestamp formatted as HH:MM:SS,mmm',
                        },
                        endTime: {
                          type: 'STRING',
                          description: 'Word end timestamp formatted as HH:MM:SS,mmm',
                        },
                        text: {
                          type: 'STRING',
                          description: 'Single spoken word from this cue',
                        },
                      },
                      required: ['startTime', 'endTime', 'text'],
                    },
                  },
                },
                required: ['startTime', 'endTime', 'text'],
              },
            },
          },
          required: ['cues'],
        },
      },
    },
    onProgress,
    signal
  );

  const candidates =
    (data.candidates as Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>) ?? [];
  const rawText = candidates[0]?.content?.parts?.[0]?.text?.trim();
  if (!rawText) {
    return buildProportionalFallbackCues(
      script,
      exactDurationMs,
      speechIntervals,
      firstSpeechMs,
      lastSpeechMs
    );
  }

  const parsed = JSON.parse(rawText) as { cues?: RawAlignedCueInput[] };
  const normalized = normalizeAndAlignCues(
    parsed.cues ?? [],
    exactDurationMs,
    firstSpeechMs,
    lastSpeechMs
  );
  return normalized.length > 0
    ? normalized
    : buildProportionalFallbackCues(
        script,
        exactDurationMs,
        speechIntervals,
        firstSpeechMs,
        lastSpeechMs
      );
}

export interface VoiceGenerationOptions {
  signal?: AbortSignal;
  onStatus?: (info: VoiceJobProgressInfo) => void;
}

export async function generateVoiceAndCaptionsInBrowser(
  script: string,
  apiKey: string,
  onProgress: (message: string) => void,
  voiceSelection?: VoiceSelectionOptions,
  options?: VoiceGenerationOptions
): Promise<StudioGenerationResponse> {
  const signal = options?.signal;
  const onStatus = options?.onStatus;

  throwIfAborted(signal);

  // Capture and freeze voice identity & delivery parameters ONCE before chunking.
  const lockedVoice = createLockedVoiceConfig(voiceSelection);

  const chunks = splitScriptIntoChunks(script);
  if (chunks.length === 0) {
    throw new Error('Enter your Bengali narration script to generate voiceover and captions.');
  }

  const totalParts = chunks.length;
  const isMultiPart = totalParts > 1;

  let canonicalSampleRate = 24000;
  let canonicalChannels = 1;
  let silenceFrames = 0;

  const stitchedPcmChunks: Int16Array[] = [];
  const allOffsetCues: AlignedSubtitleCue[] = [];
  let cumulativeFrames = 0;
  let prevGlobalEndMs = 0;
  let usedCaptionModel = PRIMARY_SRT_MODEL;

  for (let i = 0; i < totalParts; i++) {
    throwIfAborted(signal);
    if (i > 0) {
      await sleep(CHUNK_PACING_DELAY_MS, signal);
    }

    const chunkText = chunks[i];
    const partLabel = isMultiPart ? `part ${i + 1}/${totalParts}` : '';
    const bnPartLabel = isMultiPart ? `অংশ ${i + 1}/${totalParts}` : '';

    const emitStatus = (
      phase: VoiceJobProgressInfo['phase'],
      detailMessage: string,
      compactOverride?: string
    ) => {
      onProgress(detailMessage);
      onStatus?.({
        phase,
        currentPart: i + 1,
        totalParts,
        voiceId: lockedVoice.voiceId,
        compactLabel:
          compactOverride ??
          (isMultiPart ? `Reel Voice ${i + 1}/${totalParts}...` : 'Reel Voice...'),
        detailMessage,
      });
    };

    const partProgress = (msg: string, isRetrying = false) => {
      const full = isMultiPart
        ? `Generating ${partLabel} (${lockedVoice.voiceId} locked) · ${msg}`
        : `${lockedVoice.voiceId} · ${msg}`;
      const compact = isRetrying
        ? isMultiPart
          ? `Retry ${i + 1}/${totalParts}...`
          : 'Retrying Voice...'
        : isMultiPart
          ? `Reel Voice ${i + 1}/${totalParts}...`
          : 'Reel Voice...';
      emitStatus(isRetrying ? 'retrying' : 'synthesizing', full, compact);
    };

    emitStatus(
      'synthesizing',
      isMultiPart
        ? `Generating ${partLabel} (${lockedVoice.voiceId} locked) · ${bnPartLabel} ভয়েস তৈরি হচ্ছে...`
        : `Synthesizing ${lockedVoice.voiceId} voiceover...`
    );

    let rawParsed: ParsedPcm;
    try {
      rawParsed = await synthesizeChunkWithAutoSubSplit(
        chunkText,
        apiKey,
        lockedVoice,
        partProgress,
        signal
      );
    } catch (err: unknown) {
      if (isAbortError(err) || isAuthOrKeyError(err)) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : String(err);
      if (isMultiPart) {
        throw new Error(
          `Part ${i + 1}/${totalParts} failed while using locked voice "${lockedVoice.voiceId}" (no voice switch performed): ${detail}`
        );
      }
      throw err instanceof Error ? err : new Error(detail);
    }

    throwIfAborted(signal);

    if (i === 0) {
      canonicalSampleRate = rawParsed.sampleRate || 24000;
      canonicalChannels = Math.max(1, Math.min(2, rawParsed.channels || 1));
      silenceFrames = Math.round((canonicalSampleRate * INTER_CHUNK_PAUSE_MS) / 1000);
    }

    const normalizedPcm = normalizeChunkPcmToCanonical(
      rawParsed,
      canonicalSampleRate,
      canonicalChannels
    );
    applyChunkEdgeFade(normalizedPcm, canonicalSampleRate, canonicalChannels);
    const chunkFrames = Math.floor(normalizedPcm.length / canonicalChannels);
    const chunkWavBytes = new Uint8Array(
      normalizedPcm.buffer,
      normalizedPcm.byteOffset,
      normalizedPcm.byteLength
    );
    const chunkWav = buildWavBytes(chunkWavBytes, canonicalSampleRate, canonicalChannels, 16);
    const chunkBlob = new Blob([chunkWav.slice().buffer], { type: 'audio/wav' });

    // Analyze exact acoustic metrics for this chunk directly from its decoded WAV
    const chunkMetrics = await decodeAudioBlobWithWebAudio(chunkBlob);
    throwIfAborted(signal);

    const exactChunkDurationMs = Math.max(1, Math.round((chunkFrames / canonicalSampleRate) * 1000));
    const chunkOffsetMs = (cumulativeFrames / canonicalSampleRate) * 1000;
    const chunkEndLimitMs = ((cumulativeFrames + chunkFrames) / canonicalSampleRate) * 1000;

    emitStatus(
      'aligning',
      isMultiPart
        ? `Aligning ${partLabel} (Captions) · ${bnPartLabel} সাবটাইটেল সিঙ্ক হচ্ছে...`
        : 'Aligning 3–5 word Bengali captions with zero drift...',
      isMultiPart ? `Sync ${i + 1}/${totalParts}...` : 'Syncing Captions...'
    );

    let chunkCues: AlignedSubtitleCue[];
    try {
      chunkCues = await alignSubtitlesWithModelBrowser(
        PRIMARY_SRT_MODEL,
        apiKey,
        chunkText,
        chunkWav,
        exactChunkDurationMs,
        exactChunkDurationMs / 1000,
        chunkMetrics.firstSpeechMs,
        Math.min(exactChunkDurationMs, chunkMetrics.lastSpeechMs),
        chunkMetrics.speechIntervals.map((iv) => ({
          startMs: Math.min(exactChunkDurationMs, iv.startMs),
          endMs: Math.min(exactChunkDurationMs, iv.endMs),
        })),
        (msg, isRetrying) => {
          emitStatus(
            isRetrying ? 'retrying' : 'aligning',
            isMultiPart ? `Aligning ${partLabel} · ${msg}` : msg,
            isRetrying
              ? isMultiPart
                ? `Retry ${i + 1}/${totalParts}...`
                : 'Retrying Sync...'
              : isMultiPart
                ? `Sync ${i + 1}/${totalParts}...`
                : 'Syncing Captions...'
          );
        },
        signal
      );
    } catch (err: unknown) {
      if (isAbortError(err) || isAuthOrKeyError(err)) {
        throw err;
      }

      const msg = err instanceof Error ? err.message : String(err);
      const isModelUnavailable =
        msg.includes('404') ||
        msg.toLowerCase().includes('no longer available') ||
        msg.toLowerCase().includes('not_found');

      if (isModelUnavailable) {
        usedCaptionModel = FALLBACK_SRT_MODEL;
        try {
          chunkCues = await alignSubtitlesWithModelBrowser(
            FALLBACK_SRT_MODEL,
            apiKey,
            chunkText,
            chunkWav,
            exactChunkDurationMs,
            exactChunkDurationMs / 1000,
            chunkMetrics.firstSpeechMs,
            Math.min(exactChunkDurationMs, chunkMetrics.lastSpeechMs),
            chunkMetrics.speechIntervals,
            (retryMsg, isRetrying) => {
              emitStatus(
                isRetrying ? 'retrying' : 'aligning',
                isMultiPart ? `Aligning ${partLabel} · ${retryMsg}` : retryMsg
              );
            },
            signal
          );
        } catch (fallbackErr: unknown) {
          if (isAbortError(fallbackErr) || isAuthOrKeyError(fallbackErr)) throw fallbackErr;
          chunkCues = buildProportionalFallbackCues(
            chunkText,
            exactChunkDurationMs,
            chunkMetrics.speechIntervals,
            chunkMetrics.firstSpeechMs,
            Math.min(exactChunkDurationMs, chunkMetrics.lastSpeechMs)
          );
        }
      } else {
        // Keep already-generated audio parts intact on a persistent alignment spike
        chunkCues = buildProportionalFallbackCues(
          chunkText,
          exactChunkDurationMs,
          chunkMetrics.speechIntervals,
          chunkMetrics.firstSpeechMs,
          Math.min(exactChunkDurationMs, chunkMetrics.lastSpeechMs)
        );
      }
    }

    // Shift every cue AND word timestamp by exact cumulative duration of prior chunks
    for (const cue of chunkCues) {
      const shiftedStart = Math.max(
        prevGlobalEndMs,
        Math.min(Math.round(chunkEndLimitMs) - 20, Math.round(chunkOffsetMs + cue.startMs))
      );
      const shiftedEnd = Math.max(
        shiftedStart + 20,
        Math.min(Math.round(chunkEndLimitMs), Math.round(chunkOffsetMs + cue.endMs))
      );
      if (shiftedStart >= shiftedEnd) continue;

      let shiftedWords = cue.words;
      if (cue.words && cue.words.length > 0) {
        let wordCursor = shiftedStart;
        const mappedWords: NonNullable<AlignedSubtitleCue['words']> = [];
        for (const w of cue.words) {
          const wStart = Math.max(
            wordCursor,
            Math.min(shiftedEnd - 10, Math.round(chunkOffsetMs + w.startMs))
          );
          const wEnd = Math.max(
            wStart + 10,
            Math.min(shiftedEnd, Math.round(chunkOffsetMs + w.endMs))
          );
          if (wStart < wEnd) {
            mappedWords.push({ text: w.text, startMs: wStart, endMs: wEnd });
            wordCursor = wEnd;
          }
        }
        shiftedWords = mappedWords.length > 0 ? mappedWords : undefined;
      }

      allOffsetCues.push({
        index: allOffsetCues.length + 1,
        startMs: shiftedStart,
        endMs: shiftedEnd,
        text: cue.text,
        ...(shiftedWords ? { words: shiftedWords } : {}),
      });
      prevGlobalEndMs = shiftedEnd;
    }

    stitchedPcmChunks.push(normalizedPcm);
    cumulativeFrames += chunkFrames;

    if (i < totalParts - 1 && silenceFrames > 0) {
      stitchedPcmChunks.push(new Int16Array(silenceFrames * canonicalChannels));
      cumulativeFrames += silenceFrames;
      prevGlobalEndMs = Math.max(
        prevGlobalEndMs,
        Math.round((cumulativeFrames / canonicalSampleRate) * 1000)
      );
    }
  }

  throwIfAborted(signal);
  const finalMsg = isMultiPart
    ? `Stitching ${totalParts} parts into one continuous voiceover...`
    : 'Finalizing audio waveform...';
  onProgress(finalMsg);
  onStatus?.({
    phase: 'stitching',
    currentPart: totalParts,
    totalParts,
    voiceId: lockedVoice.voiceId,
    compactLabel: 'Stitching Audio...',
    detailMessage: finalMsg,
  });

  const totalSamples = cumulativeFrames * canonicalChannels;
  const stitchedPcm = new Int16Array(totalSamples);
  let sampleCursor = 0;
  for (const pcm of stitchedPcmChunks) {
    stitchedPcm.set(pcm, sampleCursor);
    sampleCursor += pcm.length;
  }

  const finalWavBytes = new Uint8Array(
    stitchedPcm.buffer,
    stitchedPcm.byteOffset,
    stitchedPcm.byteLength
  );
  const finalWav = buildWavBytes(finalWavBytes, canonicalSampleRate, canonicalChannels, 16);

  const totalDurationSec = Math.max(0.2, cumulativeFrames / canonicalSampleRate);
  const monoFloat = int16ToMonoFloat32(stitchedPcm, canonicalChannels);
  const stitchedMetrics = analyzeFloatSamples(monoFloat, canonicalSampleRate, totalDurationSec);

  return {
    audioBase64: uint8ArrayToBase64(finalWav),
    mimeType: 'audio/wav',
    sampleRate: canonicalSampleRate,
    channels: canonicalChannels,
    durationMs: Math.round(totalDurationSec * 1000),
    waveformPeaks: stitchedMetrics.waveformPeaks,
    cues: allOffsetCues,
    srt: serializeCuesToSrt(allOffsetCues),
    ttsModel: TTS_MODEL,
    captionModel: usedCaptionModel,
    voiceId: lockedVoice.voiceId,
  };
}
