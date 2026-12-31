import {
  applyHighlightToChip,
  clearAllInlineHighlights,
  extractWordChips,
  type WordChip,
} from './wordChipSync';

export interface AutoHighlightOptions {
  isSubtitleMode?: boolean;
  /** Maximum share of valid tokens to highlight (default 0.30, within 25–35%). */
  maxRatio?: number;
  /** Maximum highlighted words per subtitle cue (default 3). */
  maxPerCue?: number;
  /** Maximum highlighted words for a single Card (default 10). */
  maxPerCard?: number;
  /** When true, strips existing inline highlights and re-scores from scratch. */
  force?: boolean;
}

export interface AutoHighlightResult {
  text: string;
  highlightedCount: number;
  skippedBecauseManual: boolean;
}

const INLINE_HIGHLIGHT_RE = /(==([^=\n]+?)==|\*([^*\n]+?)\*)/;
const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u;
const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const BENGALI_VIRAMA_RE = /\u09CD/g;
const LATIN_WORD_RE = /[A-Za-z]/;
const NUMBER_RE = /[\d০-৯]/;
const CURRENCY_OR_PERCENT_RE = /[%$€£¥₹৳]|\b(?:BDT|USD|EUR|GBP|INR|Tk|taka|percent|crore|lakh)\b|টাকা|কোটি|লাখ|লক্ষ|শতাংশ/i;
const ACRONYM_RE = /^[A-Z]{2,6}(?:\d+)?$/;
const EMPHASIS_PUNCT_RE = /[!?！？]/;
const QUOTE_CHAR_RE = /["'“”‘’`«»]/;
const SURROUNDING_PUNCT_RE = /^[\s"'“”‘’`«»()[\]{}<>.,!?;:।॥–—\-…/|\\+*=#~]+|[\s"'“”‘’`«»()[\]{}<>.,!?;:।॥–—\-…/|\\+*=#~]+$/g;

export const ENGLISH_STOP_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'so', 'yet', 'for', 'as', 'if', 'than', 'then',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'to', 'of', 'in', 'on', 'with', 'at', 'by', 'from', 'up', 'down', 'into', 'onto', 'over',
  'after', 'under', 'between', 'out', 'off', 'about', 'against', 'during', 'without',
  'before', 'around', 'among', 'through', 'across', 'behind', 'beyond', 'near', 'per', 'via',
  'that', 'this', 'these', 'those', 'it', 'its', 'he', 'him', 'his', 'she', 'her', 'hers',
  'they', 'them', 'their', 'theirs', 'we', 'us', 'our', 'ours', 'you', 'your', 'yours',
  'my', 'me', 'mine', 'i', 'not', 'no', 'just', 'very', 'too', 'also', 'even', 'still',
  'here', 'there', 'when', 'where', 'why', 'how', 'what', 'who', 'whom', 'whose', 'which',
  'all', 'any', 'both', 'each', 'few', 'more', 'most', 'some', 'such', 'own', 'same',
  'other', 'only', 'now', 'well', 'back', 'like', 'get', 'got', 'go', 'goes', 'went',
  'make', 'made', 'take', 'took', 'come', 'came', 'one', 'two', 'really', 'actually',
  'literally', 'basically', 'maybe', 'perhaps', 'ever', 'never', 'always', 'often',
  'while', 'because', 'since', 'until', 'unless', 'though', 'although', 'whether',
  'much', 'many', 'such', 'let', 'lets', 'put', 'say', 'said', 'see', 'seen', 'been',
]);

export const BENGALI_STOP_WORDS: ReadonlySet<string> = new Set([
  'আমি', 'আমরা', 'তুমি', 'তোমরা', 'আপনি', 'আপনারা', 'সে', 'তারা', 'তিনি', 'তাঁরা',
  'তুই', 'তোরা', 'এটা', 'এটি', 'সেটা', 'সেটি', 'ওটা', 'ওটি', 'এগুলো', 'সেগুলো', 'ওগুলো',
  'এই', 'সেই', 'ওই', 'ঐ', 'যা', 'তা', 'যে', 'যেটা', 'যেটি', 'যারা', 'যিনি', 'যাঁরা',
  'কাকে', 'কার', 'কারো', 'কাউকে', 'কিছু', 'কোনো', 'কোন', 'সব', 'সকল', 'অনেক', 'খুব',
  'বেশ', 'একটু', 'শুধু', 'কেবল', 'মাত্র', 'এবং', 'ও', 'আর', 'কিন্তু', 'অথবা', 'বা',
  'তবে', 'তাই', 'কারণ', 'যেন', 'যাতে', 'যদি', 'তাহলে', 'তখন', 'যখন', 'এখন', 'এখানে',
  'সেখানে', 'ওখানে', 'কোথায়', 'কোথায়', 'কেন', 'কীভাবে', 'কিভাবে', 'কি', 'কী', 'কে',
  'না', 'নয়', 'নয়', 'নেই', 'নাই', 'নি', 'ছিল', 'ছিলো', 'ছিলেন', 'আছে', 'আছেন', 'আছি',
  'আছো', 'হবে', 'হয়', 'হয়', 'হলো', 'হল', 'হয়ে', 'হয়ে', 'হওয়া', 'হওয়া', 'হচ্ছে',
  'করে', 'করা', 'করি', 'করেন', 'করো', 'করছে', 'করছিল', 'করতে', 'করলে', 'করব', 'করবে',
  'করবেন', 'করেছি', 'করেছে', 'করেছেন', 'দিয়ে', 'দিয়ে', 'দিতে', 'দিলে', 'থেকে', 'হতে',
  'পর্যন্ত', 'জন্য', 'জন্যে', 'সাথে', 'সঙ্গে', 'মধ্যে', 'উপর', 'উপরে', 'ওপর', 'নিচে',
  'আগে', 'পরে', 'কাছে', 'দিকে', 'প্রতি', 'নিয়ে', 'নিয়ে', 'নিতে', 'নিলে', 'ধরে', 'বলে',
  'বলা', 'বলেন', 'বলেছে', 'বলার', 'যেতে', 'আসতে', 'থাকতে', 'হলে', 'গেল', 'যাবে',
  'তো', 'ই', 'হে', 'হ্যাঁ', 'হাঁ', 'উহ', 'আহ', 'ওহ', 'এর', 'তার', 'তাঁর', 'আমার',
  'আমাদের', 'তোমার', 'তোমাদের', 'আপনার', 'আপনাদের', 'তাদের', 'তাঁদের', 'এতে', 'তাতে',
  'ফলে', 'বরং', 'অর্থাৎ', 'মানে', 'আবার', 'তবেই', 'হয়তো', 'হয়তো', 'যদিও', 'নতুবা',
  'নাকি', 'বুঝি', 'দেখি', 'ঠিক', 'এক', 'দুই', 'তিন', 'একটা', 'একটি', 'দুটো', 'দুটি',
  'কখনো', 'কখনও', 'সবসময়', 'সবসময়', 'কোনোটা', 'বেশি', 'কম', 'যায়', 'যায়', 'গেছে',
  'গিয়ে', 'গিয়ে', 'আসে', 'এসে', 'দিয়েছে', 'দিয়েছে', 'হয়েছে', 'হয়েছে', 'হয়নি', 'হয়নি',
  'থাকে', 'থাকা', 'থাকবে', 'থাকলে', 'পারে', 'পারি', 'পারেন', 'পারো', 'পারবে', 'পেরেছে',
  'চাই', 'চাও', 'চায়', 'চায়', 'তবু', 'তবুও', 'যাক', 'যেনো', 'হলেও', 'নিয়েও', 'নিয়েও',
  'দিয়েও', 'দিয়েও', 'ওপরের', 'নিজের', 'নিজে', 'এমন', 'তেমন', 'যেমন', 'এমনকি', 'অবশ্য',
  'অবশ্যই', 'মোটেও', 'আরো', 'আরও', 'ভালো', 'ছিলনা', 'হয়না', 'হয়না', 'কিনা', 'সেজন্য',
  'এজন্য', 'তাহাতে', 'উহা', 'ইহা', 'তাহার', 'যাহা', 'তাহা', 'হইতে', 'করিয়া', 'করিয়া',
  'হইয়া', 'হইয়া',
]);

const TIMESTAMP_RANGE_RE =
  /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*(?:-->|–|—|-)\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/;

export function hasInlineHighlights(text: string): boolean {
  return INLINE_HIGHLIGHT_RE.test(text);
}

export function stripOuterPunctuation(token: string): string {
  return token.normalize('NFC').replace(SURROUNDING_PUNCT_RE, '');
}

function normalizeForLookup(token: string): string {
  return stripOuterPunctuation(token).toLowerCase();
}

function countGraphemes(word: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      let count = 0;
      for (const _ of seg.segment(word)) count += 1;
      return count;
    } catch {
      // Fallback below
    }
  }
  return Array.from(word).length;
}

function isStopWord(core: string): boolean {
  if (!core) return true;
  if (!LETTER_OR_NUMBER_RE.test(core)) return true;
  const lower = core.toLowerCase();

  // Keep numbers/currency/acronyms even if short
  if (NUMBER_RE.test(core) || CURRENCY_OR_PERCENT_RE.test(core)) return false;
  if (ACRONYM_RE.test(core)) return false;

  if (BENGALI_CHAR_RE.test(core)) {
    if (BENGALI_STOP_WORDS.has(core)) return true;
    // Filter single-cluster bare Bengali particles
    if (countGraphemes(core) <= 1) return true;
    return false;
  }

  if (ENGLISH_STOP_WORDS.has(lower)) return true;
  if (lower.length <= 2) return true;
  return false;
}

function hasEmphasisCue(rawToken: string): boolean {
  return EMPHASIS_PUNCT_RE.test(rawToken) || QUOTE_CHAR_RE.test(rawToken);
}

interface ScoredCandidate {
  chip: WordChip;
  normalized: string;
  score: number;
  positionInGroup: number;
}

function scoreChip(
  chip: WordChip,
  groupChips: WordChip[],
  positionInGroup: number,
  primarilyBengali: boolean
): number {
  const core = stripOuterPunctuation(chip.text);
  if (isStopWord(core)) return 0;

  let score = 0;
  const isBengali = BENGALI_CHAR_RE.test(core);
  const isLatin = LATIN_WORD_RE.test(core);
  const isNumeric = NUMBER_RE.test(core);
  const hasCurrencyOrPct = CURRENCY_OR_PERCENT_RE.test(chip.text);
  const isAcronym = ACRONYM_RE.test(core);

  // 1. Meaningful word length (grapheme + Bengali vowel-sign syllable aware)
  const gLen = countGraphemes(core);
  const effLen = isBengali ? Math.max(gLen, Math.round(core.length * 0.85)) : gLen;
  if (effLen >= 3) {
    score += Math.min(effLen - 2, 5) * 0.9;
  }
  if (isBengali && effLen >= 5) {
    score += 0.9;
  }

  // 2. Bengali conjuncts (যুক্তাক্ষর) & compound/hyphenated terms
  if (isBengali) {
    const viramaMatches = core.match(BENGALI_VIRAMA_RE);
    if (viramaMatches && viramaMatches.length > 0) {
      score += 2.4 + Math.min(viramaMatches.length - 1, 2) * 0.9;
    }
  }
  if (/[-–—]/.test(core) && gLen >= 5) {
    score += 2.2;
  }

  // 3. Numbers, percentages, currency values
  if (hasCurrencyOrPct) {
    score += 7.8;
  } else if (isNumeric) {
    score += 5.8;
  }

  // 4. Mixed English words inside Bengali text & acronyms
  if (isAcronym) {
    score += 6.5;
  } else if (isLatin && primarilyBengali && core.length >= 3) {
    score += 4.5;
  } else if (isLatin && isBengali) {
    // Directly mixed token
    score += 4.6;
  }

  // 5. Proper/capitalized mid-sentence English words (e.g., brand/place/key noun)
  if (
    isLatin &&
    !isAcronym &&
    positionInGroup > 0 &&
    /^[A-Z][a-z]{2,}/.test(core)
  ) {
    score += 2.0;
  }

  // 6. High-weight emphasis/contrast cues (!, ?, quotes)
  if (EMPHASIS_PUNCT_RE.test(chip.text)) {
    score += 4.2;
  }
  if (QUOTE_CHAR_RE.test(chip.text)) {
    score += 5.0;
  }
  const prev = groupChips[positionInGroup - 1];
  const next = groupChips[positionInGroup + 1];
  if (next && hasEmphasisCue(next.text)) {
    score += 1.9;
  }
  if (prev && QUOTE_CHAR_RE.test(prev.text)) {
    score += 1.4;
  }

  // 7. Gentle preference for content words anchored near the middle/end punchline
  const ratioPos = groupChips.length > 1 ? positionInGroup / (groupChips.length - 1) : 0.5;
  if (ratioPos >= 0.25 && ratioPos <= 0.92) {
    score += 0.5;
  }

  return score;
}

/**
 * Group extracted subtitle word chips into their originating subtitle cues so that
 * per-cue highlight caps apply accurately even when a cue spans multiple lines.
 */
function groupChipsByCue(text: string, chips: WordChip[]): WordChip[][] {
  if (chips.length === 0) return [];

  const lines = text.split('\n');
  const lineCueId: number[] = [];
  let cueId = 0;
  let sawTextInCue = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    const isSeparator =
      !trimmed ||
      TIMESTAMP_RANGE_RE.test(trimmed) ||
      /^WEBVTT\b/i.test(trimmed) ||
      /^NOTE\b/i.test(trimmed) ||
      /^STYLE\b/i.test(trimmed) ||
      /^REGION\b/i.test(trimmed) ||
      /^\d+$/.test(trimmed);

    if (isSeparator) {
      if (sawTextInCue) {
        cueId += 1;
        sawTextInCue = false;
      }
      lineCueId.push(-1);
    } else {
      lineCueId.push(cueId);
      sawTextInCue = true;
    }
  }

  // If the entire text has no range timestamps (plain untimed lines), treat each line as its own cue
  const hasRangeLines = lines.some((l) => TIMESTAMP_RANGE_RE.test(l));
  const groups = new Map<number, WordChip[]>();

  for (const chip of chips) {
    const key = hasRangeLines ? (lineCueId[chip.lineIndex] ?? chip.lineIndex) : chip.lineIndex;
    const list = groups.get(key);
    if (list) {
      list.push(chip);
    } else {
      groups.set(key, [chip]);
    }
  }

  return Array.from(groups.values());
}

function selectTopCandidates(
  groupChips: WordChip[],
  cap: number,
  primarilyBengali: boolean
): WordChip[] {
  if (cap <= 0 || groupChips.length === 0) return [];

  const scored: ScoredCandidate[] = [];
  for (let i = 0; i < groupChips.length; i += 1) {
    const chip = groupChips[i];
    const score = scoreChip(chip, groupChips, i, primarilyBengali);
    if (score >= 1.4) {
      scored.push({
        chip,
        normalized: normalizeForLookup(chip.text),
        score,
        positionInGroup: i,
      });
    }
  }

  if (scored.length === 0) return [];

  // Sort descending by score, preferring slightly later punchline words on ties
  scored.sort((a, b) => b.score - a.score || b.positionInGroup - a.positionInGroup);

  const selected: ScoredCandidate[] = [];
  const usedWords = new Set<string>();

  for (const cand of scored) {
    if (selected.length >= cap) break;
    // Avoid highlighting duplicate forms of the same word in a single cue/card
    if (usedWords.has(cand.normalized)) continue;
    // Avoid clustering two highlights directly adjacent if there are spaced alternatives
    const touchesSelected = selected.some(
      (s) => Math.abs(s.positionInGroup - cand.positionInGroup) <= 1
    );
    if (touchesSelected && scored.length > cap + 1) continue;

    selected.push(cand);
    usedWords.add(cand.normalized);
  }

  // Fill remaining slot if spacing rule was overly strict and a strong candidate exists
  if (selected.length < cap) {
    for (const cand of scored) {
      if (selected.length >= cap) break;
      if (usedWords.has(cand.normalized)) continue;
      if (selected.some((s) => s.chip.index === cand.chip.index)) continue;
      selected.push(cand);
      usedWords.add(cand.normalized);
    }
  }

  return selected.map((s) => s.chip);
}

/**
 * Run smart client-side highlight detection and return metadata alongside the updated string.
 */
export function runAutoHighlight(
  text: string,
  options: AutoHighlightOptions = {}
): AutoHighlightResult {
  const {
    isSubtitleMode = false,
    maxRatio = 0.3,
    maxPerCue = 3,
    maxPerCard = 10,
    force = false,
  } = options;

  if (!text || !text.trim()) {
    return { text, highlightedCount: 0, skippedBecauseManual: false };
  }

  if (!force && hasInlineHighlights(text)) {
    return { text, highlightedCount: 0, skippedBecauseManual: true };
  }

  const baseText = force ? clearAllInlineHighlights(text) : text;
  const chips = extractWordChips(baseText, isSubtitleMode);
  if (chips.length === 0) {
    return { text: baseText, highlightedCount: 0, skippedBecauseManual: false };
  }

  const chosenChips: WordChip[] = [];

  if (isSubtitleMode) {
    const cueGroups = groupChipsByCue(baseText, chips);
    for (const group of cueGroups) {
      if (group.length === 0) continue;
      // Evaluate script mix per cue so an English cue in a bilingual SRT doesn't boost every word
      const cueBengali = group.filter((c) => BENGALI_CHAR_RE.test(c.text)).length;
      const cuePrimarilyBengali = cueBengali >= Math.max(1, Math.ceil(group.length * 0.3));
      const ratioCap =
        group.length <= 3
          ? 1
          : Math.max(1, Math.min(maxPerCue, Math.round(group.length * maxRatio)));
      const cap = Math.min(maxPerCue, ratioCap);
      chosenChips.push(...selectTopCandidates(group, cap, cuePrimarilyBengali));
    }
  } else {
    // Detect whether card text is primarily Bengali so mixed English terms get prioritized
    const bengaliTokens = chips.filter((c) => BENGALI_CHAR_RE.test(c.text)).length;
    const primarilyBengali = bengaliTokens >= Math.max(1, Math.ceil(chips.length * 0.3));
    // Card mode: cap cleanly to 25–35% of words (minimum 1 when content word exists)
    const clampedRatio = Math.min(0.35, Math.max(0.2, maxRatio));
    const ratioCap = Math.max(1, Math.floor(chips.length * clampedRatio + 0.35));
    const cap = Math.min(maxPerCard, ratioCap);
    chosenChips.push(...selectTopCandidates(chips, cap, primarilyBengali));
  }

  if (chosenChips.length === 0) {
    return { text: baseText, highlightedCount: 0, skippedBecauseManual: false };
  }

  // Apply right-to-left so character offsets stay exact across edits
  chosenChips.sort((a, b) => b.start - a.start);
  let nextText = baseText;
  for (const chip of chosenChips) {
    nextText = applyHighlightToChip(nextText, chip, true);
  }

  return {
    text: nextText,
    highlightedCount: chosenChips.length,
    skippedBecauseManual: false,
  };
}

/**
 * Deterministic client-side scorer that wraps highlight-worthy words in `==word==` syntax.
 */
export function autoHighlightWords(
  text: string,
  options: AutoHighlightOptions = {}
): string {
  return runAutoHighlight(text, options).text;
}
