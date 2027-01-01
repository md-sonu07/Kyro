import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Speech } from 'lucide-react';
import {
  getTTSVoices,
  loadStoredSettings,
  openSettingsSection,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
  TTSVoiceInfo,
} from '../services/api';
import { TTSEngineId, VoicePickerModal } from './VoicePickerModal';

const FALLBACK_VOICES: TTSVoiceInfo[] = [
  {
    id: 'en-US-JennyNeural',
    name: 'Jenny (EN)',
    gender: 'Female',
    language: 'en-US',
    accent: 'US',
    description: 'Clear conversational voice',
    provider: 'edge_tts',
  },
  {
    id: 'en-US-GuyNeural',
    name: 'Guy (EN)',
    gender: 'Male',
    language: 'en-US',
    accent: 'US',
    description: 'Warm male voice',
    provider: 'edge_tts',
  },
  {
    id: 'hi-IN-MadhurNeural',
    name: 'Madhur (HI)',
    gender: 'Male',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Natural Hindi male voice',
    provider: 'edge_tts',
  },
  {
    id: 'hi-IN-SwaraNeural',
    name: 'Swara (HI)',
    gender: 'Female',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Clear Hindi female voice',
    provider: 'edge_tts',
  },
  {
    id: 'en-US-AvaMultilingualNeural',
    name: 'Ava (HI + EN)',
    gender: 'Female',
    language: 'multilingual',
    accent: 'Multi',
    description: 'Bilingual Hindi/English voice',
    provider: 'edge_tts',
  },
];

function compactVoiceName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || name;
}

export const ChatVoiceDropdown: React.FC = () => {
  const [voices, setVoices] = useState<TTSVoiceInfo[]>(FALLBACK_VOICES);
  const [selectedVoice, setSelectedVoice] = useState<string>(
    () => loadStoredSettings()?.selectedVoice || 'en-US-JennyNeural'
  );
  const [ttsProvider, setTtsProvider] = useState<TTSEngineId>(
    () => (loadStoredSettings()?.ttsProvider as TTSEngineId) || 'auto'
  );
  const [isModalOpen, setIsModalOpen] = useState(false);

  const refreshVoices = useCallback(async () => {
    const list = await getTTSVoices();
    if (Array.isArray(list) && list.length > 0) {
      setVoices(list);
    }
  }, []);

  useEffect(() => {
    void refreshVoices();
  }, [refreshVoices]);

  useEffect(() => {
    if (isModalOpen) {
      void refreshVoices();
    }
  }, [isModalOpen, refreshVoices]);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (s?.selectedVoice) setSelectedVoice(s.selectedVoice);
      if (s?.ttsProvider) setTtsProvider(s.ttsProvider as TTSEngineId);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  const currentVoice =
    voices.find((v) => v.id === selectedVoice) ||
    voices[0] ||
    FALLBACK_VOICES[0];
  const displayName = compactVoiceName(currentVoice.name || currentVoice.id);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsModalOpen(true)}
        title="Choose & preview voice"
        className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer select-none ${
          isModalOpen ? 'bg-[#F4EFEA] text-[#18181B] dark:bg-[#2A2A2A] dark:text-[#ECECEC]' : ''
        }`}
      >
        <Speech className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
        <span className="truncate max-w-[120px]">{displayName}</span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 shrink-0 ${
            isModalOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
          }`}
        />
      </button>

      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <VoicePickerModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            voices={voices}
            selectedVoiceId={selectedVoice}
            selectedEngine={ttsProvider}
            onSelectEngine={(nextEngine) => {
              setTtsProvider(nextEngine);
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, ttsProvider: nextEngine });
            }}
            onSelectVoice={(nextVoice) => {
              setSelectedVoice(nextVoice);
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, selectedVoice: nextVoice });
            }}
            onOpenLocalModels={() => {
              setIsModalOpen(false);
              openSettingsSection('downloads');
            }}
            onOpenSettings={() => {
              setIsModalOpen(false);
              openSettingsSection('voice');
            }}
          />,
          document.body
        )}
    </>
  );
};
