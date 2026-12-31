import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Eraser,
  ImagePlus,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
  Undo2,
  Video,
} from 'lucide-react';
import type { ActiveMediaAsset, MediaPlacement, MediaTransformPrefs } from '../types';
import { isSupportedMediaFile } from '../utils/mediaLayer';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';

interface MediaLayerPanelProps {
  prefs: MediaTransformPrefs;
  asset: ActiveMediaAsset | null;
  isRemovingBg: boolean;
  bgProgress: BgRemovalProgress | null;
  bgStatusNote: string | null;
  onUpdatePrefs: (patch: Partial<MediaTransformPrefs>) => void;
  onSelectFile: (file: File) => void;
  onRemoveMedia: () => void;
  onRemoveBackground: () => void;
  onRestoreOriginal: () => void;
}

export function MediaLayerPanel({
  prefs,
  asset,
  isRemovingBg,
  bgProgress,
  bgStatusNote,
  onUpdatePrefs,
  onSelectFile,
  onRemoveMedia,
  onRemoveBackground,
  onRestoreOriginal,
}: MediaLayerPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (isSupportedMediaFile(file)) {
      onSelectFile(file);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file && isSupportedMediaFile(file)) {
      onSelectFile(file);
    }
  };

  const handleResetTransform = () => {
    onUpdatePrefs({
      mediaScale: 1.0,
      mediaOffsetX: 0,
      mediaOffsetY: 0,
      mediaOpacity: 1.0,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#1F2937] inline-flex items-center gap-1.5">
          <Layers className="w-4 h-4 text-[#854D0E]" />
          <span>Media Layer</span>
        </span>

        <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={prefs.autoRemoveBg}
            onChange={(e) => onUpdatePrefs({ autoRemoveBg: e.target.checked })}
            className="w-4 h-4 accent-[#1F2937] rounded cursor-pointer"
          />
          <span>Auto-remove BG on upload</span>
        </label>
      </div>

      {/* Upload / Drag-and-Drop Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed p-3.5 transition-colors ${
          isDragging
            ? 'border-[#854D0E] bg-[#FEF08A]/70'
            : 'border-[#EAB308] bg-[#FFFBEB]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,.jpg,.jpeg,.png,.webp,.mp4,.webm,.mov"
          onChange={handleFileChange}
          className="hidden"
        />

        {!asset ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#4B5563] leading-relaxed">
              <span className="font-medium text-[#1F2937] block">
                Add image or video layer
              </span>
              <span>JPG, PNG, WEBP, MP4, WEBM, or MOV. Drop here or browse.</span>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3.5 rounded-lg bg-[#1F2937] text-[#FEFCE8] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#374151] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Choose Media</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg border border-[#FDE047] bg-[#FEF9C3] overflow-hidden shrink-0 flex items-center justify-center">
                  {asset.kind === 'image' ? (
                    <img
                      src={asset.activeUrl}
                      alt={asset.fileName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Video className="w-4 h-4 text-[#854D0E]" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#1F2937] truncate">
                    {asset.fileName}
                  </p>
                  <p className="text-[11px] text-[#4B5563] tabular-nums">
                    {asset.kind === 'image' ? 'Image' : 'Video'}
                    {asset.bgRemoved
                      ? asset.removalMethod === 'canvas-fallback'
                        ? ' · BG removed (fallback)'
                        : ' · BG removed'
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-2.5 rounded-lg border border-[#EAB308] bg-white text-xs font-medium text-[#1F2937] hover:bg-[#FEF9C3] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={onRemoveMedia}
                  aria-label="Remove media layer"
                  className="h-8 w-8 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] inline-flex items-center justify-center hover:border-red-300 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Client-Side Auto Background Removal Controls for Images */}
            {asset.kind === 'image' && (
              <div className="space-y-2 pt-1 border-t border-[#FDE047]/80">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onRemoveBackground}
                    disabled={isRemovingBg}
                    className="h-8 px-3 rounded-lg bg-[#854D0E] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#713F12] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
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
                          ? 'Run BG Removal Again'
                          : 'Auto Remove Background'}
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
                    <p className="text-[11px] text-[#713F12] flex items-center justify-between gap-2 tabular-nums">
                      <span>{bgProgress.label}</span>
                      <span>{bgProgress.percent}%</span>
                    </p>
                  </div>
                )}

                {!isRemovingBg && bgStatusNote && (
                  <p className="text-[11px] text-[#713F12]">{bgStatusNote}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Placement, Scale, Pan & Opacity Controls when Media Loaded */}
      {asset && (
        <div className="space-y-4 pt-1">
          <div className="flex items-center justify-between gap-3">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047] flex-1">
              {(['background', 'overlay'] as MediaPlacement[]).map((placement) => {
                const active = prefs.mediaPlacement === placement;
                return (
                  <button
                    key={placement}
                    type="button"
                    onClick={() => onUpdatePrefs({ mediaPlacement: placement })}
                    className={`h-8 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#1F2937] text-[#FEFCE8]'
                        : 'text-[#4B5563] hover:text-[#1F2937]'
                    }`}
                  >
                    {placement === 'background' ? 'Behind Text' : 'In Front'}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleResetTransform}
              className="h-10 px-3 rounded-xl border border-[#FDE047] bg-white text-xs font-medium text-[#1F2937] inline-flex items-center gap-1.5 hover:bg-[#FEF9C3] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Scale / Zoom</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
                  {prefs.mediaScale.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={3.0}
                step={0.05}
                value={prefs.mediaScale}
                onChange={(e) => onUpdatePrefs({ mediaScale: Number(e.target.value) })}
                aria-label="Media scale"
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Opacity</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
                  {Math.round(prefs.mediaOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1.0}
                step={0.05}
                value={prefs.mediaOpacity}
                onChange={(e) => onUpdatePrefs({ mediaOpacity: Number(e.target.value) })}
                aria-label="Media opacity"
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Horizontal (X)</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
                  {Math.round(prefs.mediaOffsetX)}%
                </span>
              </div>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={prefs.mediaOffsetX}
                onChange={(e) => onUpdatePrefs({ mediaOffsetX: Number(e.target.value) })}
                aria-label="Media horizontal offset"
                className="studio-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Vertical (Y)</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
                  {Math.round(prefs.mediaOffsetY)}%
                </span>
              </div>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={prefs.mediaOffsetY}
                onChange={(e) => onUpdatePrefs({ mediaOffsetY: Number(e.target.value) })}
                aria-label="Media vertical offset"
                className="studio-slider"
              />
            </div>
          </div>

          {prefs.mediaPlacement === 'background' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-[#1F2937]">Backdrop Readability Tint</label>
                <span className="font-mono text-[#4B5563] tabular-nums">
                  {Math.round(prefs.mediaScrim * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.7}
                step={0.05}
                value={prefs.mediaScrim}
                onChange={(e) => onUpdatePrefs({ mediaScrim: Number(e.target.value) })}
                aria-label="Backdrop readability tint"
                className="studio-slider"
              />
            </div>
          )}

          <p className="text-[11px] text-[#4B5563]">
            Tip: Drag directly on the preview canvas to reposition, or scroll/pinch to zoom.
          </p>
        </div>
      )}
    </div>
  );
}
