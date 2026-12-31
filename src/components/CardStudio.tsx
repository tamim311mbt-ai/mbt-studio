import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Download,
  Highlighter,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AlignChoice, CardDraft, FontChoice, HighlightStyle, ThemeChoice } from '../types';
import { drawCardToCanvas, exportCardToPngBlob } from '../utils/cardRenderer';
import { waitForFontsReady } from '../utils/fonts';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';

interface CardStudioProps {
  draft: CardDraft;
  onChange: (next: CardDraft) => void;
  customAdorLoaded: boolean;
  onLoadCustomFont: (file: File) => Promise<boolean>;
}

const PREVIEW_SIZE = 1024;

export function CardStudio({
  draft,
  onChange,
  customAdorLoaded,
  onLoadCustomFont,
}: CardStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [fontVersion, setFontVersion] = useState(0);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => {
      setFeedback((current) => (current === message ? null : current));
    }, 2600);
  }, []);

  // Re-render live canvas preview whenever draft or loaded fonts change
  useEffect(() => {
    let active = true;
    const render = async () => {
      await waitForFontsReady();
      if (!active || !canvasRef.current) return;
      drawCardToCanvas(canvasRef.current, draft, PREVIEW_SIZE, customAdorLoaded);
    };
    void render();
    return () => {
      active = false;
    };
  }, [draft, customAdorLoaded, fontVersion]);

  const updateField = <K extends keyof CardDraft>(key: K, value: CardDraft[K]) => {
    onChange({ ...draft, [key]: value });
  };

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
    let nextStart = start;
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

  const handleDownload = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await exportCardToPngBlob(draft, customAdorLoaded);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob(blob, `katha-card-${stamp}.png`);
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
      const blob = await exportCardToPngBlob(draft, customAdorLoaded);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const outcome = await shareOrDownloadBlob(blob, `katha-card-${stamp}.png`, 'image/png');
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
    <section className="w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Live 1:1 Preview Column */}
        <div className="lg:col-span-7 flex flex-col items-center lg:sticky lg:top-24">
          <div className="w-full max-w-[540px] aspect-square rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_12px_36px_-18px_rgba(15,23,42,0.18)]">
            <canvas
              ref={canvasRef}
              width={PREVIEW_SIZE}
              height={PREVIEW_SIZE}
              aria-label="1:1 caption card preview"
              className="w-full h-full block"
            />
          </div>

          <div className="w-full max-w-[540px] mt-4 flex items-center justify-between gap-4 text-xs text-slate-500">
            <span className="tabular-nums">2048 × 2048 px · PNG</span>
            {feedback ? (
              <span className="text-[#157A7A] font-medium">{feedback}</span>
            ) : (
              <span>Live preview</span>
            )}
          </div>

          <div className="w-full max-w-[540px] mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={isExporting}
              className="flex-1 h-11 px-5 rounded-xl bg-[#157A7A] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors duration-150 hover:bg-[#106363] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{isExporting ? 'Exporting…' : 'Download PNG'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={isExporting}
              className="h-11 px-5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors duration-150 hover:border-[#157A7A]/40 hover:bg-[#EBF5F5]/60 hover:text-[#0E5858] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 shrink-0" />
              <span>Share</span>
            </button>
          </div>
        </div>

        {/* Controls Column */}
        <div className="lg:col-span-5 w-full space-y-6">
          {/* Caption Text Input */}
          <div>
            <div className="flex items-center justify-between gap-3 mb-2">
              <label htmlFor="card-body-text" className="text-sm font-semibold text-slate-900">
                Caption Text
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleHighlight}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors hover:border-[#157A7A]/50 hover:bg-[#EBF5F5]/70 hover:text-[#0E5858] cursor-pointer whitespace-nowrap"
                >
                  <Highlighter className="w-3.5 h-3.5 text-[#157A7A]" />
                  <span>Highlight</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateField('text', '')}
                  aria-label="Clear text"
                  className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-500 inline-flex items-center justify-center transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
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
              rows={6}
              placeholder="Write in Bengali or English. Wrap words in ==text== or *text* to highlight."
              style={{
                fontFamily:
                  draft.font === 'ador'
                    ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
                    : '"Hind Siliguri", "Anek Bangla", sans-serif',
              }}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-[16px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#157A7A] focus:ring-2 focus:ring-[#157A7A]/15 resize-y"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Wrap phrases with <span className="font-mono text-slate-700">==word==</span> or{' '}
              <span className="font-mono text-slate-700">*word*</span> to highlight.
            </p>
          </div>

          <hr className="border-slate-100" />

          {/* Font Family */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900">Font</span>
              <button
                type="button"
                onClick={() => fontInputRef.current?.click()}
                className="text-xs font-medium text-[#157A7A] hover:text-[#106363] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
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

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100">
              {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
                const active = draft.font === fontOption;
                return (
                  <button
                    key={fontOption}
                    type="button"
                    onClick={() => updateField('font', fontOption)}
                    className={`h-9 rounded-lg text-sm font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {fontOption === 'ador' ? 'Ador Noirrit' : 'Hind Siliguri'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme & Highlight Style */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-sm font-semibold text-slate-900 block">Surface</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['light', 'teal'] as ThemeChoice[]).map((themeOption) => {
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
              <span className="text-sm font-semibold text-slate-900 block">Highlight</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                {(['band', 'color'] as HighlightStyle[]).map((styleOption) => {
                  const active = draft.highlightStyle === styleOption;
                  return (
                    <button
                      key={styleOption}
                      type="button"
                      onClick={() => updateField('highlightStyle', styleOption)}
                      className={`h-9 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {styleOption === 'band' ? 'Band' : 'Accent'}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Alignment */}
          <div className="space-y-2">
            <span className="text-sm font-semibold text-slate-900 block">Alignment</span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100">
              {alignOptions.map(({ value, label, icon: Icon }) => {
                const active = draft.align === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => updateField('align', value)}
                    className={`h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all duration-150 cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Numeric Typography Sliders */}
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-font-size" className="font-medium text-slate-700">
                  Font Size
                </label>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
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

            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-line-height" className="font-medium text-slate-700">
                  Line Spacing
                </label>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
                  {draft.lineHeight.toFixed(2)}×
                </span>
              </div>
              <input
                id="card-line-height"
                type="range"
                min={1.2}
                max={1.95}
                step={0.05}
                value={draft.lineHeight}
                onChange={(e) => updateField('lineHeight', Number(e.target.value))}
                className="studio-slider"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="card-padding" className="font-medium text-slate-700">
                  Padding
                </label>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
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
