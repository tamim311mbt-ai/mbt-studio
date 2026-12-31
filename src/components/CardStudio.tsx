import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Download,
  FileText,
  Highlighter,
  Share2,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useCanvasMediaGestures } from '../hooks/useCanvasMediaGestures';
import type { ActiveLogoAsset } from '../hooks/useLogoAsset';
import { useMediaAsset } from '../hooks/useMediaAsset';
import type {
  AlignChoice,
  CardDraft,
  FontChoice,
  LogoPrefs,
  MediaTransformPrefs,
  SurfaceChoice,
} from '../types';
import { hasInlineHighlights, runAutoHighlight } from '../utils/autoHighlight';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { drawCardToCanvas, exportCardToPngBlob } from '../utils/cardRenderer';
import { waitForFontsReady } from '../utils/fonts';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { HighlightColorPicker } from './HighlightColorPicker';
import { HighlightWordBar } from './HighlightWordBar';
import { LogoSetupPanel } from './LogoSetupPanel';
import { MediaLayerPanel } from './MediaLayerPanel';

interface CardStudioProps {
  draft: CardDraft;
  onChange: (next: CardDraft) => void;
  customAdorLoaded: boolean;
  onLoadCustomFont: (file: File) => Promise<boolean>;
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

const PREVIEW_SIZE = 1024;

const SURFACE_OPTIONS: Array<{ value: SurfaceChoice; label: string; swatch: string }> = [
  { value: 'soft', label: 'Yellow', swatch: '#FEF9C3' },
  { value: 'cream', label: 'Cream', swatch: '#FFFBEB' },
  { value: 'white', label: 'White', swatch: '#FFFFFF' },
  { value: 'dark', label: 'Ink', swatch: '#1F2937' },
];

export function CardStudio({
  draft,
  onChange,
  customAdorLoaded,
  onLoadCustomFont,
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
}: CardStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textFileInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef(draft);
  const logoPrefsRef = useRef(logoPrefs);

  const [isExporting, setIsExporting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [fontVersion, setFontVersion] = useState(0);
  const [isCanvasDropActive, setIsCanvasDropActive] = useState(false);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    logoPrefsRef.current = logoPrefs;
  }, [logoPrefs]);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((current) => (current === message ? null : current));
    }, 2600);
  }, []);

  const updateField = useCallback(
    <K extends keyof CardDraft>(key: K, value: CardDraft[K]) => {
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
    onMediaReady: () => setFontVersion((v) => v + 1),
  });

  const gestures = useCanvasMediaGestures({
    enabled: Boolean(media.mediaElement),
    prefs: draft,
    onUpdatePrefs: updateMediaPrefs,
  });

  // Render live canvas preview (loops continuously via rAF only when a video media layer is active)
  useEffect(() => {
    let active = true;
    let rafId: number | null = null;
    const isVideo = media.mediaElement instanceof HTMLVideoElement;

    const draw = () => {
      if (!active || !canvasRef.current) return;
      drawCardToCanvas(
        canvasRef.current,
        draftRef.current,
        PREVIEW_SIZE,
        customAdorLoaded,
        {
          mediaElement: media.mediaElement,
          logoElement,
          logoPrefs: logoPrefsRef.current,
        }
      );
      if (isVideo && active) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    void waitForFontsReady().then(() => {
      if (active) draw();
    });

    return () => {
      active = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [draft, customAdorLoaded, fontVersion, media.mediaElement, logoElement, logoPrefs]);

  const handleToggleHighlight = () => {
    const el = textareaRef.current;
    if (!el) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;

    if (start === end) {
      const insertion = '==text==';
      const nextText = draft.text.slice(0, start) + insertion + draft.text.slice(end);
      updateField('text', nextText);
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + 2, start + 6);
      });
      return;
    }

    const selected = draft.text.slice(start, end);
    const wrappedEq = selected.startsWith('==') && selected.endsWith('==') && selected.length > 4;
    const wrappedStar = selected.startsWith('*') && selected.endsWith('*') && selected.length > 2;

    let replacement: string;
    const nextStart = start;
    let nextEnd = end;

    if (wrappedEq) {
      replacement = selected.slice(2, -2);
      nextEnd = start + replacement.length;
    } else if (wrappedStar) {
      replacement = selected.slice(1, -1);
      nextEnd = start + replacement.length;
    } else {
      replacement = `==${selected}==`;
      nextEnd = start + replacement.length;
    }

    const nextText = draft.text.slice(0, start) + replacement + draft.text.slice(end);
    updateField('text', nextText);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextStart, nextEnd);
    });
  };

  const handleTextFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const rawText = await file.text();
      if (draftRef.current.autoHighlightOnUpload && !hasInlineHighlights(rawText)) {
        const result = runAutoHighlight(rawText, { isSubtitleMode: false });
        updateField('text', result.text);
        showFeedback(
          result.highlightedCount > 0
            ? `Imported ${file.name} · Auto-highlighted ${result.highlightedCount}`
            : `Imported ${file.name}`
        );
      } else {
        updateField('text', rawText);
        showFeedback(`Imported ${file.name}`);
      }
    } catch {
      showFeedback('Could not read text file');
    }
  };

  const handleTextareaPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData('text/plain');
    if (!draftRef.current.autoHighlightOnUpload || !pasted.trim()) return;
    if (hasInlineHighlights(pasted)) return;

    const el = event.currentTarget;
    const current = draftRef.current.text;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const nextText = current.slice(0, start) + pasted + current.slice(end);

    if (hasInlineHighlights(nextText)) return;

    const isReplacingAll = start === 0 && end === current.length;
    const wordCount = pasted.trim().split(/\s+/).length;
    if (!isReplacingAll && current.trim().length > 0 && wordCount < 2) return;

    event.preventDefault();
    const result = runAutoHighlight(nextText, { isSubtitleMode: false });
    updateField('text', result.text);
    if (result.highlightedCount > 0) {
      showFeedback(
        `Auto-highlighted ${result.highlightedCount} ${
          result.highlightedCount === 1 ? 'word' : 'words'
        }`
      );
    }
  };

  const handleReAutoHighlight = () => {
    const current = draftRef.current.text;
    if (!current.trim()) return;
    const result = runAutoHighlight(current, { isSubtitleMode: false, force: true });
    updateField('text', result.text);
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

  const handleDownload = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await exportCardToPngBlob(draft, customAdorLoaded, {
        mediaElement: media.mediaElement,
        logoElement,
        logoPrefs,
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob(blob, `mbt-card-${stamp}.png`);
      showFeedback('Saved 2048×2048 PNG');
    } catch {
      showFeedback('Could not export image');
    } finally {
      setIsExporting(false);
    }
  };

  const handleShare = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await exportCardToPngBlob(draft, customAdorLoaded, {
        mediaElement: media.mediaElement,
        logoElement,
        logoPrefs,
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const outcome = await shareOrDownloadBlob(blob, `mbt-card-${stamp}.png`, 'image/png');
      if (outcome === 'shared') {
        showFeedback('Shared image');
      } else if (outcome === 'downloaded') {
        showFeedback('Downloaded 2048×2048 PNG');
      }
    } catch {
      showFeedback('Could not share image');
    } finally {
      setIsExporting(false);
    }
  };

  const handleFontFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const loaded = await onLoadCustomFont(file);
    if (loaded) {
      setFontVersion((v) => v + 1);
      updateField('font', 'ador');
      showFeedback('Loaded Ador Noirrit font');
    } else {
      showFeedback('Invalid font file');
    }
  };

  const alignOptions: Array<{ value: AlignChoice; label: string; icon: typeof AlignLeft }> = [
    { value: 'left', label: 'Left', icon: AlignLeft },
    { value: 'center', label: 'Center', icon: AlignCenter },
    { value: 'right', label: 'Right', icon: AlignRight },
  ];

  return (
    <section className="w-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Live 1:1 Preview Column */}
        <div className="lg:col-span-6 flex flex-col items-center lg:sticky lg:top-24">
          <div
            onDragOver={handleCanvasDragOver}
            onDragLeave={() => setIsCanvasDropActive(false)}
            onDrop={handleCanvasDrop}
            className={`w-full max-w-[520px] aspect-square rounded-2xl overflow-hidden transition-all shadow-[0_14px_38px_-18px_rgba(133,77,14,0.28)] ${
              isCanvasDropActive
                ? 'border-2 border-[#854D0E] ring-4 ring-[#FDE047]/60'
                : 'border border-[#EAB308]/80'
            }`}
          >
            <canvas
              ref={canvasRef}
              width={PREVIEW_SIZE}
              height={PREVIEW_SIZE}
              aria-label="1:1 caption card preview"
              className={`w-full h-full block touch-none ${
                media.mediaElement ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
              {...gestures}
            />
          </div>

          <div className="w-full max-w-[520px] mt-3.5 flex items-center justify-between gap-4 text-xs text-[#4B5563]">
            <span className="tabular-nums">2048 × 2048 px · PNG</span>
            {feedback ? (
              <span className="text-[#854D0E] font-medium">{feedback}</span>
            ) : (
              <span>{media.mediaElement ? 'Drag or scroll to adjust media' : 'Live preview'}</span>
            )}
          </div>

          <div className="w-full max-w-[520px] mt-3.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={isExporting}
              className="flex-1 h-11 px-5 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors duration-150 hover:bg-[#374151] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAB308] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FEFCE8] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{isExporting ? 'Exporting…' : 'Download PNG'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={isExporting}
              className="h-11 px-5 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors duration-150 hover:bg-[#FEF08A] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FEFCE8] cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 shrink-0" />
              <span>Share</span>
            </button>
          </div>
        </div>

        {/* Controls Column */}
        <div className="lg:col-span-6 w-full space-y-6 rounded-2xl border border-[#FDE047] bg-[#FEF9C3]/55 p-5 sm:p-6">
          {/* Caption Text Input */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label htmlFor="card-body-text" className="text-sm font-semibold text-[#1F2937]">
                Caption Text
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => textFileInputRef.current?.click()}
                  className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 text-[#854D0E]" />
                  <span>Import .txt</span>
                </button>
                <input
                  ref={textFileInputRef}
                  type="file"
                  accept=".txt,.md"
                  onChange={(e) => void handleTextFileUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={handleToggleHighlight}
                  className="h-8 px-2.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: draft.highlightColor }}
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span>Highlight</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateField('text', '')}
                  aria-label="Clear text"
                  className="h-8 w-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <textarea
              id="card-body-text"
              ref={textareaRef}
              value={draft.text}
              onChange={(e) => updateField('text', e.target.value)}
              onPaste={handleTextareaPaste}
              rows={5}
              placeholder="Write or paste Bengali/English text. Auto-highlight detects key words automatically."
              style={{
                fontFamily:
                  draft.font === 'ador'
                    ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
                    : '"Hind Siliguri", "Anek Bangla", sans-serif',
              }}
              className="w-full rounded-xl border border-[#FDE047] bg-white px-4 py-3 text-[16px] leading-relaxed text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/30 resize-y"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] cursor-pointer select-none">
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
                disabled={!draft.text.trim()}
                className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <Wand2 className="w-3 h-3 text-[#854D0E]" />
                <span>Re-Auto Highlight</span>
              </button>
            </div>
            <div className="mt-2.5">
              <HighlightWordBar
                text={draft.text}
                onChangeText={(nextText) => updateField('text', nextText)}
                highlightColor={draft.highlightColor}
                font={draft.font}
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

          {/* Font Family */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#1F2937]">Font</span>
              <button
                type="button"
                onClick={() => fontInputRef.current?.click()}
                className="text-xs font-medium text-[#854D0E] hover:text-[#713F12] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{customAdorLoaded ? 'Replace font file' : 'Load .ttf/.woff2'}</span>
              </button>
              <input
                ref={fontInputRef}
                type="file"
                accept=".ttf,.otf,.woff,.woff2"
                onChange={(e) => void handleFontFileChange(e)}
                className="hidden"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
              {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
                const active = draft.font === fontOption;
                return (
                  <button
                    key={fontOption}
                    type="button"
                    onClick={() => updateField('font', fontOption)}
                    className={`h-9 rounded-lg text-sm font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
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

          {/* Card Surface & Alignment */}
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="text-sm font-semibold text-[#1F2937] block">Card Surface</span>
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

            <div className="space-y-2">
              <span className="text-sm font-semibold text-[#1F2937] block">Alignment</span>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
                {alignOptions.map(({ value, label, icon: Icon }) => {
                  const active = draft.align === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => updateField('align', value)}
                      className={`h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#1F2937] text-[#FEFCE8]'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <hr className="border-[#FDE047]/80" />

          {/* Numeric Typography Sliders */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-font-size" className="font-medium text-[#1F2937]">
                  Font Size
                </label>
                <span className="font-mono text-xs text-[#4B5563] tabular-nums">
                  {draft.fontSize} px
                </span>
              </div>
              <input
                id="card-font-size"
                type="range"
                min={44}
                max={144}
                step={2}
                value={draft.fontSize}
                onChange={(e) => updateField('fontSize', Number(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-line-height" className="font-medium text-[#1F2937]">
                  Line Spacing
                </label>
                <span className="font-mono text-xs text-[#4B5563] tabular-nums">
                  {draft.lineHeight.toFixed(2)}×
                </span>
              </div>
              <input
                id="card-line-height"
                type="range"
                min={1.48}
                max={2.0}
                step={0.04}
                value={Math.max(1.48, draft.lineHeight)}
                onChange={(e) => updateField('lineHeight', Number(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-padding" className="font-medium text-[#1F2937]">
                  Padding
                </label>
                <span className="font-mono text-xs text-[#4B5563] tabular-nums">
                  {draft.padding} px
                </span>
              </div>
              <input
                id="card-padding"
                type="range"
                min={96}
                max={340}
                step={8}
                value={draft.padding}
                onChange={(e) => updateField('padding', Number(e.target.value))}
                className="studio-slider"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
