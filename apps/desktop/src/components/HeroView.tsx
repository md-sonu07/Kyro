import React from 'react';
import { AudioLines } from 'lucide-react';
import { VoiceEngineSnapshot } from './VoiceAssistantView';

interface HeroViewProps {
  userName: string;
  voiceSnapshot?: VoiceEngineSnapshot;
  onSelectPrompt: (text: string) => void;
  onStartVoice?: () => void;
}

const STARTER_PROMPTS = [
  'Open Chrome',
  'Battery status',
  'Toggle dark mode',
  'Take a screenshot',
];

export const HeroView: React.FC<HeroViewProps> = ({
  userName,
  voiceSnapshot,
  onSelectPrompt,
  onStartVoice,
}) => {
  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  };

  const isListening = Boolean(voiceSnapshot?.isListening && !voiceSnapshot?.micError);
  const wakeWord = voiceSnapshot?.wakeWord || 'Hey Kyro';

  return (
    <div className="min-h-full flex flex-col items-center justify-center px-6 py-10 max-w-[780px] mx-auto w-full space-y-6 select-none font-sans">
      {/* Clean Minimal Emblem + Greeting */}
      <div className="flex flex-col items-center text-center space-y-3.5">
        <span className="w-9 h-9 rounded-xl bg-[#18181B] dark:bg-[#ECECEC] text-white dark:text-[#171717] flex items-center justify-center">
          <svg
            viewBox="0 0 16 16"
            className="w-5 h-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4.2 3v10" />
            <path d="M11.6 3.5L5.2 8.2l6.4 4.8" />
            <path d="M9.8 3.2h2.6v2.6" />
          </svg>
        </span>

        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold tracking-tight text-[#18181B] dark:text-[#ECECEC]">
            {getGreeting()}, {userName}
          </h1>
          <p className="inline-flex items-center justify-center gap-1.5 text-[13px] text-[#71717A] dark:text-[#8A8A8A]">
            {isListening ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                <span>
                  {voiceSnapshot?.listenMode === 'ptt'
                    ? 'Tap Record below or type a message'
                    : `Say "${wakeWord}" or type below`}
                </span>
              </>
            ) : (
              <span>Type a message or click Live Voice to talk</span>
            )}
          </p>
        </div>
      </div>

      {/* Understated Starter Chips */}
      <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl">
        {STARTER_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onSelectPrompt(prompt)}
            className="px-3.5 py-1.5 rounded-full bg-[#FFFFFF]/85 hover:bg-[#FFFFFF] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] border border-[#EAE4DB] dark:border-[#2E2E2E] hover:border-[#CFC6B8] dark:hover:border-[#3F3F46] text-xs font-medium text-[#52525B] dark:text-[#A3A3A3] hover:text-[#18181B] dark:hover:text-[#ECECEC] transition-colors cursor-pointer"
          >
            {prompt}
          </button>
        ))}

        {!isListening && onStartVoice && (
          <button
            type="button"
            onClick={onStartVoice}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#ECECEC] dark:hover:bg-white text-white dark:text-[#171717] text-xs font-medium transition-colors cursor-pointer"
          >
            <AudioLines className="w-3.5 h-3.5" />
            <span>Talk hands-free</span>
          </button>
        )}
      </div>
    </div>
  );
};
