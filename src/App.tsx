import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Settings, X } from 'lucide-react';
import { ApiKeySettingsModal } from './components/ApiKeySettingsModal';
import { CardStudio } from './components/CardStudio';
import { ReelStudio } from './components/ReelStudio';
import { useLogoAsset } from './hooks/useLogoAsset';
import {
  DEFAULT_CARD_DRAFT,
  DEFAULT_LOGO_PREFS,
  DEFAULT_VIDEO_DRAFT,
  type CardDraft,
  type LogoPrefs,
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
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(
    initialRef.current.didAutoReset
      ? 'Workspace cleared after 15 minutes of inactivity.'
      : null
  );

  const cardSaveTimerRef = useRef<number | null>(null);
  const videoSaveTimerRef = useRef<number | null>(null);
  const logoSaveTimerRef = useRef<number | null>(null);
  const lastTouchRef = useRef<number>(Date.now());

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
    setLogoPrefs((prev) => {
      const next = { ...prev, ...patch };
      if (logoSaveTimerRef.current !== null) {
        window.clearTimeout(logoSaveTimerRef.current);
      }
      logoSaveTimerRef.current = window.setTimeout(() => {
        saveLogoPrefs(next);
        logoSaveTimerRef.current = null;
      }, SAVE_DEBOUNCE_MS);
      return next;
    });
  }, []);

  const handleLogoFileNameChange = useCallback(
    (fileName: string | null) => {
      handleUpdateLogoPrefs({ fileName });
    },
    [handleUpdateLogoPrefs]
  );

  const logo = useLogoAsset({
    resetToken,
    onFileNameChange: handleLogoFileNameChange,
  });

  /**
   * 15-minute auto-cleanup without lock screen: wipes cardDraft, videoDraft, logo prefs,
   * and active in-memory image/video/audio/logo assets cleanly.
   */
  const performAutoCleanup = useCallback(() => {
    cancelPendingSaves();
    clearAllDrafts();
    const now = Date.now();
    lastTouchRef.current = now;
    touchLastActiveTimestamp(now);
    setCardDraft({ ...DEFAULT_CARD_DRAFT });
    setVideoDraft({ ...DEFAULT_VIDEO_DRAFT });
    setLogoPrefs({ ...DEFAULT_LOGO_PREFS });
    setResetToken((prev) => prev + 1);
    setCleanupNotice('Workspace cleared after 15 minutes of inactivity.');
  }, [cancelPendingSaves]);

  const checkExpiryAndCleanup = useCallback(() => {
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
    if (cardSaveTimerRef.current !== null) {
      window.clearTimeout(cardSaveTimerRef.current);
    }
    cardSaveTimerRef.current = window.setTimeout(() => {
      saveCardDraft(next);
      cardSaveTimerRef.current = null;
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const handleVideoDraftChange = useCallback((next: VideoDraft) => {
    setVideoDraft(next);
    if (videoSaveTimerRef.current !== null) {
      window.clearTimeout(videoSaveTimerRef.current);
    }
    videoSaveTimerRef.current = window.setTimeout(() => {
      saveVideoDraft(next);
      videoSaveTimerRef.current = null;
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

  return (
    <div className="min-h-dvh w-full bg-[#FEFCE8] text-[#1F2937] flex flex-col animate-studio-in">
      <header className="sticky top-0 z-30 h-16 bg-[#FFFBEB]/95 backdrop-blur-sm border-b border-[#FDE047]">
        <div className="h-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2.5 shrink-0">
            {logo.logoAsset && logoPrefs.visible && (
              <img
                src={logo.logoAsset.activeUrl}
                alt="MBT Studio logo"
                className="w-7 h-7 object-contain rounded"
              />
            )}
            <span className="text-[18px] font-bold tracking-tight text-[#1F2937] whitespace-nowrap">
              MBT Studio
            </span>
          </div>

          <nav aria-label="Studio mode" className="flex items-center gap-6 h-full">
            <button
              type="button"
              onClick={() => setMode('card')}
              className={`h-full relative text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAB308] rounded-sm ${
                mode === 'card'
                  ? 'text-[#1F2937]'
                  : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Card 1:1
              {mode === 'card' && (
                <span className="absolute bottom-0 inset-x-0 h-[3px] bg-[#1F2937] rounded-t-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMode('video')}
              className={`h-full relative text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EAB308] rounded-sm ${
                mode === 'video'
                  ? 'text-[#1F2937]'
                  : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Reel 9:16
              {mode === 'video' && (
                <span className="absolute bottom-0 inset-x-0 h-[3px] bg-[#1F2937] rounded-t-full" />
              )}
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              aria-label="API Key Settings"
              title="API Key Settings"
              className={`h-9 w-9 rounded-lg border inline-flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] cursor-pointer shrink-0 ${
                savedApiKey
                  ? 'border-[#EAB308] bg-[#FEF9C3] text-[#1F2937] hover:bg-[#FEF08A]'
                  : 'border-[#B45309] bg-[#B45309]/10 text-[#92400E] hover:bg-[#B45309]/20'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleResetActiveDraft}
              className="h-9 px-3.5 rounded-lg border border-[#EAB308] bg-[#FEF9C3] text-xs font-medium text-[#1F2937] inline-flex items-center gap-1.5 transition-colors hover:bg-[#FEF08A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Draft</span>
            </button>
          </div>
        </div>
      </header>

      {cleanupNotice && (
        <div className="w-full max-w-[1220px] mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-[#EAB308] bg-[#FEF9C3] px-4 py-2.5 text-xs font-medium text-[#713F12]"
          >
            <span>{cleanupNotice}</span>
            <button
              type="button"
              onClick={() => setCleanupNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 text-[#713F12] hover:text-[#1F2937] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {mode === 'card' ? (
          <CardStudio
            draft={cardDraft}
            onChange={handleCardDraftChange}
            customAdorLoaded={customAdorLoaded}
            onLoadCustomFont={handleLoadCustomFont}
            resetToken={resetToken}
            logoPrefs={logoPrefs}
            logoAsset={logo.logoAsset}
            logoElement={logo.logoElement}
            isRemovingLogoBg={logo.isRemovingLogoBg}
            logoBgProgress={logo.logoBgProgress}
            logoNote={logo.logoNote}
            onUpdateLogoPrefs={handleUpdateLogoPrefs}
            onSelectLogoFile={(file) => void logo.selectLogoFile(file)}
            onRemoveLogo={logo.clearLogo}
            onRemoveLogoBackground={() => void logo.removeLogoBackground()}
            onRestoreOriginalLogo={() => void logo.restoreOriginalLogo()}
          />
        ) : (
          <ReelStudio
            draft={videoDraft}
            onChange={handleVideoDraftChange}
            customAdorLoaded={customAdorLoaded}
            resetToken={resetToken}
            logoPrefs={logoPrefs}
            logoAsset={logo.logoAsset}
            logoElement={logo.logoElement}
            isRemovingLogoBg={logo.isRemovingLogoBg}
            logoBgProgress={logo.logoBgProgress}
            logoNote={logo.logoNote}
            onUpdateLogoPrefs={handleUpdateLogoPrefs}
            onSelectLogoFile={(file) => void logo.selectLogoFile(file)}
            onRemoveLogo={logo.clearLogo}
            onRemoveLogoBackground={() => void logo.removeLogoBackground()}
            onRestoreOriginalLogo={() => void logo.restoreOriginalLogo()}
            savedApiKey={savedApiKey}
            onOpenSettings={() => setShowSettingsModal(true)}
          />
        )}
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
