import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { CardStudio } from './components/CardStudio';
import { LockScreen } from './components/LockScreen';
import { ReelStudio } from './components/ReelStudio';
import {
  DEFAULT_CARD_DRAFT,
  DEFAULT_VIDEO_DRAFT,
  type CardDraft,
  type StudioMode,
  type VideoDraft,
} from './types';
import { loadLocalAdorFont } from './utils/fonts';
import {
  clearAllDraftsAndSession,
  INACTIVITY_LIMIT_MS,
  isSessionExpired,
  loadCardDraft,
  loadVideoDraft,
  readLastActiveTimestamp,
  saveCardDraft,
  saveVideoDraft,
  touchLastActiveTimestamp,
} from './utils/storage';

const SAVE_DEBOUNCE_MS = 350;
const ACTIVITY_THROTTLE_MS = 5000;
const EXPIRY_CHECK_INTERVAL_MS = 10_000;

function readInitialDrafts(): { card: CardDraft; video: VideoDraft } {
  if (isSessionExpired()) {
    clearAllDraftsAndSession();
    return {
      card: { ...DEFAULT_CARD_DRAFT },
      video: { ...DEFAULT_VIDEO_DRAFT },
    };
  }
  return {
    card: loadCardDraft(),
    video: loadVideoDraft(),
  };
}

export default function App() {
  const initialDrafts = useRef<{ card: CardDraft; video: VideoDraft } | null>(null);
  if (initialDrafts.current === null) {
    initialDrafts.current = readInitialDrafts();
  }

  const [isUnlocked, setIsUnlocked] = useState(false);
  const [mode, setMode] = useState<StudioMode>('card');
  const [cardDraft, setCardDraft] = useState<CardDraft>(initialDrafts.current.card);
  const [videoDraft, setVideoDraft] = useState<VideoDraft>(initialDrafts.current.video);
  const [customAdorLoaded, setCustomAdorLoaded] = useState(false);
  const [resetToken, setResetToken] = useState(0);

  const cardSaveTimerRef = useRef<number | null>(null);
  const videoSaveTimerRef = useRef<number | null>(null);
  const lastTouchRef = useRef<number>(Date.now());
  const isUnlockedRef = useRef(isUnlocked);

  useEffect(() => {
    isUnlockedRef.current = isUnlocked;
  }, [isUnlocked]);

  const cancelPendingSaves = useCallback(() => {
    if (cardSaveTimerRef.current !== null) {
      window.clearTimeout(cardSaveTimerRef.current);
      cardSaveTimerRef.current = null;
    }
    if (videoSaveTimerRef.current !== null) {
      window.clearTimeout(videoSaveTimerRef.current);
      videoSaveTimerRef.current = null;
    }
  }, []);

  /**
   * Perform full 15-minute auto-cleanup: clear localStorage drafts,
   * reset React state and in-memory media, and re-lock the app.
   */
  const performAutoCleanupAndLock = useCallback(() => {
    cancelPendingSaves();
    clearAllDraftsAndSession();
    setCardDraft({ ...DEFAULT_CARD_DRAFT });
    setVideoDraft({ ...DEFAULT_VIDEO_DRAFT });
    setMode('card');
    setResetToken((prev) => prev + 1);
    setIsUnlocked(false);
  }, [cancelPendingSaves]);

  const checkExpiryAndCleanup = useCallback(() => {
    const lastActive = readLastActiveTimestamp();
    if (lastActive === null) return false;
    if (Date.now() - lastActive >= INACTIVITY_LIMIT_MS) {
      performAutoCleanupAndLock();
      return true;
    }
    return false;
  }, [performAutoCleanupAndLock]);

  const handleUnlock = useCallback(() => {
    // Re-verify expiration right as the user unlocks in case tab sat on lock screen > 15m
    const expired = checkExpiryAndCleanup();
    if (expired) {
      setCardDraft({ ...DEFAULT_CARD_DRAFT });
      setVideoDraft({ ...DEFAULT_VIDEO_DRAFT });
    } else {
      setCardDraft(loadCardDraft());
      setVideoDraft(loadVideoDraft());
    }
    const now = Date.now();
    lastTouchRef.current = now;
    touchLastActiveTimestamp(now);
    setIsUnlocked(true);
  }, [checkExpiryAndCleanup]);

  const handleManualLock = useCallback(() => {
    // Flush any pending debounced edits before returning to lock screen
    cancelPendingSaves();
    if (isUnlockedRef.current) {
      saveCardDraft(cardDraft);
      saveVideoDraft(videoDraft);
      touchLastActiveTimestamp(Date.now());
    }
    setIsUnlocked(false);
  }, [cancelPendingSaves, cardDraft, videoDraft]);

  // Debounced auto-save for independent `cardDraft`
  const handleCardDraftChange = useCallback((next: CardDraft) => {
    setCardDraft(next);
    if (cardSaveTimerRef.current !== null) {
      window.clearTimeout(cardSaveTimerRef.current);
    }
    cardSaveTimerRef.current = window.setTimeout(() => {
      if (isUnlockedRef.current) {
        saveCardDraft(next);
      }
      cardSaveTimerRef.current = null;
    }, SAVE_DEBOUNCE_MS);
  }, []);

  // Debounced auto-save for independent `videoDraft`
  const handleVideoDraftChange = useCallback((next: VideoDraft) => {
    setVideoDraft(next);
    if (videoSaveTimerRef.current !== null) {
      window.clearTimeout(videoSaveTimerRef.current);
    }
    videoSaveTimerRef.current = window.setTimeout(() => {
      if (isUnlockedRef.current) {
        saveVideoDraft(next);
      }
      videoSaveTimerRef.current = null;
    }, SAVE_DEBOUNCE_MS);
  }, []);

  // Track user activity, page visibility, and periodic 15-minute expiry checks
  useEffect(() => {
    const handleActivity = () => {
      if (!isUnlockedRef.current) return;
      const now = Date.now();
      if (now - lastTouchRef.current >= ACTIVITY_THROTTLE_MS) {
        lastTouchRef.current = now;
        touchLastActiveTimestamp(now);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (isUnlockedRef.current) {
          touchLastActiveTimestamp(Date.now());
        }
      } else {
        checkExpiryAndCleanup();
      }
    };

    const handlePageHide = () => {
      if (isUnlockedRef.current) {
        touchLastActiveTimestamp(Date.now());
      }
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

  if (!isUnlocked) {
    return <LockScreen onUnlock={handleUnlock} />;
  }

  return (
    <div className="min-h-dvh w-full bg-[#FAFAFB] text-slate-900 flex flex-col animate-studio-in">
      <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200/80">
        <div className="h-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          <span className="text-[17px] font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Katha Studio
          </span>

          <nav
            aria-label="Studio mode"
            className="flex items-center gap-6 h-full"
          >
            <button
              type="button"
              onClick={() => setMode('card')}
              className={`h-full relative text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] rounded-sm ${
                mode === 'card'
                  ? 'text-[#157A7A]'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Card 1:1
              {mode === 'card' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#157A7A] rounded-t-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMode('video')}
              className={`h-full relative text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] rounded-sm ${
                mode === 'video'
                  ? 'text-[#157A7A]'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Reel 9:16
              {mode === 'video' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#157A7A] rounded-t-full" />
              )}
            </button>
          </nav>

          <button
            type="button"
            onClick={handleManualLock}
            className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors hover:border-[#157A7A]/40 hover:bg-[#EBF5F5]/60 hover:text-[#0E5858] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </header>

      <main className="flex-1">
        {mode === 'card' ? (
          <CardStudio
            draft={cardDraft}
            onChange={handleCardDraftChange}
            customAdorLoaded={customAdorLoaded}
            onLoadCustomFont={handleLoadCustomFont}
          />
        ) : (
          <ReelStudio
            draft={videoDraft}
            onChange={handleVideoDraftChange}
            customAdorLoaded={customAdorLoaded}
            resetToken={resetToken}
          />
        )}
      </main>
    </div>
  );
}
