import { useCallback, useEffect, useState } from 'react';
import { Delete, Lock } from 'lucide-react';

interface LockScreenProps {
  onUnlock: () => void;
}

const VALID_PIN = '0000';
const PIN_LENGTH = 4;
const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function LockScreen({ onUnlock }: LockScreenProps) {
  const [digits, setDigits] = useState('');
  const [hasError, setHasError] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);

  const evaluatePin = useCallback(
    (next: string) => {
      if (next.length < PIN_LENGTH) return;
      if (next === VALID_PIN) {
        setIsUnlocking(true);
        setHasError(false);
        window.setTimeout(() => {
          onUnlock();
        }, 160);
      } else {
        setHasError(true);
        window.setTimeout(() => {
          setDigits('');
          setHasError(false);
        }, 380);
      }
    },
    [onUnlock]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (isUnlocking || hasError) return;
      setDigits((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + digit;
        evaluatePin(next);
        return next;
      });
    },
    [evaluatePin, hasError, isUnlocking]
  );

  const removeLast = useCallback(() => {
    if (isUnlocking || hasError) return;
    setDigits((prev) => prev.slice(0, -1));
  }, [hasError, isUnlocking]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key >= '0' && event.key <= '9') {
        event.preventDefault();
        appendDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        removeLast();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setDigits('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appendDigit, removeLast]);

  return (
    <main
      className={`min-h-dvh w-full bg-white flex flex-col items-center justify-center px-6 py-10 transition-opacity duration-200 ${
        isUnlocking ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-[300px] flex flex-col items-center">
        <div className="w-12 h-12 rounded-2xl bg-[#157A7A] text-white flex items-center justify-center mb-6">
          <Lock className="w-5 h-5" strokeWidth={2} />
        </div>

        <h1 className="text-[22px] font-semibold tracking-tight text-slate-900 mb-8">
          Katha Studio
        </h1>

        <div
          className={`flex items-center justify-center gap-4 mb-10 ${
            hasError ? 'animate-pin-shake' : ''
          }`}
          role="status"
          aria-live="polite"
          aria-label={`Entered ${digits.length} of ${PIN_LENGTH} digits`}
        >
          {Array.from({ length: PIN_LENGTH }).map((_, index) => {
            const filled = index < digits.length;
            return (
              <span
                key={index}
                className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                  hasError
                    ? 'bg-red-600 scale-105'
                    : filled
                      ? 'bg-[#157A7A] scale-110'
                      : 'border border-slate-300 bg-transparent'
                }`}
              />
            );
          })}
        </div>

        <div
          className="grid grid-cols-3 gap-3.5 w-full"
          role="group"
          aria-label="Numeric keypad"
        >
          {KEYPAD_DIGITS.map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => appendDigit(digit)}
              className="h-16 rounded-2xl border border-slate-200 bg-white text-xl font-medium text-slate-900 tabular-nums transition-all duration-150 hover:border-[#157A7A]/40 hover:bg-[#EBF5F5]/60 active:scale-[0.96] active:bg-[#EBF5F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer select-none"
            >
              {digit}
            </button>
          ))}

          <div aria-hidden="true" />

          <button
            type="button"
            onClick={() => appendDigit('0')}
            className="h-16 rounded-2xl border border-slate-200 bg-white text-xl font-medium text-slate-900 tabular-nums transition-all duration-150 hover:border-[#157A7A]/40 hover:bg-[#EBF5F5]/60 active:scale-[0.96] active:bg-[#EBF5F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer select-none"
          >
            0
          </button>

          <button
            type="button"
            onClick={removeLast}
            aria-label="Delete last digit"
            className="h-16 rounded-2xl border border-slate-200 bg-white text-slate-600 flex items-center justify-center transition-all duration-150 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157A7A] focus-visible:ring-offset-2 cursor-pointer select-none"
          >
            <Delete className="w-5 h-5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </main>
  );
}
