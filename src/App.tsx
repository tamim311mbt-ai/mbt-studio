import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, RotateCcw, Settings, X } from 'lucide-react';
import { ApiKeySettingsModal } from './components/ApiKeySettingsModal';
import { CardStudio } from './components/CardStudio';
import { ReelStudio } from './components/ReelStudio';
import { useLogoAsset } from './hooks/useLogoAsset';
import {
  DEFAULT_CARD_DRAFT,
  DEFAULT_LOGO_PREFS,
  DEFAULT_VIDEO_DRAFT,
  type BackgroundJobStatus,
  type CardDraft,
  type LogoPrefs,
  type LogoSlot,
  type StudioMode,
  type VideoDraft,
} from './types';
import { loadLocalAdorFont } from './utils/fonts';
import {
  CARD_DRAFT_KEY,
  clearAllDrafts,
  INACTIVITY_LIMIT_MS,
  isSessionExpired,
  loadCardDraft,
  loadGeminiApiKey,
  loadLogoPrefs,
  loadVideoDraft,
  readLastActiveTimestamp,
  saveCardDraft,
  saveGeminiApiKey,
  saveLogoPrefs,
  saveVideoDraft,
  touchLastActiveTimestamp,
  VIDEO_DRAFT_KEY,
} from './utils/storage';

const SAVE_DEBOUNCE_MS = 350;
const ACTIVITY_THROTTLE_MS = 5000;
const EXPIRY_CHECK_INTERVAL_MS = 10_000;

export interface ExportControlState {
  label: string;
  busy: boolean;
  disabled: boolean;
}

function readInitialState(): {
  card: CardDraft;
  video: VideoDraft;
  logo: LogoPrefs;
  didAutoReset: boolean;
} {
  if (isSessionExpired()) {
    clearAllDrafts();
    touchLastActiveTimestamp(Date.now());
    return {
      card: { ...DEFAULT_CARD_DRAFT },
      video: { ...DEFAULT_VIDEO_DRAFT },
      logo: { ...DEFAULT_LOGO_PREFS },
      didAutoReset: true,
    };
  }
  touchLastActiveTimestamp(Date.now());
  return {
    card: loadCardDraft(),
    video: loadVideoDraft(),
    logo: loadLogoPrefs(),
    didAutoReset: false,
  };
}

export default function App() {
  const initialRef = useRef<{
    card: CardDraft;
    video: VideoDraft;
    logo: LogoPrefs;
    didAutoReset: boolean;
  } | null>(null);

  if (initialRef.current === null) {
    initialRef.current = readInitialState();
  }

  const [mode, setMode] = useState<StudioMode>('card');
  const [cardDraft, setCardDraft] = useState<CardDraft>(initialRef.current.card);
  const [videoDraft, setVideoDraft] = useState<VideoDraft>(initialRef.current.video);
  const [logoPrefs, setLogoPrefs] = useState<LogoPrefs>(initialRef.current.logo);
  const [customAdorLoaded, setCustomAdorLoaded] = useState(false);
  const [savedApiKey, setSavedApiKey] = useState<string>(() => loadGeminiApiKey());
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [resetToken, setResetToken] = useState(0);
  const [draftStatus, setDraftStatus] = useState<'saved' | 'saving'>('saved');
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(
    initialRef.current.didAutoReset
      ? 'Workspace cleared after 15 minutes of inactivity.'
      : null
  );
  const [exportState, setExportState] = useState<ExportControlState>({
    label: 'Export',
    busy: false,
    disabled: false,
  });
  const [bgJobs, setBgJobs] = useState<{
    voice: BackgroundJobStatus | null;
    reelExport: BackgroundJobStatus | null;
    cardExport: BackgroundJobStatus | null;
  }>({
    voice: null,
    reelExport: null,
    cardExport: null,
  });
  const [cardRestoreSignal, setCardRestoreSignal] = useState(0);
  const [reelRestoreSignal, setReelRestoreSignal] = useState(0);

  const exportHandlerRef = useRef<(() => void | Promise<void>) | null>(null);
  const cardSaveTimerRef = useRef<number | null>(null);
  const videoSaveTimerRef = useRef<number | null>(null);
  const logoSaveTimerRef = useRef<number | null>(null);
  const lastTouchRef = useRef<number>(Date.now());
  const hasAnyActiveJobRef = useRef(false);

  const hasAnyActiveJob = Boolean(
    bgJobs.voice?.active || bgJobs.reelExport?.active || bgJobs.cardExport?.active
  );

  useEffect(() => {
    hasAnyActiveJobRef.current = hasAnyActiveJob;
  }, [hasAnyActiveJob]);

  // Keep browser unload warning active whenever ANY background voice or export job is running
  useEffect(() => {
    if (!hasAnyActiveJob) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasAnyActiveJob]);

  const handleRegisterExport = useCallback((fn: (() => void | Promise<void>) | null) => {
    exportHandlerRef.current = fn;
  }, []);

  const handleExportStateChange = useCallback((next: ExportControlState) => {
    setExportState((prev) =>
      prev.label === next.label && prev.busy === next.busy && prev.disabled === next.disabled
        ? prev
        : next
    );
  }, []);

  const handleCardBgJobChange = useCallback((job: BackgroundJobStatus | null) => {
    setBgJobs((prev) => (prev.cardExport === job ? prev : { ...prev, cardExport: job }));
  }, []);

  const handleReelBgJobChange = useCallback(
    (kind: 'voice' | 'export', job: BackgroundJobStatus | null) => {
      setBgJobs((prev) =>
        kind === 'voice'
          ? prev.voice === job
            ? prev
            : { ...prev, voice: job }
          : prev.reelExport === job
            ? prev
            : { ...prev, reelExport: job }
      );
    },
    []
  );

  const handleJumpToJob = useCallback((job: BackgroundJobStatus) => {
    setMode(job.targetMode);
    if (job.id === 'card-export') {
      setCardRestoreSignal((n) => n + 1);
    } else if (job.id === 'reel-export') {
      setReelRestoreSignal((n) => n + 1);
    }
  }, []);

  const cancelPendingSaves = useCallback(() => {
    if (cardSaveTimerRef.current !== null) {
      window.clearTimeout(cardSaveTimerRef.current);
      cardSaveTimerRef.current = null;
    }
    if (videoSaveTimerRef.current !== null) {
      window.clearTimeout(videoSaveTimerRef.current);
      videoSaveTimerRef.current = null;
    }
    if (logoSaveTimerRef.current !== null) {
      window.clearTimeout(logoSaveTimerRef.current);
      logoSaveTimerRef.current = null;
    }
  }, []);

  const handleUpdateLogoPrefs = useCallback((patch: Partial<LogoPrefs>) => {
    setDraftStatus('saving');
    setLogoPrefs((prev) => {
      const next = { ...prev, ...patch };
      if (logoSaveTimerRef.current !== null) {
        window.clearTimeout(logoSaveTimerRef.current);
      }
      logoSaveTimerRef.current = window.setTimeout(() => {
        saveLogoPrefs(next);
        logoSaveTimerRef.current = null;
        setDraftStatus('saved');
      }, SAVE_DEBOUNCE_MS);
      return next;
    });
  }, []);

  const handleLogoSlotFileNameChange = useCallback(
    (slot: LogoSlot, fileName: string | null) => {
      handleUpdateLogoPrefs(
        slot === 'lightBg'
          ? { lightBgFileName: fileName, fileName }
          : { darkBgFileName: fileName }
      );
    },
    [handleUpdateLogoPrefs]
  );

  const logo = useLogoAsset({
    onSlotFileNameChange: handleLogoSlotFileNameChange,
  });

  /**
   * 15-minute auto-cleanup without lock screen: wipes cardDraft & videoDraft
   * temporary drafts only. Persistent Dual Logos and Gemini API Key remain saved.
   */
  const performAutoCleanup = useCallback(() => {
    cancelPendingSaves();
    clearAllDrafts();
    const now = Date.now();
    lastTouchRef.current = now;
    touchLastActiveTimestamp(now);
    setCardDraft({ ...DEFAULT_CARD_DRAFT });
    setVideoDraft({ ...DEFAULT_VIDEO_DRAFT });
    setDraftStatus('saved');
    setResetToken((prev) => prev + 1);
    setCleanupNotice('Drafts cleared after 15 minutes of inactivity. Saved logos & API key kept.');
  }, [cancelPendingSaves]);

  const checkExpiryAndCleanup = useCallback(() => {
    if (hasAnyActiveJobRef.current) {
      touchLastActiveTimestamp(Date.now());
      return false;
    }
    const lastActive = readLastActiveTimestamp();
    if (lastActive === null) return false;
    if (Date.now() - lastActive >= INACTIVITY_LIMIT_MS) {
      performAutoCleanup();
      return true;
    }
    return false;
  }, [performAutoCleanup]);

  const handleCardDraftChange = useCallback((next: CardDraft) => {
    setCardDraft(next);
    setDraftStatus('saving');
    if (cardSaveTimerRef.current !== null) {
      window.clearTimeout(cardSaveTimerRef.current);
    }
    cardSaveTimerRef.current = window.setTimeout(() => {
      saveCardDraft(next);
      cardSaveTimerRef.current = null;
      setDraftStatus('saved');
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const handleVideoDraftChange = useCallback((next: VideoDraft) => {
    setVideoDraft(next);
    setDraftStatus('saving');
    if (videoSaveTimerRef.current !== null) {
      window.clearTimeout(videoSaveTimerRef.current);
    }
    videoSaveTimerRef.current = window.setTimeout(() => {
      saveVideoDraft(next);
      videoSaveTimerRef.current = null;
      setDraftStatus('saved');
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const handleResetActiveDraft = useCallback(() => {
    if (mode === 'card') {
      if (cardSaveTimerRef.current !== null) {
        window.clearTimeout(cardSaveTimerRef.current);
        cardSaveTimerRef.current = null;
      }
      try {
        window.localStorage.removeItem(CARD_DRAFT_KEY);
      } catch {
        // Ignore storage errors
      }
      setCardDraft({ ...DEFAULT_CARD_DRAFT });
    } else {
      if (videoSaveTimerRef.current !== null) {
        window.clearTimeout(videoSaveTimerRef.current);
        videoSaveTimerRef.current = null;
      }
      try {
        window.localStorage.removeItem(VIDEO_DRAFT_KEY);
      } catch {
        // Ignore storage errors
      }
      setVideoDraft({ ...DEFAULT_VIDEO_DRAFT });
    }
    setDraftStatus('saved');
    setResetToken((prev) => prev + 1);
    setCleanupNotice(`Reset ${mode === 'card' ? 'Card 1:1' : 'Reel 9:16'} draft.`);
  }, [mode]);

  useEffect(() => {
    const handleActivity = () => {
      const now = Date.now();
      if (now - lastTouchRef.current >= ACTIVITY_THROTTLE_MS) {
        lastTouchRef.current = now;
        touchLastActiveTimestamp(now);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        touchLastActiveTimestamp(Date.now());
      } else {
        checkExpiryAndCleanup();
      }
    };

    const handlePageHide = () => {
      touchLastActiveTimestamp(Date.now());
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'touchstart',
      'keydown',
      'scroll',
      'wheel',
      'pointerdown',
    ];

    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, handleActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    const intervalId = window.setInterval(() => {
      checkExpiryAndCleanup();
    }, EXPIRY_CHECK_INTERVAL_MS);

    return () => {
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, handleActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.clearInterval(intervalId);
      cancelPendingSaves();
    };
  }, [cancelPendingSaves, checkExpiryAndCleanup]);

  const handleLoadCustomFont = useCallback(async (file: File): Promise<boolean> => {
    const ok = await loadLocalAdorFont(file);
    if (ok) {
      setCustomAdorLoaded(true);
    }
    return ok;
  }, []);

  const handleSaveApiKey = useCallback((nextKey: string) => {
    saveGeminiApiKey(nextKey);
    setSavedApiKey(nextKey.trim());
  }, []);

  const handleRemoveApiKey = useCallback(() => {
    saveGeminiApiKey('');
    setSavedApiKey('');
  }, []);

  const compactExportLabel = exportState.busy
    ? exportState.label
    : exportState.label.replace(/\s+(PNG|Reel)$/i, '');

  const visibleHeaderJobs = [bgJobs.voice, bgJobs.reelExport, bgJobs.cardExport].filter(
    (job): job is BackgroundJobStatus =>
      Boolean(job && (job.targetMode !== mode || job.isExportModalMinimized))
  );

  return (
    <div className="h-[100dvh] w-full max-w-full overflow-hidden bg-[#FEFCE8] text-[#1F2937] flex flex-col animate-studio-in">
      {/* Sticky Pro Editor Top Bar (Zero Clipping on Narrow Mobile & Desktop) */}
      <header className="shrink-0 z-30 h-14 w-full max-w-full overflow-hidden bg-[#FFFBEB]/95 backdrop-blur-sm border-b border-[#FDE047] px-2.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-3">
        {/* Left: Brand */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {(logo.logoAssets.lightBg || logo.logoAssets.darkBg) && logoPrefs.visible && (
            <img
              src={(logo.logoAssets.lightBg ?? logo.logoAssets.darkBg)?.activeUrl}
              alt="MBT Studio logo"
              className="hidden min-[380px]:block w-5 h-5 sm:w-6 sm:h-6 object-contain rounded shrink-0"
            />
          )}
          <span className="text-[13px] min-[380px]:text-[15px] sm:text-[17px] font-bold tracking-tight text-[#1F2937] whitespace-nowrap shrink-0">
            MBT Studio
          </span>
        </div>

        {/* Center: Instant Card / Reel Toggle */}
        <nav
          aria-label="Studio mode"
          className="flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047] shrink-0"
        >
          <button
            type="button"
            onClick={() => setMode('card')}
            className={`h-7 sm:h-8 px-2 min-[380px]:px-2.5 sm:px-4 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] ${
              mode === 'card'
                ? 'bg-[#1F2937] text-[#FEFCE8]'
                : 'text-[#4B5563] hover:text-[#1F2937]'
            }`}
          >
            Card
          </button>
          <button
            type="button"
            onClick={() => setMode('video')}
            className={`h-7 sm:h-8 px-2 min-[380px]:px-2.5 sm:px-4 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] ${
              mode === 'video'
                ? 'bg-[#1F2937] text-[#FEFCE8]'
                : 'text-[#4B5563] hover:text-[#1F2937]'
            }`}
          >
            Reel
          </button>
        </nav>

        {/* Right: Background Job Pill(s) + API/Draft Status + Primary Export */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0 min-w-0">
          {visibleHeaderJobs.map((job) => (
            <button
              key={job.id}
              type="button"
              onClick={() => handleJumpToJob(job)}
              title={`Jump back to ${job.targetMode === 'card' ? 'Card' : 'Reel'} (${job.compactText})`}
              className={`hidden sm:inline-flex h-8 px-2.5 rounded-lg border text-[11px] font-semibold items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                job.done
                  ? 'border-emerald-400 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : job.retrying
                    ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-[#EAB308] bg-[#FEF9C3] text-[#713F12] hover:bg-[#FEF08A]'
              }`}
            >
              {job.done ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              ) : (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#854D0E] shrink-0" />
              )}
              <span className="tabular-nums">{job.compactText}</span>
            </button>
          ))}

          <div className="hidden xl:flex items-center gap-2 text-xs text-[#4B5563] whitespace-nowrap mr-1">
            <span className="tabular-nums">
              {draftStatus === 'saving' ? 'Saving…' : 'Saved'}
            </span>
            <span aria-hidden="true" className="text-[#D97706]">·</span>
            <span>{savedApiKey ? 'API Ready' : 'No API Key'}</span>
          </div>

          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            aria-label="API Key Settings"
            title={savedApiKey ? 'API Key Connected (click to manage)' : 'Connect Gemini API Key'}
            className={`h-8 sm:h-9 px-2 sm:px-3 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] ${
              savedApiKey
                ? 'border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] hover:bg-[#FEF08A]'
                : 'border-[#B45309] bg-[#B45309]/10 text-[#92400E] hover:bg-[#B45309]/20'
            }`}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">{savedApiKey ? 'API' : 'Connect API'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetActiveDraft}
            aria-label="Clear active draft"
            title={`Reset ${mode === 'card' ? 'Card 1:1' : 'Reel 9:16'} draft`}
            className="h-8 w-8 sm:h-9 sm:w-9 rounded-lg border border-[#FDE047] bg-white/90 text-[#4B5563] inline-flex items-center justify-center transition-colors hover:border-[#EAB308] hover:bg-[#FEF9C3] hover:text-[#1F2937] cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void exportHandlerRef.current?.()}
            disabled={exportState.disabled}
            className="h-8 sm:h-9 px-2.5 sm:px-4 rounded-lg bg-[#1F2937] hover:bg-[#374151] disabled:opacity-55 disabled:cursor-not-allowed text-[#FEFCE8] text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAB308]"
          >
            {exportState.busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FDE047] shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 text-[#FDE047] shrink-0" />
            )}
            <span className="sm:hidden">{compactExportLabel}</span>
            <span className="hidden sm:inline">{exportState.label}</span>
          </button>
        </div>
      </header>

      {/* Mobile Compact Live Background Job Strip (< 640px) so top bar never clips */}
      {visibleHeaderJobs.length > 0 && (
        <div className="sm:hidden shrink-0 flex items-center gap-1.5 overflow-x-auto border-b border-[#FDE047] bg-[#FFFBEB] px-2.5 py-1.5">
          {visibleHeaderJobs.map((job) => (
            <button
              key={job.id}
              type="button"
              onClick={() => handleJumpToJob(job)}
              className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                job.done
                  ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                  : job.retrying
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-[#EAB308] bg-[#FEF9C3] text-[#713F12]'
              }`}
            >
              {job.done ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
              ) : (
                <Loader2 className="w-3 h-3 animate-spin text-[#854D0E] shrink-0" />
              )}
              <span className="tabular-nums">{job.compactText}</span>
              <span className="text-[10px] opacity-75">· Open</span>
            </button>
          ))}
        </div>
      )}

      {/* Optional Slim Notice Bar */}
      {cleanupNotice && (
        <div
          role="status"
          className="shrink-0 flex items-center justify-between gap-3 border-b border-[#EAB308]/70 bg-[#FEF9C3] px-4 py-1.5 text-xs font-medium text-[#713F12]"
        >
          <span className="truncate">{cleanupNotice}</span>
          <button
            type="button"
            onClick={() => setCleanupNotice(null)}
            aria-label="Dismiss notice"
            className="p-0.5 text-[#713F12] hover:text-[#1F2937] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Locked-Height Studio Workspace (Keep both tabs mounted so voice/export jobs never abort on tab switch) */}
      <main className="relative flex-1 min-h-0 min-w-0 w-full overflow-hidden">
        <div
          aria-hidden={mode !== 'card'}
          ref={(el) => {
            if (el) el.inert = mode !== 'card';
          }}
          className={
            mode === 'card'
              ? 'relative z-10 h-full w-full min-h-0 min-w-0'
              : 'absolute inset-0 h-full w-full min-h-0 min-w-0 opacity-0 pointer-events-none -z-10'
          }
        >
          <CardStudio
            isActive={mode === 'card'}
            restoreModalSignal={cardRestoreSignal}
            draft={cardDraft}
            onChange={handleCardDraftChange}
            customAdorLoaded={customAdorLoaded}
            onLoadCustomFont={handleLoadCustomFont}
            resetToken={resetToken}
            logoPrefs={logoPrefs}
            logoAssets={logo.logoAssets}
            logoElements={logo.logoElements}
            removingLogoSlot={logo.removingLogoSlot}
            logoBgProgress={logo.logoBgProgress}
            logoNotes={logo.logoNotes}
            onUpdateLogoPrefs={handleUpdateLogoPrefs}
            onSelectLogoFile={(slot, file) => void logo.selectLogoFile(slot, file)}
            onRemoveLogo={logo.clearLogo}
            onRemoveLogoBackground={(slot) => void logo.removeLogoBackground(slot)}
            onRestoreOriginalLogo={(slot) => void logo.restoreOriginalLogo(slot)}
            onRegisterExport={handleRegisterExport}
            onExportStateChange={handleExportStateChange}
            onBackgroundJobChange={handleCardBgJobChange}
          />
        </div>

        <div
          aria-hidden={mode !== 'video'}
          ref={(el) => {
            if (el) el.inert = mode !== 'video';
          }}
          className={
            mode === 'video'
              ? 'relative z-10 h-full w-full min-h-0 min-w-0'
              : 'absolute inset-0 h-full w-full min-h-0 min-w-0 opacity-0 pointer-events-none -z-10'
          }
        >
          <ReelStudio
            isActive={mode === 'video'}
            restoreModalSignal={reelRestoreSignal}
            draft={videoDraft}
            onChange={handleVideoDraftChange}
            customAdorLoaded={customAdorLoaded}
            resetToken={resetToken}
            logoPrefs={logoPrefs}
            logoAssets={logo.logoAssets}
            logoElements={logo.logoElements}
            removingLogoSlot={logo.removingLogoSlot}
            logoBgProgress={logo.logoBgProgress}
            logoNotes={logo.logoNotes}
            onUpdateLogoPrefs={handleUpdateLogoPrefs}
            onSelectLogoFile={(slot, file) => void logo.selectLogoFile(slot, file)}
            onRemoveLogo={logo.clearLogo}
            onRemoveLogoBackground={(slot) => void logo.removeLogoBackground(slot)}
            onRestoreOriginalLogo={(slot) => void logo.restoreOriginalLogo(slot)}
            savedApiKey={savedApiKey}
            onOpenSettings={() => setShowSettingsModal(true)}
            onRegisterExport={handleRegisterExport}
            onExportStateChange={handleExportStateChange}
            onBackgroundJobChange={handleReelBgJobChange}
          />
        </div>
      </main>

      <ApiKeySettingsModal
        open={showSettingsModal}
        savedApiKey={savedApiKey}
        onSaveKey={handleSaveApiKey}
        onRemoveKey={handleRemoveApiKey}
        onClose={() => setShowSettingsModal(false)}
      />
    </div>
  );
}

