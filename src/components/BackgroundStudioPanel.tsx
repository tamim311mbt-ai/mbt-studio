import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Eraser,
  Frame,
  ImagePlus,
  Loader2,
  RotateCcw,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type {
  ActiveMediaAsset,
  BackgroundPrefs,
  BgTintMode,
  ContrastMode,
  MediaPlacement,
  MediaTransformPrefs,
  TextShadowMode,
} from '../types';
import {
  BACKGROUND_PRESETS,
  getBackgroundPreset,
  getNextShuffleLook,
  samplePresetLuminance,
  type BackgroundCategory,
} from '../utils/backgroundEngine';
import type { BgRemovalProgress } from '../utils/backgroundRemoval';
import { isSupportedMediaFile } from '../utils/mediaLayer';

type BgTabId = BackgroundCategory | 'custom';

interface BackgroundStudioPanelProps {
  mode: 'card' | 'reel';
  prefs: MediaTransformPrefs & BackgroundPrefs;
  asset: ActiveMediaAsset | null;
  highlightColor: string;
  isRemovingBg: boolean;
  bgProgress: BgRemovalProgress | null;
  bgStatusNote: string | null;
  onUpdatePrefs: (patch: Partial<MediaTransformPrefs & BackgroundPrefs>) => void;
  onApplyShuffle: (next: {
    bgPresetId: string;
    highlightColor: string;
    surface: 'soft' | 'cream' | 'white' | 'dark';
  }) => void;
  onSelectFile: (file: File) => void;
  onRemoveMedia: () => void;
  onRemoveBackground: () => void;
  onRestoreOriginal: () => void;
}

const BG_TABS: Array<{ id: BgTabId; label: string }> = [
  { id: 'patterns', label: 'Patterns' },
  { id: 'light-gradients', label: 'Light Grads' },
  { id: 'dark-gradients', label: 'Dark Grads' },
  { id: 'custom', label: 'Photo' },
];

export function BackgroundStudioPanel({
  mode,
  prefs,
  asset,
  isRemovingBg,
  bgProgress,
  bgStatusNote,
  onUpdatePrefs,
  onApplyShuffle,
  onSelectFile,
  onRemoveMedia,
  onRemoveBackground,
  onRestoreOriginal,
}: BackgroundStudioPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activePreset = getBackgroundPreset(prefs.bgPresetId);
  const [activeTab, setActiveTab] = useState<BgTabId>(() =>
    asset ? 'custom' : activePreset.category
  );

  // Switch to Custom Photo tab automatically when a user uploads a photo
  useEffect(() => {
    if (asset && prefs.mediaPlacement === 'background') {
      setActiveTab('custom');
    }
  }, [asset, prefs.mediaPlacement]);

  const filteredPresets = useMemo(
    () => BACKGROUND_PRESETS.filter((preset) => preset.category === activeTab),
    [activeTab]
  );

  const inferredDarkBg = useMemo(() => {
    if (prefs.contrastMode === 'light') return true;
    if (prefs.contrastMode === 'dark') return false;
    if (asset && prefs.mediaPlacement === 'background') {
      if (prefs.bgCustomTintMode === 'dark' && prefs.bgDim >= 0.35) return true;
      if (prefs.bgCustomTintMode === 'light' && prefs.bgDim >= 0.35) return false;
    }
    return samplePresetLuminance(prefs.bgPresetId).isDarkBg;
  }, [asset, prefs.bgCustomTintMode, prefs.bgDim, prefs.bgPresetId, prefs.contrastMode, prefs.mediaPlacement]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!isSupportedMediaFile(file)) return;
    onSelectFile(file);
    onUpdatePrefs({ mediaPlacement: 'background' });
    setActiveTab('custom');
  };

  const handleShuffle = () => {
    const next = getNextShuffleLook(prefs.bgPresetId);
    onApplyShuffle({
      bgPresetId: next.presetId,
      highlightColor: next.highlightColor,
      surface: next.surface,
    });
    const nextPreset = getBackgroundPreset(next.presetId);
    setActiveTab(nextPreset.category);
  };

  return (
    <div className="space-y-3.5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Section Header + One-Click Shuffle Look */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#1F2937]">Background &amp; Contrast</span>
        <button
          type="button"
          onClick={handleShuffle}
          className="h-7 px-2.5 rounded-lg border border-[#EAB308] bg-[#FEF9C3] hover:bg-[#FEF08A] text-[11px] font-semibold text-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
        >
          <Shuffle className="w-3 h-3 text-[#854D0E]" />
          <span>Shuffle Look</span>
        </button>
      </div>

      {/* 4 Clean Category Tabs */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
        {BG_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-8 rounded-lg text-[10px] sm:text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap px-1 ${
                active
                  ? 'bg-[#1F2937] text-[#FEFCE8]'
                  : 'text-[#4B5563] hover:text-[#1F2937]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab !== 'custom' ? (
        <div className="grid grid-cols-3 gap-2">
          {filteredPresets.map((preset) => {
            const selected =
              prefs.bgPresetId === preset.id &&
              !(asset && prefs.mediaPlacement === 'background');
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onUpdatePrefs({
                    bgPresetId: preset.id,
                    ...(asset && prefs.mediaPlacement === 'background'
                      ? { mediaPlacement: 'overlay' as MediaPlacement }
                      : {}),
                  })
                }
                title={preset.label}
                className={`group relative rounded-xl overflow-hidden border text-left transition-all cursor-pointer ${
                  selected
                    ? 'border-[#1F2937] ring-2 ring-[#EAB308]'
                    : 'border-[#FDE047] hover:border-[#854D0E]'
                }`}
              >
                <div
                  className="h-12 w-full"
                  style={{
                    backgroundImage: preset.previewCss,
                    backgroundSize:
                      preset.pattern === 'graph-grid' || preset.pattern === 'yellow-grid' || preset.pattern === 'dark-grid'
                        ? '10px 10px, 10px 10px, cover'
                        : preset.pattern === 'dot-matrix'
                          ? '8px 8px, cover'
                          : 'cover',
                  }}
                />
                <div className="px-1.5 py-1 bg-white/95 border-t border-[#FDE047]/60 flex items-center justify-between gap-1">
                  <span className="text-[10px] font-medium text-[#1F2937] truncate">
                    {preset.label}
                  </span>
                  {selected && (
                    <Check className="w-3 h-3 text-[#854D0E] shrink-0" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-[#FDE047] bg-white/90 p-3">
          {!asset ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-5 px-3 rounded-xl border border-dashed border-[#EAB308] bg-[#FFFBEB] hover:bg-[#FEF9C3] flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer"
            >
              <ImagePlus className="w-5 h-5 text-[#854D0E]" />
              <span className="text-xs font-semibold text-[#1F2937]">
                Upload Photo from Phone / PC
              </span>
              <span className="text-[11px] text-[#713F12]/80">
                Auto-fits Square Card &amp; 9:16 Reel with cover crop
              </span>
            </button>
          ) : (
            <div className="space-y-3">
              {/* Uploaded Photo Header */}
              <div className="flex items-center gap-2.5">
                <img
                  src={asset.activeUrl}
                  alt={asset.fileName}
                  className="w-11 h-11 rounded-lg object-cover border border-[#FDE047] shrink-0 bg-[#FEF9C3]"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#1F2937] truncate">
                    {asset.fileName}
                  </p>
                  <p className="text-[10px] text-[#713F12]/80 tabular-nums">
                    {asset.width} × {asset.height} · {asset.kind === 'video' ? 'Video' : 'Photo'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-7 px-2 rounded-lg border border-[#EAB308] bg-white hover:bg-[#FEF9C3] text-[10px] font-semibold text-[#1F2937] cursor-pointer whitespace-nowrap"
                >
                  Change
                </button>
                <button
                  type="button"
                  onClick={onRemoveMedia}
                  aria-label="Remove background photo"
                  className="h-7 w-7 rounded-lg border border-[#FDE047] bg-white text-[#4B5563] hover:border-red-300 hover:bg-red-50 hover:text-red-700 inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Placement: Background vs Cutout Overlay */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#FEF9C3] border border-[#FDE047]">
                {(['background', 'overlay'] as MediaPlacement[]).map((place) => {
                  const active = prefs.mediaPlacement === place;
                  return (
                    <button
                      key={place}
                      type="button"
                      onClick={() => onUpdatePrefs({ mediaPlacement: place })}
                      className={`h-7 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-[#1F2937] text-[#FEFCE8]'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {place === 'background' ? 'Background Fit' : 'Front Overlay'}
                    </button>
                  );
                })}
              </div>

              {/* Auto-Fit Controls for Background Photos */}
              {prefs.mediaPlacement === 'background' && (
                <div className="space-y-2.5 pt-1 border-t border-[#FDE047]/60">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#1F2937]">Overlay Tint</span>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#FEF9C3] border border-[#FDE047]">
                      {(['dark', 'light'] as BgTintMode[]).map((tint) => {
                        const active = prefs.bgCustomTintMode === tint;
                        return (
                          <button
                            key={tint}
                            type="button"
                            onClick={() => onUpdatePrefs({ bgCustomTintMode: tint })}
                            className={`h-6 px-2.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                              active
                                ? 'bg-[#1F2937] text-[#FEFCE8]'
                                : 'text-[#4B5563] hover:text-[#1F2937]'
                            }`}
                          >
                            {tint === 'dark' ? 'Dark' : 'Light'}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Dim / Overlay Slider (0% - 80%) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor={`bg-dim-${mode}`} className="font-medium text-[#1F2937]">
                        Dim / Overlay
                      </label>
                      <span className="font-mono text-[#713F12] tabular-nums">
                        {Math.round(prefs.bgDim * 100)}%
                      </span>
                    </div>
                    <input
                      id={`bg-dim-${mode}`}
                      type="range"
                      min={0}
                      max={80}
                      step={2}
                      value={Math.round(prefs.bgDim * 100)}
                      onChange={(e) => onUpdatePrefs({ bgDim: Number(e.target.value) / 100 })}
                      className="studio-slider"
                    />
                  </div>

                  {/* Blur Slider (0 - 16 px) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor={`bg-blur-${mode}`} className="font-medium text-[#1F2937]">
                        Background Blur
                      </label>
                      <span className="font-mono text-[#713F12] tabular-nums">
                        {prefs.bgBlur.toFixed(0)} px
                      </span>
                    </div>
                    <input
                      id={`bg-blur-${mode}`}
                      type="range"
                      min={0}
                      max={16}
                      step={1}
                      value={prefs.bgBlur}
                      onChange={(e) => onUpdatePrefs({ bgBlur: Number(e.target.value) })}
                      className="studio-slider"
                    />
                  </div>
                </div>
              )}

              {/* Image Zoom & Opacity + Reset Position */}
              <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-[#FDE047]/60">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-medium text-[#1F2937]">Zoom</span>
                    <span className="font-mono text-[#713F12] tabular-nums">
                      {prefs.mediaScale.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.6}
                    step={0.05}
                    value={prefs.mediaScale}
                    onChange={(e) => onUpdatePrefs({ mediaScale: Number(e.target.value) })}
                    className="studio-slider"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-medium text-[#1F2937]">Opacity</span>
                    <span className="font-mono text-[#713F12] tabular-nums">
                      {Math.round(prefs.mediaOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    step={5}
                    value={Math.round(prefs.mediaOpacity * 100)}
                    onChange={(e) =>
                      onUpdatePrefs({ mediaOpacity: Number(e.target.value) / 100 })
                    }
                    className="studio-slider"
                  />
                </div>
              </div>

              {/* Background Removal & Reset Position */}
              <div className="flex flex-wrap items-center gap-1.5">
                {asset.kind === 'image' && !asset.bgRemoved && (
                  <button
                    type="button"
                    onClick={onRemoveBackground}
                    disabled={isRemovingBg}
                    className="flex-1 h-7 px-2.5 rounded-lg border border-[#EAB308] bg-[#FFFBEB] hover:bg-[#FEF9C3] text-[10px] font-semibold text-[#1F2937] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {isRemovingBg ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin text-[#854D0E]" />
                        <span>{bgProgress ? `${bgProgress.percent}%` : 'Working…'}</span>
                      </>
                    ) : (
                      <>
                        <Eraser className="w-3 h-3 text-[#854D0E]" />
                        <span>Remove BG</span>
                      </>
                    )}
                  </button>
                )}
                {asset.kind === 'image' && asset.bgRemoved && (
                  <button
                    type="button"
                    onClick={onRestoreOriginal}
                    className="flex-1 h-7 px-2.5 rounded-lg border border-[#EAB308] bg-[#FFFBEB] hover:bg-[#FEF9C3] text-[10px] font-semibold text-[#1F2937] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3 text-[#854D0E]" />
                    <span>Original Photo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePrefs({ mediaScale: 1, mediaOffsetX: 0, mediaOffsetY: 0 })
                  }
                  className="h-7 px-2.5 rounded-lg border border-[#FDE047] bg-white hover:bg-[#FEF9C3] text-[10px] font-medium text-[#4B5563] cursor-pointer whitespace-nowrap"
                >
                  Reset Fit
                </button>
              </div>

              {bgStatusNote && (
                <p className="text-[10px] text-[#854D0E] leading-snug">{bgStatusNote}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Smart Auto-Contrast Override */}
      <div className="space-y-1.5 pt-2 border-t border-[#FDE047]/70">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-[#1F2937]">Text Contrast</span>
          <span className="text-[10px] text-[#713F12]/85">
            {inferredDarkBg ? 'Dark bg → White ink' : 'Light bg → Dark ink'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#FEF9C3] border border-[#FDE047]">
          {([
            { value: 'auto', label: 'Auto' },
            { value: 'dark', label: 'Dark Text' },
            { value: 'light', label: 'Light Text' },
          ] as Array<{ value: ContrastMode; label: string }>).map((opt) => {
            const active = prefs.contrastMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onUpdatePrefs({ contrastMode: opt.value })}
                className={`h-7 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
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

      {/* Pro-Editor Touches: Vignette, Text Shadow & Card Frame */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onUpdatePrefs({ bgVignette: !prefs.bgVignette })}
          className={`flex-1 h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
            prefs.bgVignette
              ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
              : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
          }`}
        >
          Vignette {prefs.bgVignette ? 'On' : 'Off'}
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdatePrefs({
              textShadow: (prefs.textShadow === 'soft' ? 'none' : 'soft') as TextShadowMode,
            })
          }
          className={`flex-1 h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
            prefs.textShadow === 'soft'
              ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
              : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
          }`}
        >
          Shadow: {prefs.textShadow === 'soft' ? 'Soft' : 'None'}
        </button>

        {mode === 'card' && (
          <button
            type="button"
            onClick={() => onUpdatePrefs({ cardFrame: !prefs.cardFrame })}
            className={`w-full h-8 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              prefs.cardFrame
                ? 'border-[#1F2937] bg-[#1F2937] text-[#FEFCE8]'
                : 'border-[#FDE047] bg-white text-[#4B5563] hover:bg-[#FEF9C3]'
            }`}
          >
            <Frame className="w-3.5 h-3.5" />
            <span>Card Border Frame: {prefs.cardFrame ? 'On' : 'Off'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
