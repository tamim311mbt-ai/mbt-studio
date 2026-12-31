import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Hash,
  Loader2,
  Minimize2,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { generateHashtags } from '../utils/hashtagGenerator';

export type ExportModalPhase = 'exporting' | 'done' | 'error';

interface ExportProgressModalProps {
  open: boolean;
  mode: 'card' | 'reel';
  phase: ExportModalPhase;
  progress: number;
  statusLabel: string;
  errorMessage?: string | null;
  sourceText: string;
  fileName?: string | null;
  onDownloadAgain: () => void;
  onShare: () => void | Promise<void>;
  onClose: () => void;
  /** Optional minimize action so users can inspect or work on the other tab without canceling export. */
  onMinimizeToBackground?: () => void;
  /** Optional explicit cancel action (used for long Reel recordings only — never bound to backdrop/Escape). */
  onCancelExport?: () => void;
}

async function copyTextSafely(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', 'true');
    helper.style.position = 'fixed';
    helper.style.left = '-9999px';
    document.body.appendChild(helper);
    helper.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(helper);
    return ok;
  } catch {
    return false;
  }
}

export function ExportProgressModal({
  open,
  mode,
  phase,
  progress,
  statusLabel,
  errorMessage,
  sourceText,
  fileName,
  onDownloadAgain,
  onShare,
  onClose,
  onMinimizeToBackground,
  onCancelExport,
}: ExportProgressModalProps) {
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [hashtagNote, setHashtagNote] = useState<string | null>(null);

  const clampedProgress = Math.max(0, Math.min(100, Math.round(progress)));
  const isLocked = phase === 'exporting';

  // Reset copied badge & refresh stale hashtags whenever modal opens fresh
  useEffect(() => {
    if (!open) return;
    setCopied(false);
    setHashtagNote(null);
    setHashtags([]);
  }, [open, sourceText]);

  // Allow Escape key to close ONLY after export completes or errors
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isLocked) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isLocked, onClose]);

  const handleGenerateHashtags = useCallback(() => {
    const generated = generateHashtags(sourceText, mode, 12);
    setHashtags(generated);
    setCopied(false);
    if (generated.length === 0) {
      setHashtagNote('কোনো টেক্সট পাওয়া যায়নি।');
    } else if (!sourceText.trim()) {
      setHashtagNote('সাধারণ ট্যাগ যোগ করা হয়েছে।');
    } else {
      setHashtagNote(null);
    }
  }, [mode, sourceText]);

  const handleCopyHashtags = useCallback(async () => {
    if (hashtags.length === 0) return;
    const ok = await copyTextSafely(hashtags.join(' '));
    if (ok) {
      setCopied(true);
      setHashtagNote(null);
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      setHashtagNote('কপি করা যায়নি, অনুগ্রহ করে ম্যানুয়ালি সিলেক্ট করুন।');
    }
  }, [hashtags]);

  if (!open) return null;

  const modalTitle =
    mode === 'card'
      ? phase === 'done'
        ? 'কার্ড এক্সপোর্ট সম্পন্ন'
        : phase === 'error'
          ? 'কার্ড এক্সপোর্ট ব্যর্থ'
          : 'কার্ড এক্সপোর্ট হচ্ছে'
      : phase === 'done'
        ? 'রিল এক্সপোর্ট সম্পন্ন'
        : phase === 'error'
          ? 'রিল এক্সপোর্ট ব্যর্থ'
          : 'রিল এক্সপোর্ট হচ্ছে';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1F2937]/60 backdrop-blur-[2px]"
      onClick={() => {
        if (!isLocked) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      aria-busy={isLocked}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ fontFamily: '"Hind Siliguri", "Plus Jakarta Sans", sans-serif' }}
        className="w-full max-w-[460px] max-h-[90dvh] overflow-y-auto rounded-2xl border-2 border-[#EAB308] bg-[#FEFCE8] shadow-2xl text-[#1F2937]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-[#FDE047] bg-[#FFFBEB] rounded-t-2xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FEF9C3] border border-[#EAB308] flex items-center justify-center shrink-0">
              {phase === 'exporting' && (
                <Loader2 className="w-4.5 h-4.5 text-[#854D0E] animate-spin" />
              )}
              {phase === 'done' && <CheckCircle2 className="w-5 h-5 text-emerald-700" />}
              {phase === 'error' && <AlertTriangle className="w-5 h-5 text-red-600" />}
            </div>
            <div className="min-w-0">
              <h2 id="export-modal-title" className="text-base font-bold text-[#1F2937] truncate">
                {modalTitle}
              </h2>
              <p className="text-[11px] text-[#713F12]/80">
                {mode === 'card' ? '2048 × 2048 PNG' : '1080 × 1920 9:16 Video'}
              </p>
            </div>
          </div>

          {!isLocked ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="w-8 h-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:bg-[#FEF9C3] hover:text-[#1F2937] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            onMinimizeToBackground && (
              <button
                type="button"
                onClick={onMinimizeToBackground}
                title="Minimize to background (continue working across tabs)"
                className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[11px] font-semibold text-[#713F12] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Background</span>
              </button>
            )
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Progress Bar & Status Label */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-[#1F2937] truncate">{statusLabel}</span>
              <span className="font-mono text-sm font-bold text-[#854D0E] tabular-nums shrink-0">
                {clampedProgress}%
              </span>
            </div>
            <div className="w-full h-3 rounded-full bg-[#FEF9C3] border border-[#FDE047] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-200 ease-out ${
                  phase === 'done'
                    ? 'bg-emerald-600'
                    : phase === 'error'
                      ? 'bg-red-500'
                      : 'bg-[#854D0E]'
                }`}
                style={{ width: `${clampedProgress}%` }}
              />
            </div>
          </div>

          {/* Phase Notice Banner */}
          {phase === 'exporting' && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-[#EAB308] bg-[#FEF9C3] px-3.5 py-3 text-[#713F12]"
            >
              <AlertTriangle className="w-4.5 h-4.5 text-[#B45309] shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs leading-relaxed">
                <p className="font-bold text-[#1F2937]">
                  দয়া করে লোড শেষ হওয়ার আগ পর্যন্ত ব্রাউজার বা এই ট্যাব থেকে বের হবেন না।
                </p>
                <p className="text-[#713F12]/90">
                  ট্যাব বন্ধ করলে এক্সপোর্ট বাতিল হয়ে যেতে পারে।
                </p>
              </div>
            </div>
          )}

          {phase === 'done' && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-3 text-emerald-900"
            >
              <CheckCircle2 className="w-4.5 h-4.5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs min-w-0">
                <p className="font-bold text-emerald-900">ডাউনলোড সম্পন্ন হয়েছে ✓</p>
                {fileName && (
                  <p className="font-mono text-[11px] text-emerald-800/90 truncate">{fileName}</p>
                )}
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-3.5 py-3 text-red-800 text-xs"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMessage || 'এক্সপোর্ট করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'}</span>
            </div>
          )}

          {/* Smart Hashtag Generator (Always usable while waiting & after completion) */}
          <div className="rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#1F2937]">
                <Hash className="w-3.5 h-3.5 text-[#854D0E]" />
                <span>অটো হ্যাশট্যাগ</span>
              </div>
              <button
                type="button"
                onClick={handleGenerateHashtags}
                className="h-8 px-3 rounded-lg bg-[#1F2937] hover:bg-[#374151] text-[#FEFCE8] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#FDE047]" />
                <span>হ্যাশট্যাগ জেনারেট করুন</span>
              </button>
            </div>

            {hashtags.length > 0 ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5 select-all rounded-lg border border-[#FDE047]/80 bg-white p-2.5 max-h-36 overflow-y-auto">
                  {hashtags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-md bg-[#FEF9C3] border border-[#FDE047] text-[12px] font-medium text-[#1F2937]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#713F12]/80">
                    মোট {hashtags.length}টি হ্যাশট্যাগ
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyHashtags()}
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                      copied
                        ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                        : 'border-[#EAB308] bg-[#FEF9C3] hover:bg-[#FEF08A] text-[#1F2937]'
                    }`}
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>কপি হয়েছে ✓</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#854D0E]" />
                        <span>Copy Hashtags</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[#713F12]/85 leading-relaxed">
                {hashtagNote ||
                  'অপেক্ষার সময়েই আপনার স্ক্রিপ্ট থেকে প্রাসঙ্গিক বাংলা ও ইংরেজি হ্যাশট্যাগ তৈরি করে কপি করে নিন।'}
              </p>
            )}

            {hashtags.length > 0 && hashtagNote && (
              <p className="text-[11px] text-[#713F12]/85">{hashtagNote}</p>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#FDE047] bg-[#FFFBEB] rounded-b-2xl">
          {phase === 'exporting' ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#713F12]/85">
                এক্সপোর্ট চলাকালীন মডালটি লক করা আছে।
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {onMinimizeToBackground && (
                  <button
                    type="button"
                    onClick={onMinimizeToBackground}
                    className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-xs font-semibold text-[#713F12] cursor-pointer whitespace-nowrap"
                  >
                    Hide Modal
                  </button>
                )}
                {onCancelExport && (
                  <button
                    type="button"
                    onClick={onCancelExport}
                    className="h-8 px-3 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ) : phase === 'done' ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onDownloadAgain}
                className="flex-1 min-w-[130px] h-9 px-3.5 rounded-xl bg-[#1F2937] hover:bg-[#374151] text-[#FEFCE8] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#FDE047]" />
                <span>Download Again</span>
              </button>
              <button
                type="button"
                onClick={() => void onShare()}
                className="h-9 px-3.5 rounded-xl border border-[#EAB308] bg-[#FEF9C3] hover:bg-[#FEF08A] text-[#1F2937] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-xl border border-[#FDE047] bg-white hover:bg-[#FEF9C3] text-[#1F2937] text-xs font-semibold inline-flex items-center justify-center cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-xl bg-[#1F2937] hover:bg-[#374151] text-[#FEFCE8] text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
