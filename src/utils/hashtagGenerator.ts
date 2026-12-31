import {
  BENGALI_STOP_WORDS,
  ENGLISH_STOP_WORDS,
  stripOuterPunctuation,
} from './autoHighlight';

const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const BENGALI_VIRAMA_RE = /\u09CD/g;
const LATIN_CHAR_RE = /[A-Za-z]/;
const ACRONYM_RE = /^[A-Z]{2,6}(?:\d+)?$/;
const BARE_DIGITS_RE = /^[\d০-৯]+$/;
const URL_RE = /https?:\/\/\S+|www\.\S+/gi;
const SRT_TIME_LINE_RE =
  /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*(?:-->|–|—|-)\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/;
const HASHTAG_KEEP_RE = /[^\u0980-\u09FFa-zA-Z0-9_]/g;

const GENERAL_TAGS: Record<'card' | 'reel', string[]> = {
  card: ['#MBTStudio', '#BanglaQuote', '#বাংলা', '#BanglaPost', '#Thoughts'],
  reel: ['#MBTStudio', '#BanglaReels', '#বাংলা', '#BengaliShorts', '#Storytelling'],
};

interface CandidateInfo {
  tag: string;
  key: string;
  score: number;
  count: number;
  firstIndex: number;
}

function cleanSourceText(raw: string): string {
  const withoutUrls = raw.replace(URL_RE, ' ');
  const lines = withoutUrls
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      if (trimmed.toUpperCase() === 'WEBVTT') return false;
      if (/^\d+$/.test(trimmed)) return false;
      if (SRT_TIME_LINE_RE.test(trimmed)) return false;
      return true;
    });

  return lines
    .join(' ')
    .replace(/==([^=\n]+?)==/g, '$1')
    .replace(/\*([^*\n]+?)\*/g, '$1')
    .replace(/[_`~]/g, ' ');
}

function sanitizeTagBody(rawCore: string): string {
  const normalized = rawCore.normalize('NFC').replace(/[-–—/]+/g, '');
  const kept = normalized.replace(HASHTAG_KEEP_RE, '').trim();
  if (!kept) return '';

  // Avoid tags that are just digits or Bengali vowel signs without letters
  if (BARE_DIGITS_RE.test(kept)) return '';

  if (BENGALI_CHAR_RE.test(kept)) {
    return kept;
  }

  if (LATIN_CHAR_RE.test(kept)) {
    if (ACRONYM_RE.test(kept)) return kept;
    return kept.charAt(0).toUpperCase() + kept.slice(1).toLowerCase();
  }

  return '';
}

function isUsefulTagWord(core: string): boolean {
  if (!core) return false;
  if (BARE_DIGITS_RE.test(core)) return false;

  if (BENGALI_CHAR_RE.test(core)) {
    if (BENGALI_STOP_WORDS.has(core)) return false;
    // Drop very short 1-2 codepoint fragments (like single letters or short suffixes)
    return Array.from(core).length >= 3;
  }

  if (LATIN_CHAR_RE.test(core)) {
    const lower = core.toLowerCase();
    if (ENGLISH_STOP_WORDS.has(lower)) return false;
    if (ACRONYM_RE.test(core)) return true;
    return lower.length >= 3;
  }

  return false;
}

/**
 * Extracts relevant Bangla & English keywords from Card/Reel text and
 * returns a clean, deduplicated array of `#hashtags` plus a few general tags.
 */
export function generateHashtags(
  rawText: string,
  mode: 'card' | 'reel',
  maxTags = 12
): string[] {
  const cleaned = cleanSourceText(rawText);
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const candidates = new Map<string, CandidateInfo>();

  tokens.forEach((rawToken, idx) => {
    const core = stripOuterPunctuation(rawToken);
    if (!isUsefulTagWord(core)) return;

    const body = sanitizeTagBody(core);
    if (!body || body.length < 2) return;

    // Skip overly long compound words that make messy hashtags
    if (Array.from(body).length > 26) return;

    const lookupKey = body.toLowerCase();
    const existing = candidates.get(lookupKey);

    if (existing) {
      existing.count += 1;
      existing.score += 2.6;
      return;
    }

    let baseScore = 1;
    const isBengali = BENGALI_CHAR_RE.test(body);
    const isAcronym = ACRONYM_RE.test(body);
    const len = Array.from(body).length;

    // Prefer substantive words over tiny particles
    if (len >= 4) baseScore += Math.min(len - 3, 6) * 0.45;

    // Bengali conjuncts indicate strong topic nouns (e.g., বিদ্যুৎ, অর্থনীতি, প্রযুক্তি)
    if (isBengali) {
      const conjuncts = body.match(BENGALI_VIRAMA_RE);
      if (conjuncts && conjuncts.length > 0) {
        baseScore += 1.4 + Math.min(conjuncts.length - 1, 2) * 0.5;
      }
      // Slight preference for Bengali keywords on Bengali scripts
      baseScore += 0.6;
    } else if (isAcronym) {
      baseScore += 2.0;
    } else {
      // English proper nouns / capitalized terms inside body text carry strong topic signal
      if (rawToken[0] && /[A-Z]/.test(rawToken[0]) && idx > 0) {
        baseScore += 1.0;
      }
    }

    // Earlier terms in hook/opening carry slightly stronger topic weight
    if (idx < 18) {
      baseScore += 0.9;
    } else if (idx < 45) {
      baseScore += 0.4;
    }

    candidates.set(lookupKey, {
      tag: `#${body}`,
      key: lookupKey,
      score: baseScore,
      count: 1,
      firstIndex: idx,
    });
  });

  const sorted = Array.from(candidates.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.count !== a.count) return b.count - a.count;
    return a.firstIndex - b.firstIndex;
  });

  const targetGeneral = GENERAL_TAGS[mode];
  const maxContentTags = Math.max(4, maxTags - 3);
  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of sorted) {
    if (result.length >= maxContentTags) break;
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    result.push(item.tag);
  }

  for (const tag of targetGeneral) {
    if (result.length >= maxTags) break;
    const key = tag.slice(1).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }

  return result;
}
