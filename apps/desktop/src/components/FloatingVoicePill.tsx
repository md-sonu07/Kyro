import React from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import { LiveVoiceState } from './VoiceAssistantView';

interface FloatingVoicePillProps {
  state: LiveVoiceState;
  standby?: boolean;
  muted: boolean;
  onOpenAssistant: () => void;
  onToggleMute: () => void;
  onStopAndDismiss: () => void;
}

export const FloatingVoicePill: React.FC<FloatingVoicePillProps> = ({
  state,
  standby = false,
  muted,
  onOpenAssistant,
  onToggleMute,
  onStopAndDismiss,
}) => {
  const isRecording = state.phase === 'recording';
  const isBusy =
    state.phase === 'speaking' ||
    state.phase === 'thinking' ||
    state.phase === 'transcribing';

  const accentColor = muted
    ? 'bg-[#EF4444]'
    : standby
      ? 'bg-[#A1A1AA]'
      : isRecording
        ? 'bg-[#EF4444]'
        : isBusy
          ? 'bg-[#F59E0B]'
          : 'bg-[#10B981]';

  const displayLabel =
    muted && !isBusy && !isRecording
      ? 'Muted'
      : state.label || (standby ? 'Say "Hey Kyro"' : 'Listening...');

  const subLabel =
    muted && !isBusy && !isRecording
      ? 'Tap mic to resume'
      : isRecording
        ? 'Listening closely'
        : state.phase === 'speaking'
          ? 'Speaking reply'
          : state.phase === 'thinking'
            ? 'Thinking...'
            : state.phase === 'transcribing'
              ? 'Processing...'
              : standby
                ? 'Voice ready'
                : 'Active';

  return (
    <div
      className="fixed top-[76px] right-0 z-40 flex items-center gap-2 pl-3 pr-2 py-2 rounded-l-2xl bg-[#FFFFFF]/96 dark:bg-[#1C1C1C]/96 border border-r-0 border-[#E6DFD5] dark:border-[#2C2C2C] backdrop-blur-md select-none transition-colors"
    >
      {/* Clickable Live Status & Waveform */}
      <button
        type="button"
        onClick={onOpenAssistant}
        className="flex items-center gap-2.5 pr-1 focus:outline-none cursor-pointer group"
        title="Open Voice Assistant"
      >
        {/* Minimal Waveform Badge */}
        <div
          className={`w-8 h-8 rounded-xl flex items-center justify-center gap-[2px] border transition-colors shrink-0 ${
            muted
              ? 'bg-[#FEF2F2] border-[#FECACA]/70 dark:bg-[#2F1919] dark:border-[#4A2222]'
              : standby
                ? 'bg-[#FAF7F2] border-[#EBE5DC] dark:bg-[#242424] dark:border-[#323232]'
                : isRecording
                  ? 'bg-[#FEF2F2] border-[#FECACA] dark:bg-[#2F1919] dark:border-[#522424]'
                  : isBusy
                    ? 'bg-[#FFFBEB] border-[#FDE68A] dark:bg-[#2D2414] dark:border-[#4D3B1A]'
                    : 'bg-[#ECFDF5] border-[#A7F3D0] dark:bg-[#13261F] dark:border-[#1E4033]'
          }`}
          aria-hidden="true"
        >
          {[0.45, 0.85, 1, 0.65, 0.45].map((factor, idx) => (
            <span
              key={idx}
              className={`w-[2px] rounded-full transition-colors ${
                muted || standby ? `${accentColor} opacity-55` : `kyro-wave-bar ${accentColor}`
              }`}
              style={{
                height:
                  muted || standby
                    ? `${Math.round(5 + factor * 5)}px`
                    : `${Math.round(6 + factor * 10)}px`,
                animationDelay: `${idx * 0.11}s`,
                animationDuration: isRecording || state.phase === 'speaking' ? '0.6s' : '1.05s',
              }}
            />
          ))}
        </div>

        <div className="flex flex-col items-start min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="relative flex h-2 w-2 items-center justify-center shrink-0">
              {!muted && !standby && (
                <span
                  className={`absolute inline-flex h-full w-full rounded-full opacity-70 animate-ping ${accentColor}`}
                />
              )}
              <span className={`relative inline-flex rounded-full h-1.5 w-1.5 ${accentColor}`} />
            </span>
            <span className="text-[11.5px] font-semibold text-[#18181B] dark:text-[#ECECEC] whitespace-nowrap group-hover:text-[#000000] dark:group-hover:text-white transition-colors">
              {displayLabel}
            </span>
          </div>
          <span className="text-[10px] text-[#8E887F] dark:text-[#8A8A8A] whitespace-nowrap mt-0.5">
            {subLabel}
          </span>
        </div>
      </button>

      {/* Subtle Divider */}
      <span className="h-6 w-px bg-[#EBE5DC] dark:bg-[#2E2E2E] shrink-0" aria-hidden="true" />

      {/* Controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleMute();
          }}
          title={muted ? 'Unmute microphone' : 'Mute microphone'}
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            muted
              ? 'bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] dark:bg-[#3A1B1B] dark:text-[#F87171]'
              : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
          }`}
        >
          {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onStopAndDismiss();
          }}
          title="Stop & hide"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
