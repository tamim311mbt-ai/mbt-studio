import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Eraser } from 'lucide-react';
import type { FontChoice } from '../types';
import {
  clearAllInlineHighlights,
  extractWordChips,
  setWordChipsRangeHighlight,
  toggleWordChipAtIndex,
} from '../utils/wordChipSync';

interface HighlightWordBarProps {
  text: string;
  onChangeText: (nextText: string) => void;
  highlightColor: string;
  font: FontChoice;
  isSubtitleMode?: boolean;
}

export function HighlightWordBar({
  text,
  onChangeText,
  highlightColor,
  font,
  isSubtitleMode = false,
}: HighlightWordBarProps) {
  const chips = useMemo(() => extractWordChips(text, isSubtitleMode), [text, isSubtitleMode]);
  const highlightedCount = useMemo(
    () => chips.reduce((acc, c) => acc + (c.highlighted ? 1 : 0), 0),
    [chips]
  );

  const lastClickedIndexRef = useRef<number | null>(null);
  const [dragPaint, setDragPaint] = useState<{
    active: boolean;
    paintValue: boolean;
    startIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!dragPaint?.active) return;
    const stopDrag = () => setDragPaint(null);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    return () => {
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
    };
  }, [dragPaint]);

  const handleChipClick = useCallback(
    (index: number, event: MouseEvent<HTMLButtonElement>) => {
      // Shift+click selects/highlights a continuous range from the previous chip
      if (event.shiftKey && lastClickedIndexRef.current !== null) {
        const targetChip = chips[index];
        const paintVal = targetChip ? !targetChip.highlighted : true;
        const next = setWordChipsRangeHighlight(
          text,
          lastClickedIndexRef.current,
          index,
          paintVal,
          isSubtitleMode
        );
        onChangeText(next);
        lastClickedIndexRef.current = index;
        return;
      }

      const next = toggleWordChipAtIndex(text, index, isSubtitleMode);
      onChangeText(next);
      lastClickedIndexRef.current = index;
    },
    [chips, isSubtitleMode, onChangeText, text]
  );

  const handleChipPointerDown = useCallback(
    (index: number, currentlyHighlighted: boolean) => {
      setDragPaint({
        active: true,
        paintValue: !currentlyHighlighted,
        startIndex: index,
      });
    },
    []
  );

  const handleChipPointerEnter = useCallback(
    (index: number) => {
      if (!dragPaint?.active || index === dragPaint.startIndex) return;
      const next = setWordChipsRangeHighlight(
        text,
        dragPaint.startIndex,
        index,
        dragPaint.paintValue,
        isSubtitleMode
      );
      onChangeText(next);
    },
    [dragPaint, isSubtitleMode, onChangeText, text]
  );

  const handleClearAll = () => {
    onChangeText(clearAllInlineHighlights(text));
    lastClickedIndexRef.current = null;
  };

  if (chips.length === 0) {
    return null;
  }

  const fontFamily =
    font === 'ador'
      ? '"Ador Noirrit Custom", "Ador Noirrit", "Li Ador Noirrit", "Anek Bangla", "Hind Siliguri", sans-serif'
      : '"Hind Siliguri", "Anek Bangla", sans-serif';

  return (
    <div className="space-y-2 rounded-xl border border-[#FDE047] bg-[#FFFBEB] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#4B5563]">
          <span className="font-semibold text-[#1F2937]">Highlight Bar</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{highlightedCount} selected</span>
        </div>

        <button
          type="button"
          onClick={handleClearAll}
          disabled={highlightedCount === 0}
          className="h-7 px-2.5 rounded-lg border border-[#FDE047] bg-white text-[11px] font-medium text-[#4B5563] inline-flex items-center gap-1 hover:bg-[#FEF9C3] hover:text-[#1F2937] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
        >
          <Eraser className="w-3 h-3" />
          <span>Clear Highlights</span>
        </button>
      </div>

      <div
        className="flex flex-wrap gap-x-1.5 gap-y-2.5 max-h-[176px] overflow-y-auto px-0.5 py-2 select-none"
        role="group"
        aria-label="Word highlight selector"
      >
        {chips.map((chip) => (
          <button
            key={`${chip.index}-${chip.start}`}
            type="button"
            onClick={(e) => handleChipClick(chip.index, e)}
            onPointerDown={() => handleChipPointerDown(chip.index, chip.highlighted)}
            onPointerEnter={() => handleChipPointerEnter(chip.index)}
            style={{
              fontFamily,
              backgroundColor: chip.highlighted ? highlightColor : undefined,
            }}
            aria-pressed={chip.highlighted}
            className={`px-2.5 py-1.5 rounded-lg text-[14px] leading-[1.58] overflow-visible [box-decoration-break:clone] [-webkit-box-decoration-break:clone] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2937] ${
              chip.highlighted
                ? 'text-white font-semibold shadow-xs'
                : 'border border-[#FDE047] bg-white text-[#1F2937] hover:bg-[#FEF9C3]'
            }`}
          >
            {chip.text}
          </button>
        ))}
      </div>

      <p className="text-[11px] text-[#713F12]/85">
        Click any word to toggle highlight, or Shift-click / drag across words for a range.
      </p>
    </div>
  );
}
