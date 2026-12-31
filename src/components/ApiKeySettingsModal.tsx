import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';

interface ApiKeySettingsModalProps {
  open: boolean;
  savedApiKey: string;
  onSaveKey: (key: string) => void;
  onRemoveKey: () => void;
  onClose: () => void;
}

export function ApiKeySettingsModal({
  open,
  savedApiKey,
  onSaveKey,
  onRemoveKey,
  onClose,
}: ApiKeySettingsModalProps) {
  const [draftKey, setDraftKey] = useState(savedApiKey);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (open) {
      setDraftKey(savedApiKey);
      setShowKey(false);
    }
  }, [open, savedApiKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSaveKey(draftKey.trim());
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mbt-settings-title"
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#EAB308] bg-[#FFFBEB] p-6 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#FEF9C3] border border-[#FDE047] flex items-center justify-center text-[#854D0E]">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 id="mbt-settings-title" className="text-base font-bold text-[#1F2937]">
                API Key Settings
              </h2>
              <p className="text-xs text-[#4B5563]">
                Required for Reel auto-voiceover &amp; subtitles
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#4B5563] hover:text-[#1F2937] hover:bg-[#FEF9C3] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="mbt-gemini-api-key"
              className="text-xs font-semibold text-[#1F2937] block"
            >
              Gemini API Key
            </label>
            <div className="flex items-center h-11 px-3 gap-2 rounded-xl border border-[#EAB308] bg-white focus-within:ring-2 focus-within:ring-[#EAB308]/40">
              <input
                id="mbt-gemini-api-key"
                type={showKey ? 'text' : 'password'}
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
                placeholder="Enter your Gemini API key..."
                autoComplete="off"
                spellCheck={false}
                className="w-full bg-transparent text-sm font-mono text-[#1F2937] placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="text-[#4B5563] hover:text-[#1F2937] cursor-pointer shrink-0"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-[#4B5563] leading-relaxed">
              Stored strictly in your browser&apos;s local storage and sent directly to the
              Gemini API when you generate Charon voiceover audio and timed Bengali
              subtitles.
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#FDE047]">
            <div>
              {savedApiKey && (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveKey();
                    setDraftKey('');
                  }}
                  className="text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer whitespace-nowrap"
                >
                  Remove Key
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-lg border border-[#FDE047] bg-white hover:bg-[#FEF9C3] text-xs font-medium text-[#1F2937] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-[#1F2937] hover:bg-[#374151] text-xs font-semibold text-[#FEFCE8] cursor-pointer whitespace-nowrap"
              >
                Save Key
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
