import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { loadStoredSettings, saveStoredSettings, SETTINGS_UPDATED_EVENT } from '../services/api';

export type ListenMode = 'handsfree' | 'wakeword' | 'ptt';

const VALID_LISTEN_MODES: ListenMode[] = ['handsfree', 'wakeword', 'ptt'];

export function parseListenMode(value: unknown): ListenMode {
  return typeof value === 'string' && VALID_LISTEN_MODES.includes(value as ListenMode)
    ? (value as ListenMode)
    : 'handsfree';
}

const LISTEN_MODE_OPTIONS: Array<{ value: ListenMode; label: string }> = [
  { value: 'handsfree', label: 'Hands-Free' },
  { value: 'wakeword', label: 'Wake Word' },
  { value: 'ptt', label: 'Push-to-Talk' },
];

export const ListenModeDropdown: React.FC = () => {
  const [listenMode, setListenMode] = useState<ListenMode>(() =>
    parseListenMode(loadStoredSettings()?.voiceListenMode)
  );
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (s?.voiceListenMode) {
        setListenMode(parseListenMode(s.voiceListenMode));
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleSelect = (nextMode: ListenMode) => {
    setListenMode(nextMode);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, voiceListenMode: nextMode });
    setIsOpen(false);
  };

  const currentLabel =
    LISTEN_MODE_OPTIONS.find((opt) => opt.value === listenMode)?.label || 'Hands-Free';

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        title="Voice listening mode"
        className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer select-none ${
          isOpen ? 'bg-[#F4EFEA] text-[#18181B] dark:bg-[#2A2A2A] dark:text-[#ECECEC]' : ''
        }`}
      >
        <span className="truncate">{currentLabel}</span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 top-full mt-1.5 w-44 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-50 p-1.5 space-y-0.5 font-sans">
          {LISTEN_MODE_OPTIONS.map((opt) => {
            const isSelected = opt.value === listenMode;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelect(opt.value)}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                    : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span>{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
