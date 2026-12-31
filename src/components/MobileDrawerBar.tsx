import { type ReactNode } from 'react';
import {
  ChevronDown,
  FileText,
  Highlighter,
  Image as ImageIcon,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';

export type MobileTabId = 'script' | 'voice' | 'highlight' | 'motion' | 'media';

interface TabConfig {
  id: MobileTabId;
  label: string;
  icon: typeof FileText;
}

const MOBILE_TABS: TabConfig[] = [
  { id: 'script', label: 'Script', icon: FileText },
  { id: 'voice', label: 'Voice', icon: Volume2 },
  { id: 'highlight', label: 'Highlight', icon: Highlighter },
  { id: 'motion', label: 'Motion', icon: SlidersHorizontal },
  { id: 'media', label: 'Media', icon: ImageIcon },
];

interface MobileDrawerBarProps {
  activeTab: MobileTabId | null;
  onSelectTab: (tab: MobileTabId | null) => void;
  drawerTitle: string;
  scriptLabel?: string;
  voiceLabel?: string;
  motionLabel?: string;
  children: ReactNode;
}

export function MobileDrawerBar({
  activeTab,
  onSelectTab,
  drawerTitle,
  scriptLabel,
  voiceLabel,
  motionLabel,
  children,
}: MobileDrawerBarProps) {
  return (
    <div className="lg:hidden relative z-30 shrink-0">
      {/* Collapsible Bottom Drawer Sheet */}
      {activeTab !== null && (
        <div
          role="dialog"
          aria-label={drawerTitle}
          className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 max-h-[54dvh] flex flex-col rounded-t-2xl border-t border-[#EAB308] bg-[#FFFBEB] shadow-[0_-10px_32px_-12px_rgba(133,77,14,0.28)] animate-studio-in"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[#FDE047] shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="w-6 h-1 rounded-full bg-[#EAB308]/70 shrink-0"
              />
              <h2 className="text-sm font-semibold text-[#1F2937] truncate">{drawerTitle}</h2>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab(null)}
              aria-label="Collapse panel"
              className="h-8 px-2.5 rounded-lg text-xs font-medium text-[#713F12] hover:bg-[#FEF9C3] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Close</span>
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
            {children}
          </div>
        </div>
      )}

      {/* Docked Bottom 5-Tab Bar */}
      <nav
        aria-label="Editor controls"
        className="relative z-40 w-full max-w-full overflow-hidden grid grid-cols-5 border-t border-[#FDE047] bg-[#FFFBEB]/95 backdrop-blur-sm pb-[env(safe-area-inset-bottom)]"
      >
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const label =
            tab.id === 'script' && scriptLabel
              ? scriptLabel
              : tab.id === 'voice' && voiceLabel
                ? voiceLabel
                : tab.id === 'motion' && motionLabel
                  ? motionLabel
                  : tab.label;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(active ? null : tab.id)}
              aria-pressed={active}
              className={`h-14 min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] min-[380px]:text-[11px] font-medium transition-colors cursor-pointer select-none ${
                active
                  ? 'text-[#1F2937] bg-[#FEF9C3]'
                  : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              <Icon
                className={`w-[17px] h-[17px] min-[380px]:w-[18px] min-[380px]:h-[18px] shrink-0 ${
                  active ? 'text-[#854D0E]' : 'text-[#6B7280]'
                }`}
              />
              <span className="truncate max-w-full px-0.5 leading-tight">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
