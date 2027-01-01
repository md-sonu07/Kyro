import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { TTSVoiceInfo } from '../services/api';
import {
  VoicePickerModal,
  TTSEngineId,
  getVoiceAvatarGradient,
  getVoiceInitials,
} from './VoicePickerModal';

interface VoiceDropdownProps {
  voices: TTSVoiceInfo[];
  selectedVoiceId: string;
  onSelectVoice: (voiceId: string) => void;
  selectedEngine?: TTSEngineId;
  onSelectEngine?: (engine: TTSEngineId) => void;
}

function getCompactVoiceName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || name;
}

export const VoiceDropdown: React.FC<VoiceDropdownProps> = ({
  voices,
  selectedVoiceId,
  onSelectVoice,
  selectedEngine,
  onSelectEngine,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const selectedVoice = voices.find((v) => v.id === selectedVoiceId) ||
    voices[0] || {
      id: 'en-US-JennyNeural',
      name: 'Jenny',
    };

  const avatarGradient = getVoiceAvatarGradient(selectedVoice.id);
  const initials = getVoiceInitials(selectedVoice.name || selectedVoice.id);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsModalOpen(true)}
        title="Choose & preview voice"
        className="flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full text-xs font-medium text-[#52525B] hover:text-[#18181B] bg-[#FAF7F2] hover:bg-[#F4EFEA] border border-[#EAE4DB] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] dark:border-[#2E2E2E] dark:text-[#D4D4D4] dark:hover:text-[#ECECEC] transition-colors cursor-pointer select-none"
      >
        <span
          className={`w-5 h-5 rounded-full bg-gradient-to-br ${avatarGradient} text-white text-[9px] font-bold flex items-center justify-center shrink-0`}
        >
          {initials}
        </span>
        <span className="truncate max-w-[110px]">
          {getCompactVoiceName(selectedVoice.name || selectedVoice.id)}
        </span>
        <ChevronDown className="w-3 h-3 text-[#8E887F] shrink-0" />
      </button>

      <VoicePickerModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        voices={voices}
        selectedVoiceId={selectedVoiceId}
        onSelectVoice={onSelectVoice}
        selectedEngine={selectedEngine}
        onSelectEngine={onSelectEngine}
      />
    </>
  );
};
