import { useRef, type ChangeEvent } from 'react';
import {
  Check,
  Eraser,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { DualLogoAssets } from '../hooks/useLogoAsset';
import type { LogoPrefs, LogoSelectionMode, LogoSlot } from '../types';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';

interface LogoSetupPanelProps {
  prefs: LogoPrefs;
  assets: DualLogoAssets;
  removingSlot: LogoSlot | null;
  bgProgress: BgRemovalProgress | null;
  notes: Record<LogoSlot, string | null>;
  onUpdatePrefs: (patch: Partial<LogoPrefs>) => void;
  onSelectFile: (slot: LogoSlot, file: File) => void;
  onRemoveLogo: (slot: LogoSlot) => void;
  onRemoveBackground: (slot: LogoSlot) => void;
  onRestoreOriginal: (slot: LogoSlot) => void;
}

const SLOT_META: Array<{
  slot: LogoSlot;
  titleBn: string;
  hint: string;
  isDarkPreview: boolean;
}> = [
  {
    slot: 'lightBg',
    titleBn: 'সাদা / হালকা ব্যাকগ্রাউন্ডের লোগো',
    hint: 'কালো/গাঢ় লোগো',
    isDarkPreview: false,
  },
  {
    slot: 'darkBg',
    titleBn: 'কালো / গাঢ় ব্যাকগ্রাউন্ডের লোগো',
    hint: 'সাদা/হালকা লোগো',
    isDarkPreview: true,
  },
];

export function LogoSetupPanel({
  prefs,
  assets,
  removingSlot,
  bgProgress,
  notes,
  onUpdatePrefs,
  onSelectFile,
  onRemoveLogo,
  onRemoveBackground,
  onRestoreOriginal,
}: LogoSetupPanelProps) {
  const lightInputRef = useRef<HTMLInputElement | null>(null);
  const darkInputRef = useRef<HTMLInputElement | null>(null);

  const hasAnyLogo = Boolean(assets.lightBg || assets.darkBg);

  const handleFileChange = (slot: LogoSlot) => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onSelectFile(slot, file);
  };

  const getInputRef = (slot: LogoSlot) =>
    slot === 'lightBg' ? lightInputRef : darkInputRef;

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#1F2937]">Dual Adaptive Logos</span>

        {hasAnyLogo && (
          <button
            type="button"
            onClick={() => onUpdatePrefs({ visible: !prefs.visible })}
            className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              prefs.visible
                ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
            }`}
          >
            {prefs.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>{prefs.visible ? 'Visible' : 'Hidden'}</span>
          </button>
        )}
      </div>

      {/* Hidden inputs for each dedicated logo slot */}
      <input
        ref={lightInputRef}
        type="file"
        accept="image/png,image/svg+xml,image/webp,image/jpeg,.png,.svg,.webp,.jpg,.jpeg"
        onChange={handleFileChange('lightBg')}
        className="hidden"
      />
      <input
        ref={darkInputRef}
        type="file"
        accept="image/png,image/svg+xml,image/webp,image/jpeg,.png,.svg,.webp,.jpg,.jpeg"
        onChange={handleFileChange('darkBg')}
        className="hidden"
      />

      {/* Side-by-Side Dual Logo Upload Boxes */}
      <div className="grid grid-cols-2 gap-2">
        {SLOT_META.map(({ slot, titleBn, hint, isDarkPreview }) => {
          const asset = assets[slot];
          const isBusy = removingSlot === slot;
          const note = notes[slot];

          return (
            <div
              key={slot}
              className="rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-2.5 flex flex-col gap-2 min-w-0"
            >
              <div className="space-y-0.5">
                <p
                  style={{ fontFamily: '"Hind Siliguri", "Plus Jakarta Sans", sans-serif' }}
                  className="text-[11px] font-bold text-[#1F2937] leading-snug"
                >
                  {titleBn}
                </p>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-[#713F12]/80 truncate">{hint}</span>
                  {asset?.saved && (
                    <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-emerald-700 shrink-0">
                      <Check className="w-2.5 h-2.5" />
                      <span>Saved</span>
                    </span>
                  )}
                </div>
              </div>

              {!asset ? (
                <button
                  type="button"
                  onClick={() => getInputRef(slot).current?.click()}
                  className={`h-20 rounded-lg border border-dashed flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                    isDarkPreview
                      ? 'border-[#475569] bg-[#1E293B] hover:bg-[#0F172A] text-[#FEFCE8]'
                      : 'border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[#1F2937]'
                  }`}
                >
                  <ImagePlus
                    className={`w-4 h-4 ${isDarkPreview ? 'text-[#FDE047]' : 'text-[#854D0E]'}`}
                  />
                  <span className="text-[10px] font-semibold">Upload</span>
                </button>
              ) : (
                <div className="space-y-1.5">
                  <div
                    className={`h-20 rounded-lg border p-2 flex items-center justify-center overflow-hidden ${
                      isDarkPreview
                        ? 'border-[#334155] bg-[#0F172A]'
                        : 'border-[#FDE047] bg-white'
                    }`}
                  >
                    <img
                      src={asset.activeUrl}
                      alt={asset.fileName}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>

                  <p className="text-[10px] text-[#4B5563] truncate" title={asset.fileName}>
                    {asset.fileName}
                  </p>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => getInputRef(slot).current?.click()}
                      className="flex-1 h-7 px-1.5 rounded-md border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[10px] font-semibold text-[#1F2937] cursor-pointer whitespace-nowrap"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveLogo(slot)}
                      aria-label={`Remove ${slot} logo`}
                      className="h-7 w-7 rounded-md border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {!asset.isSvg && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onRemoveBackground(slot)}
                        disabled={removingSlot !== null}
                        className="flex-1 h-6 px-1.5 rounded-md bg-[#854D0E] hover:bg-[#713F12] disabled:opacity-55 text-white text-[9px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            <span>{bgProgress ? `${bgProgress.percent}%` : '…'}</span>
                          </>
                        ) : (
                          <>
                            <Eraser className="w-2.5 h-2.5" />
                            <span>{asset.bgRemoved ? 'Re-clean' : 'Remove BG'}</span>
                          </>
                        )}
                      </button>
                      {asset.bgRemoved && !isBusy && (
                        <button
                          type="button"
                          onClick={() => onRestoreOriginal(slot)}
                          aria-label="Restore original logo"
                          title="Restore original"
                          className="h-6 w-6 rounded-md border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[#1F2937] inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <Undo2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {note && !isBusy && (
                    <p className="text-[9px] text-[#713F12] leading-snug">{note}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Override Switch + Shared Size / Padding / Opacity Controls */}
      {hasAnyLogo && (
        <div className="space-y-3 rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-[#1F2937] block">
              Logo Switching Mode
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#FEF9C3] border border-[#FDE047]">
              {([
                { value: 'auto', label: 'Auto' },
                { value: 'force-light-logo', label: 'Light BG' },
                { value: 'force-dark-logo', label: 'Dark BG' },
              ] as Array<{ value: LogoSelectionMode; label: string }>).map((opt) => {
                const active = prefs.mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdatePrefs({ mode: opt.value })}
                    className={`h-7 rounded-md text-[10px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#1F2937] text-[#FEFCE8]'
                        : 'text-[#4B5563] hover:text-[#1F2937]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-[#1F2937]">Size</span>
                <span className="font-mono text-[#713F12] tabular-nums">
                  {prefs.scale.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.1}
                value={prefs.scale}
                onChange={(e) => onUpdatePrefs({ scale: Number(e.target.value) })}
                aria-label="Logo scale"
                className="studio-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-[#1F2937]">Pad</span>
                <span className="font-mono text-[#713F12] tabular-nums">
                  {prefs.padding}
                </span>
              </div>
              <input
                type="range"
                min={36}
                max={200}
                step={4}
                value={prefs.padding}
                onChange={(e) => onUpdatePrefs({ padding: Number(e.target.value) })}
                aria-label="Logo corner padding"
                className="studio-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-[#1F2937]">Alpha</span>
                <span className="font-mono text-[#713F12] tabular-nums">
                  {Math.round(prefs.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={1.0}
                step={0.05}
                value={prefs.opacity}
                onChange={(e) => onUpdatePrefs({ opacity: Number(e.target.value) })}
                aria-label="Logo opacity"
                className="studio-slider"
              />
            </div>
          </div>

          <p className="text-[10px] text-[#713F12]/85 leading-snug">
            Auto-saved permanently in your browser. Not cleared during 15-min draft cleanup.
          </p>
        </div>
      )}
    </div>
  );
}
