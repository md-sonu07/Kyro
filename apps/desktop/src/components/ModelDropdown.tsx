import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, ChevronRight, Check } from 'lucide-react';
import { loadStoredSettings, saveStoredSettings, SETTINGS_UPDATED_EVENT } from '../services/api';

export interface ModelOption {
  id: string;
  name: string;
}

const AVAILABLE_MODELS: ModelOption[] = [
  { id: 'gemini', name: 'Gemini Flash' },
  { id: 'ollama', name: 'Ollama Local' },
  { id: 'openai', name: 'GPT-4o' },
  { id: 'claude', name: 'Claude 3.5' },
  { id: 'groq', name: 'Groq Llama' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'custom', name: 'Custom API' },
  { id: 'mock', name: 'Kyro Fast' },
];

const STT_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'tinyasr', label: 'TinyASR' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'groq', label: 'Groq' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'custom', label: 'Custom' },
];

const TTS_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'edge_tts', label: 'Edge-TTS' },
  { value: 'piper', label: 'Piper' },
  { value: 'macos_say', label: 'macOS' },
  { value: 'custom', label: 'Custom' },
];

interface ModelDropdownProps {
  selectedProvider: string;
  onSelectProvider: (id: string) => void;
  size?: 'sm' | 'md';
  direction?: 'up' | 'down' | 'auto';
  variant?: 'pill' | 'ghost';
}

export const ModelDropdown: React.FC<ModelDropdownProps> = ({
  selectedProvider,
  onSelectProvider,
  size = 'md',
  direction = 'auto',
  variant = 'pill',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [openSubMenu, setOpenSubMenu] = useState<'stt' | 'tts' | null>(null);
  const [sttProvider, setSttProvider] = useState<string>(
    () => loadStoredSettings()?.sttProvider || 'auto'
  );
  const [ttsProvider, setTtsProvider] = useState<string>(
    () => loadStoredSettings()?.ttsProvider || 'auto'
  );
  const dropdownRef = useRef<HTMLDivElement>(null);

  const currentModel =
    AVAILABLE_MODELS.find((m) => m.id === selectedProvider) || AVAILABLE_MODELS[0];
  const currentStt =
    STT_OPTIONS.find((opt) => opt.value === sttProvider) || STT_OPTIONS[0];
  const currentTts =
    TTS_OPTIONS.find((opt) => opt.value === ttsProvider) || TTS_OPTIONS[0];

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (s?.sttProvider) setSttProvider(s.sttProvider);
      if (s?.ttsProvider) setTtsProvider(s.ttsProvider);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setOpenSubMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSttChange = (next: string) => {
    setSttProvider(next);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, sttProvider: next });
    setOpenSubMenu(null);
  };

  const handleTtsChange = (next: string) => {
    setTtsProvider(next);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, ttsProvider: next });
    setOpenSubMenu(null);
  };

  const isUp = direction === 'up' || (direction === 'auto' && size === 'md');

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen((v) => {
            if (v) setOpenSubMenu(null);
            return !v;
          });
        }}
        className={`flex items-center gap-1.5 transition-colors cursor-pointer select-none ${
          variant === 'ghost'
            ? `rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 ${
                isOpen ? 'bg-[#F4EFEA] text-[#18181B]' : ''
              }`
            : `rounded-full bg-[#FFFFFF] hover:bg-[#FAF7F2] border border-[#EAE4DB] ${
                size === 'sm'
                  ? 'px-3 py-1.5 text-xs font-semibold'
                  : 'px-3.5 py-1.5 text-xs font-semibold'
              } ${isOpen ? 'ring-2 ring-[#D97706]/20 border-[#D97706]' : ''}`
        }`}
      >
        <span className={variant === 'ghost' ? 'font-medium' : 'text-[#18181B] font-semibold'}>
          {currentModel.name}
        </span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[#18181B]' : ''
          }`}
        />
      </button>

      {/* Clean Single-Line Popover + Custom STT/TTS Sub-Dropdowns */}
      {isOpen && (
        <div
          className={`absolute right-0 ${
            isUp ? 'bottom-full mb-2' : 'mt-2'
          } w-56 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl z-50 p-1.5 font-sans`}
        >
          <div className="space-y-0.5 max-h-60 overflow-y-auto">
            {AVAILABLE_MODELS.map((model) => {
              const isSelected = model.id === selectedProvider;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    onSelectProvider(model.id);
                    setIsOpen(false);
                    setOpenSubMenu(null);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                      : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                  }`}
                >
                  <span className="truncate">{model.name}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0 ml-2" />}
                </button>
              );
            })}
          </div>

          <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] space-y-0.5">
            {/* Custom STT Submenu Trigger + Separate Side Flyout Popup */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenSubMenu((prev) => (prev === 'stt' ? null : 'stt'))}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] rounded-lg transition-colors cursor-pointer ${
                  openSubMenu === 'stt'
                    ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC]'
                    : 'hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span className="text-[#8E887F] font-medium">STT</span>
                <span className="inline-flex items-center gap-1 font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span>{currentStt.label}</span>
                  <ChevronRight className="w-3 h-3 text-[#8E887F]" />
                </span>
              </button>
              {openSubMenu === 'stt' && (
                <div
                  className={`absolute right-full mr-1.5 ${
                    isUp ? 'bottom-0' : 'top-0'
                  } w-40 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl z-[60] p-1.5 space-y-0.5`}
                >
                  {STT_OPTIONS.map((opt) => {
                    const active = opt.value === sttProvider;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleSttChange(opt.value)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                            : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Custom TTS Submenu Trigger + Separate Side Flyout Popup */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenSubMenu((prev) => (prev === 'tts' ? null : 'tts'))}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] rounded-lg transition-colors cursor-pointer ${
                  openSubMenu === 'tts'
                    ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC]'
                    : 'hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span className="text-[#8E887F] font-medium">TTS</span>
                <span className="inline-flex items-center gap-1 font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span>{currentTts.label}</span>
                  <ChevronRight className="w-3 h-3 text-[#8E887F]" />
                </span>
              </button>
              {openSubMenu === 'tts' && (
                <div
                  className={`absolute right-full mr-1.5 ${
                    isUp ? 'bottom-0' : 'top-0'
                  } w-40 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl z-[60] p-1.5 space-y-0.5`}
                >
                  {TTS_OPTIONS.map((opt) => {
                    const active = opt.value === ttsProvider;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleTtsChange(opt.value)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                            : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
