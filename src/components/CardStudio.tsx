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
import type { ExportControlState } from '../App';
import { useCanvasMediaGestures } from '../hooks/useCanvasMediaGestures';
import type { DualLogoAssets, DualLogoElements } from '../hooks/useLogoAsset';
import { useMediaAsset } from '../hooks/useMediaAsset';
import type {
  AlignChoice,
  BackgroundJobStatus,
  BackgroundPrefs,
  CardDraft,
  FontChoice,
  FontWeightChoice,
  LogoPrefs,
  LogoSlot,
  MediaTransformPrefs,
  SurfaceChoice,
} from '../types';
import { hasInlineHighlights, runAutoHighlight } from '../utils/autoHighlight';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { drawCardToCanvas, exportCardToPngBlob } from '../utils/cardRenderer';
import { getCanvasFontFamily, waitForFontsReady } from '../utils/fonts';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import { downloadBlob, shareOrDownloadBlob } from '../utils/share';
import { BackgroundStudioPanel } from './BackgroundStudioPanel';
import { ExportProgressModal, type ExportModalPhase } from './ExportProgressModal';
import { HighlightColorPicker } from './HighlightColorPicker';
import { HighlightWordBar } from './HighlightWordBar';
import { LogoSetupPanel } from './LogoSetupPanel';
import { MobileDrawerBar, type MobileTabId } from './MobileDrawerBar';

interface CardStudioProps {
  isActive: boolean;
  restoreModalSignal: number;
  draft: CardDraft;
  onChange: (next: CardDraft) => void;
  customAdorLoaded: boolean;
  onLoadCustomFont: (file: File) => Promise<boolean>;
  resetToken: number;
  logoPrefs: LogoPrefs;
  logoAssets: DualLogoAssets;
  logoElements: DualLogoElements;
  removingLogoSlot: LogoSlot | null;
  logoBgProgress: BgRemovalProgress | null;
  logoNotes: Record<LogoSlot, string | null>;
  onUpdateLogoPrefs: (patch: Partial<LogoPrefs>) => void;
  onSelectLogoFile: (slot: LogoSlot, file: File) => void;
  onRemoveLogo: (slot: LogoSlot) => void;
  onRemoveLogoBackground: (slot: LogoSlot) => void;
  onRestoreOriginalLogo: (slot: LogoSlot) => void;
  onRegisterExport: (fn: (() => void | Promise<void>) | null) => void;
  onExportStateChange: (state: ExportControlState) => void;
  onBackgroundJobChange?: (job: BackgroundJobStatus | null) => void;
}

const PREVIEW_SIZE = 1024;

const CARD_DRAWER_TITLES: Record<MobileTabId, string> = {
  script: 'Caption Text',
  voice: 'Font & Background',
  highlight: 'Highlights',
  motion: 'Layout & Spacing',
  media: 'Logo & Background',
};

export function CardStudio({
  isActive,
  restoreModalSignal,
  draft,
  onChange,
  customAdorLoaded,
  onLoadCustomFont,
  resetToken,
  logoPrefs,
  logoAssets,
  logoElements,
  removingLogoSlot,
  logoBgProgress,
  logoNotes,
  onUpdateLogoPrefs,
  onSelectLogoFile,
  onRemoveLogo,
  onRemoveLogoBackground,
  onRestoreOriginalLogo,
  onRegisterExport,
  onExportStateChange,
  onBackgroundJobChange,
}: CardStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textFileInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef(draft);
  const logoPrefsRef = useRef(logoPrefs);
  const isActiveRef = useRef(isActive);
  const exportModalOpenRef = useRef(false);
  const lastRestoreSignalRef = useRef(restoreModalSignal);

  const [isExporting, setIsExporting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [cardDoneReady, setCardDoneReady] = useState(false);
  const [exportPhase, setExportPhase] = useState<ExportModalPhase>('exporting');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusLabel, setExportStatusLabel] = useState('কার্ড তৈরি হচ্ছে...');
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExportedCard, setLastExportedCard] = useState<{
    blob: Blob;
    fileName: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [fontVersion, setFontVersion] = useState(0);
  const [isCanvasDropActive, setIsCanvasDropActive] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTabId | null>(null);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    exportModalOpenRef.current = exportModalOpen;
  }, [exportModalOpen]);

  useEffect(() => {
    if (resetToken === 0) return;
    setLastExportedCard(null);
    setExportModalOpen(false);
    setCardDoneReady(false);
    setExportPhase('exporting');
    setExportProgress(0);
    setExportError(null);
  }, [resetToken]);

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
    (patch: Partial<MediaTransformPrefs & BackgroundPrefs>) => {
      onChange({ ...draftRef.current, ...patch });
    },
    [onChange]
  );

  const handleApplyShuffle = useCallback(
    (next: { bgPresetId: string; highlightColor: string; surface: SurfaceChoice }) => {
      onChange({
        ...draftRef.current,
        bgPresetId: next.bgPresetId,
        highlightColor: next.highlightColor,
        surface: next.surface,
        contrastMode: 'auto',
      });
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
          logoElement: logoElements,
          logoPrefs: logoPrefsRef.current,
        }
      );
      if (isVideo && active && (isActive || isExporting)) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const activeFontFamily = getCanvasFontFamily(draft.font, customAdorLoaded);
    const activeBaseWeight = draft.fontWeight === 'bold' ? 700 : 400;
    const activePillWeight = draft.fontWeight === 'bold' ? 700 : 600;
    void Promise.all([
      waitForFontsReady(`${activeBaseWeight} ${Math.round(draft.fontSize * 0.5)}px ${activeFontFamily}`),
      waitForFontsReady(`${activePillWeight} ${Math.round(draft.fontSize * 0.5)}px ${activeFontFamily}`),
    ]).then(() => {
      if (active) draw();
    });

    return () => {
      active = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [draft, customAdorLoaded, fontVersion, media.mediaElement, logoElements, logoPrefs, isActive, isExporting]);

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

  const handleDownload = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    setCardDoneReady(false);
    setExportModalOpen(true);
    setExportPhase('exporting');
    setExportError(null);
    setLastExportedCard(null);
    setExportProgress(12);
    setExportStatusLabel('ফন্ট ও ক্যানভাস প্রস্তুত হচ্ছে...');

    const settle = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    try {
      await waitForFontsReady();
      await settle(160);
      setExportProgress(48);
      setExportStatusLabel('কার্ড তৈরি হচ্ছে...');
      await settle(140);

      const blob = await exportCardToPngBlob(draftRef.current, customAdorLoaded, {
        mediaElement: media.mediaElement,
        logoElement: logoElements,
        logoPrefs: logoPrefsRef.current,
      });

      setExportProgress(86);
      setExportStatusLabel('PNG ফাইল তৈরি হচ্ছে...');
      await settle(180);

      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const fileName = `mbt-card-${stamp}.png`;
      setLastExportedCard({ blob, fileName });
      setExportProgress(100);
      setExportPhase('done');
      setExportStatusLabel('ডাউনলোড সম্পন্ন হয়েছে ✓');
      if (!isActiveRef.current || !exportModalOpenRef.current) {
        setCardDoneReady(true);
      }
      downloadBlob(blob, fileName);
      showFeedback('Saved 2048×2048 PNG');
    } catch {
      setExportPhase('error');
      setExportStatusLabel('এক্সপোর্ট ব্যর্থ হয়েছে');
      setExportError('কার্ড PNG তৈরি করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
      showFeedback('Could not export image');
    } finally {
      setIsExporting(false);
    }
  }, [customAdorLoaded, isExporting, logoElements, media.mediaElement, showFeedback]);

  const handleDownloadCardAgain = useCallback(() => {
    if (!lastExportedCard) return;
    downloadBlob(lastExportedCard.blob, lastExportedCard.fileName);
    showFeedback('Downloaded 2048×2048 PNG');
  }, [lastExportedCard, showFeedback]);

  const handleShareExportedCard = useCallback(async () => {
    if (!lastExportedCard) return;
    const outcome = await shareOrDownloadBlob(
      lastExportedCard.blob,
      lastExportedCard.fileName,
      'image/png'
    );
    if (outcome === 'shared') {
      showFeedback('Shared image');
    } else if (outcome === 'downloaded') {
      showFeedback('Downloaded 2048×2048 PNG');
    }
  }, [lastExportedCard, showFeedback]);

  const handleShare = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const blob = await exportCardToPngBlob(draftRef.current, customAdorLoaded, {
        mediaElement: media.mediaElement,
        logoElement: logoElements,
        logoPrefs: logoPrefsRef.current,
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
  }, [customAdorLoaded, isExporting, logoElements, media.mediaElement, showFeedback]);

  useEffect(() => {
    if (!isActive) return;
    onRegisterExport(handleDownload);
    return () => onRegisterExport(null);
  }, [handleDownload, isActive, onRegisterExport]);

  useEffect(() => {
    if (!isActive) return;
    onExportStateChange({
      label: isExporting ? 'Exporting…' : 'Export PNG',
      busy: isExporting,
      disabled: isExporting,
    });
  }, [isActive, isExporting, onExportStateChange]);

  useEffect(() => {
    if (restoreModalSignal === lastRestoreSignalRef.current) return;
    lastRestoreSignalRef.current = restoreModalSignal;
    if (isExporting || lastExportedCard || exportError) {
      setExportModalOpen(true);
      setCardDoneReady(false);
    }
  }, [restoreModalSignal, isExporting, lastExportedCard, exportError]);

  useEffect(() => {
    if (!onBackgroundJobChange) return;
    if (isExporting) {
      onBackgroundJobChange({
        id: 'card-export',
        targetMode: 'card',
        active: true,
        done: false,
        isExportModalMinimized: !exportModalOpen,
        compactText: `Card ${Math.round(exportProgress)}%`,
      });
    } else if (cardDoneReady && !exportModalOpen) {
      onBackgroundJobChange({
        id: 'card-export',
        targetMode: 'card',
        active: false,
        done: true,
        isExportModalMinimized: true,
        compactText: 'Card Ready ✓',
      });
    } else {
      onBackgroundJobChange(null);
    }
  }, [onBackgroundJobChange, isExporting, exportProgress, exportModalOpen, cardDoneReady]);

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

  const cardFontFamily =
    draft.font === 'ador'
      ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
      : '"Hind Siliguri", "Anek Bangla", sans-serif';

  // Reusable Panel Sections (shared cleanly between Desktop docks and Mobile drawers)
  const scriptSection = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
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
            <span>Import</span>
          </button>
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
        rows={6}
        placeholder="Write or paste Bengali/English text. Auto-highlight detects key words automatically."
        style={{
          fontFamily: cardFontFamily,
          fontWeight: draft.fontWeight === 'bold' ? 700 : 400,
        }}
        className="w-full rounded-xl border border-[#FDE047] bg-white px-3.5 py-2.5 text-[15px] leading-relaxed text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/30 resize-y"
      />
      <p className="text-[11px] text-[#713F12]/80">
        Select words and click Highlight, or wrap with <span className="font-mono">==word==</span>.
      </p>
    </div>
  );

  const highlightSection = (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draft.autoHighlightOnUpload}
              onChange={(e) => updateField('autoHighlightOnUpload', e.target.checked)}
              className="w-3.5 h-3.5 accent-[#1F2937] rounded cursor-pointer"
            />
            <span>Auto-Highlight on Upload/Paste</span>
          </label>
          <button
            type="button"
            onClick={handleReAutoHighlight}
            disabled={!draft.text.trim()}
            className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-white text-[11px] font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <Wand2 className="w-3 h-3 text-[#854D0E]" />
            <span>Re-Auto</span>
          </button>
        </div>

        <HighlightWordBar
          text={draft.text}
          onChangeText={(nextText) => updateField('text', nextText)}
          highlightColor={draft.highlightColor}
          font={draft.font}
        />
      </div>

      <HighlightColorPicker
        value={draft.highlightColor}
        onChange={(hex) => updateField('highlightColor', hex)}
      />
    </div>
  );

  const fontAndSurfaceSection = (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[#1F2937]">Font</span>
          <button
            type="button"
            onClick={() => fontInputRef.current?.click()}
            className="text-xs font-medium text-[#854D0E] hover:text-[#713F12] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{customAdorLoaded ? 'Replace font' : 'Load .ttf/.woff2'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
          {(['ador', 'hind'] as FontChoice[]).map((fontOption) => {
            const active = draft.font === fontOption;
            return (
              <button
                key={fontOption}
                type="button"
                onClick={() => updateField('font', fontOption)}
                className={`h-9 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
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

        <div className="space-y-1.5 pt-1">
          <span className="text-xs font-semibold text-[#1F2937] block">Font Weight</span>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
            {([
              { value: 'regular', label: 'সাধারণ (Regular)' },
              { value: 'bold', label: 'বোল্ড (Bold)' },
            ] as Array<{ value: FontWeightChoice; label: string }>).map((weightOpt) => {
              const active = draft.fontWeight === weightOpt.value;
              return (
                <button
                  key={weightOpt.value}
                  type="button"
                  onClick={() => updateField('fontWeight', weightOpt.value)}
                  className={`h-8 rounded-lg text-xs transition-all duration-150 cursor-pointer whitespace-nowrap ${
                    weightOpt.value === 'bold' ? 'font-bold' : 'font-normal'
                  } ${
                    active
                      ? 'bg-[#1F2937] text-[#FEFCE8]'
                      : 'text-[#4B5563] hover:text-[#1F2937]'
                  }`}
                >
                  {weightOpt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <BackgroundStudioPanel
        mode="card"
        prefs={draft}
        asset={media.asset}
        highlightColor={draft.highlightColor}
        isRemovingBg={media.isRemovingBg}
        bgProgress={media.bgProgress}
        bgStatusNote={media.bgStatusNote}
        onUpdatePrefs={updateMediaPrefs}
        onApplyShuffle={handleApplyShuffle}
        onSelectFile={(file) => void media.selectFile(file)}
        onRemoveMedia={media.clearMedia}
        onRemoveBackground={media.removeBackground}
        onRestoreOriginal={() => void media.restoreOriginal()}
      />
    </div>
  );

  const layoutSection = (
    <div className="space-y-4">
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

      <div className="space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="card-font-size" className="font-medium text-[#1F2937]">
              Font Size
            </label>
            <span className="font-mono text-[#4B5563] tabular-nums">{draft.fontSize} px</span>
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
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="card-line-height" className="font-medium text-[#1F2937]">
              Line Spacing
            </label>
            <span className="font-mono text-[#4B5563] tabular-nums">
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
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="card-padding" className="font-medium text-[#1F2937]">
              Padding
            </label>
            <span className="font-mono text-[#4B5563] tabular-nums">{draft.padding} px</span>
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
  );

  const mediaSection = (
    <div className="space-y-5">
      <LogoSetupPanel
        prefs={logoPrefs}
        assets={logoAssets}
        removingSlot={removingLogoSlot}
        bgProgress={logoBgProgress}
        notes={logoNotes}
        onUpdatePrefs={onUpdateLogoPrefs}
        onSelectFile={onSelectLogoFile}
        onRemoveLogo={onRemoveLogo}
        onRemoveBackground={onRemoveLogoBackground}
        onRestoreOriginal={onRestoreOriginalLogo}
      />
    </div>
  );

  const renderMobileDrawerContent = () => {
    switch (mobileTab) {
      case 'script':
        return scriptSection;
      case 'voice':
        return fontAndSurfaceSection;
      case 'highlight':
        return highlightSection;
      case 'motion':
        return layoutSection;
      case 'media':
        return mediaSection;
      default:
        return null;
    }
  };

  return (
    <section className="h-full w-full max-w-full min-h-0 min-w-0 flex flex-col lg:grid lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(280px,340px)] xl:grid-cols-[minmax(280px,340px)_minmax(0,1fr)_minmax(300px,360px)] overflow-hidden">
      {/* Shared hidden file inputs */}
      <input
        ref={textFileInputRef}
        type="file"
        accept=".txt,.md"
        onChange={(e) => void handleTextFileUpload(e)}
        className="hidden"
      />
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        onChange={(e) => void handleFontFileChange(e)}
        className="hidden"
      />

      {/* Desktop Left Dock: Caption Text & Highlights */}
      <aside className="hidden lg:flex lg:flex-col min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-r border-[#FDE047] bg-[#FFFBEB]/85 p-5 space-y-5">
        {scriptSection}
        <hr className="border-[#FDE047]/80" />
        {highlightSection}
      </aside>

      {/* Center Live 1:1 Stage (Desktop Center Column & Mobile Pinned Preview) */}
      <div className="flex-1 min-h-0 min-w-0 w-full flex flex-col items-center justify-center px-3 sm:px-5 py-2 sm:py-3 lg:py-5 overflow-hidden bg-[#FEFCE8]">
        <div className="flex-1 min-h-0 min-w-0 w-full flex items-center justify-center p-1 sm:p-1.5 overflow-hidden [container-type:size]">
          <div
            onDragOver={handleCanvasDragOver}
            onDragLeave={() => setIsCanvasDropActive(false)}
            onDrop={handleCanvasDrop}
            className={`aspect-square max-w-full max-h-full w-[min(calc(100cqw-10px),calc(100cqh-10px))] h-[min(calc(100cqw-10px),calc(100cqh-10px))] rounded-2xl overflow-hidden transition-all shadow-[0_14px_38px_-18px_rgba(133,77,14,0.28)] ${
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
        </div>

        {/* Compact Stage Meta & Quick Actions */}
        <div className="shrink-0 w-full max-w-[440px] mt-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-[#4B5563]">
            <span className="tabular-nums shrink-0">2048 × 2048 · PNG</span>
            {feedback ? (
              <span className="text-[#854D0E] font-medium truncate">{feedback}</span>
            ) : (
              <span className="truncate">
                {media.mediaElement ? 'Drag or scroll to adjust media' : 'Live 1:1 canvas'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={isExporting}
              className="flex-1 h-9 px-4 rounded-xl bg-[#1F2937] text-[#FEFCE8] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#374151] disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#FDE047] shrink-0" />
              <span>{isExporting ? 'Exporting…' : 'Download PNG'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={isExporting}
              className="h-9 px-4 rounded-xl border border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#FEF08A] disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span>Share</span>
            </button>
          </div>
        </div>
      </div>

      {/* Desktop Right Inspector: Typography, Surface, Logo & Media */}
      <aside className="hidden lg:flex lg:flex-col min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-l border-[#FDE047] bg-[#FFFBEB]/85 p-5 space-y-5">
        {fontAndSurfaceSection}
        <hr className="border-[#FDE047]/80" />
        {layoutSection}
        <hr className="border-[#FDE047]/80" />
        {mediaSection}
      </aside>

      {/* Mobile Bottom Docked 5-Tab Bar + Collapsible Drawer */}
      <MobileDrawerBar
        activeTab={mobileTab}
        onSelectTab={setMobileTab}
        drawerTitle={mobileTab ? CARD_DRAWER_TITLES[mobileTab] : ''}
        voiceLabel="Style"
        motionLabel="Layout"
      >
        {renderMobileDrawerContent()}
      </MobileDrawerBar>

      {/* Non-dismissible Export Progress Modal with Auto-Hashtags */}
      <ExportProgressModal
        open={exportModalOpen && isActive}
        mode="card"
        phase={exportPhase}
        progress={exportProgress}
        statusLabel={exportStatusLabel}
        errorMessage={exportError}
        sourceText={draft.text}
        fileName={lastExportedCard?.fileName ?? null}
        onDownloadAgain={handleDownloadCardAgain}
        onShare={handleShareExportedCard}
        onMinimizeToBackground={() => setExportModalOpen(false)}
        onClose={() => {
          setExportModalOpen(false);
          setCardDoneReady(false);
        }}
      />
    </section>
  );
}
