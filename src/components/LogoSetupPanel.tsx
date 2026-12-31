import { useRef, type ChangeEvent } from 'react';
import {
  Eraser,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ActiveLogoAsset } from '../hooks/useLogoAsset';
import type { LogoPrefs } from '../types';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';

interface LogoSetupPanelProps {
  prefs: LogoPrefs;
  asset: ActiveLogoAsset | null;
  isRemovingBg: boolean;
  bgProgress: BgRemovalProgress | null;
  note: string | null;
  onUpdatePrefs: (patch: Partial<LogoPrefs>) => void;
  onSelectFile: (file: File) => void;
  onRemoveLogo: () => void;
  onRemoveBackground: () => void;
  onRestoreOriginal: () => void;
}

export function LogoSetupPanel({
  prefs,
  asset,
  isRemovingBg,
  bgProgress,
  note,
  onUpdatePrefs,
  onSelectFile,
  onRemoveLogo,
  onRemoveBackground,
  onRestoreOriginal,
}: LogoSetupPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onSelectFile(file);
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#1F2937]">Top-Right Logo</span>

        {asset && (
          <button
            type="button"
            onClick={() => onUpdatePrefs({ visible: !prefs.visible })}
            className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              prefs.visible
                ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
            }`}
          >
            {prefs.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{prefs.visible ? 'Visible' : 'Hidden'}</span>
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/svg+xml,image/webp,image/jpeg,.png,.svg,.webp,.jpg,.jpeg"
        onChange={handleFileChange}
        className="hidden"
      />

      {!asset ? (
        <div className="rounded-xl border border-dashed border-[#EAB308] bg-[#FFFBEB] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#4B5563] leading-relaxed">
            <span className="font-medium text-[#1F2937] block">
              Upload brand logo
            </span>
            <span>PNG, SVG, WEBP, or JPG placed top-right on Card &amp; Reel.</span>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="h-9 px-3.5 rounded-lg bg-[#1F2937] text-[#FEFCE8] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#374151] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>Upload Logo</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-lg border border-[#FDE047] bg-white p-1 flex items-center justify-center shrink-0">
                <img
                  src={asset.activeUrl}
                  alt={asset.fileName}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1F2937] truncate">
                  {asset.fileName}
                </p>
                <p className="text-[11px] text-[#4B5563]">
                  Top-right corner · {asset.isSvg ? 'Vector SVG' : asset.bgRemoved ? 'BG removed' : 'Raster image'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] hover:bg-[#FEF9C3] transition-colors cursor-pointer whitespace-nowrap"
              >
                Replace
              </button>
              <button
                type="button"
                onClick={onRemoveLogo}
                aria-label="Remove logo"
                className="h-8 w-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Auto background removal for raster logos */}
          {!asset.isSvg && (
            <div className="space-y-2 pt-1 border-t border-[#FDE047]/80">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onRemoveBackground}
                  disabled={isRemovingBg}
                  className="h-8 px-3 rounded-lg bg-[#854D0E] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#713F12] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isRemovingBg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Eraser className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isRemovingBg
                      ? 'Removing BG…'
                      : asset.bgRemoved
                        ? 'Run Again'
                        : 'Remove Logo BG'}
                  </span>
                </button>

                {asset.bgRemoved && !isRemovingBg && (
                  <button
                    type="button"
                    onClick={onRestoreOriginal}
                    className="h-8 px-3 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Restore Original</span>
                  </button>
                )}
              </div>

              {isRemovingBg && bgProgress && (
                <div className="space-y-1">
                  <div className="w-full h-1.5 rounded-full bg-[#FEF08A] overflow-hidden">
                    <div
                      className="h-full bg-[#854D0E] transition-[width] duration-150"
                      style={{ width: `${bgProgress.percent}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#713F12] flex justify-between tabular-nums">
                    <span>{bgProgress.label}</span>
                    <span>{bgProgress.percent}%</span>
                  </p>
                </div>
              )}
            </div>
          )}

          {note && !isRemovingBg && (
            <p className="text-[11px] text-[#713F12]">{note}</p>
          )}

          {/* Scale, Edge Padding & Opacity Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Size</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Padding</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Opacity</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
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
        </div>
      )}
    </div>
  );
}
