import { useEffect, useState } from 'react';
import { HIGHLIGHT_COLOR_PRESETS } from '../types';

interface HighlightColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
}

const HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

export function HighlightColorPicker({ value, onChange }: HighlightColorPickerProps) {
  const [hexInput, setHexInput] = useState(value.toUpperCase());

  useEffect(() => {
    setHexInput(value.toUpperCase());
  }, [value]);

  const handleHexChange = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    setHexInput(cleaned.toUpperCase().slice(0, 7));
    if (HEX_REGEX.test(cleaned)) {
      onChange(cleaned.toUpperCase());
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 py-0.5 overflow-visible">
        <span className="text-sm font-semibold text-[#1F2937]">Highlight Pill</span>
        <span
          className="text-xs font-medium highlight-pill transition-colors"
          style={{ backgroundColor: value }}
        >
          Auto white text
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {HIGHLIGHT_COLOR_PRESETS.map((preset) => {
          const active = value.toUpperCase() === preset.hex.toUpperCase();
          return (
            <button
              key={preset.hex}
              type="button"
              onClick={() => onChange(preset.hex)}
              aria-label={`Set highlight color to ${preset.label}`}
              title={preset.label}
              className={`w-8 h-8 rounded-lg transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FEFCE8] ${
                active
                  ? 'ring-2 ring-[#1F2937] ring-offset-2 ring-offset-[#FEFCE8] scale-105'
                  : 'border border-black/15 hover:scale-105'
              }`}
              style={{ backgroundColor: preset.hex }}
            />
          );
        })}
      </div>

      <div className="flex items-center gap-2.5 pt-0.5">
        <input
          type="color"
          value={HEX_REGEX.test(value) ? value : '#B45309'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          aria-label="Custom highlight color picker"
          className="highlight-color-input w-10 h-9 shrink-0"
        />
        <input
          type="text"
          value={hexInput}
          onChange={(e) => handleHexChange(e.target.value)}
          onBlur={() => {
            if (!HEX_REGEX.test(hexInput)) {
              setHexInput(value.toUpperCase());
            }
          }}
          placeholder="#B45309"
          maxLength={7}
          aria-label="Custom highlight hex code"
          className="w-28 h-9 px-3 rounded-lg border border-[#FDE047] bg-[#FFFFFF] font-mono text-xs text-[#1F2937] uppercase focus:outline-none focus:border-[#EAB308] focus:ring-2 focus:ring-[#EAB308]/25"
        />
      </div>
    </div>
  );
}
