import React, { useEffect, useState } from 'react';
import { AudioLines, ChevronDown, Mic, MicOff, Square, Volume2, VolumeX } from 'lucide-react';
import { VOICE_AUDIO_LEVEL_EVENT, VoiceEngineSnapshot } from './VoiceAssistantView';
import { Tooltip } from './ui/Tooltip';

function useVoiceAudioLevel(enabled: boolean): number {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setLevel(0);
      return;
    }
    const handler = (e: Event) => {
      const next = (e as CustomEvent<number>).detail;
      if (typeof next === 'number' && Number.isFinite(next)) {
        setLevel(next);
      }
    };
    window.addEventListener(VOICE_AUDIO_LEVEL_EVENT, handler);
    return () => window.removeEventListener(VOICE_AUDIO_LEVEL_EVENT, handler);
  }, [enabled]);

  return level;
}

const LiveWaveBars: React.FC<{ snapshot: VoiceEngineSnapshot; barClass: string }> = ({
  snapshot,
  barClass,
}) => {
  const isWorking = snapshot.isTranscribing || snapshot.isProcessing;
  const active =
    !snapshot.micError &&
    (snapshot.isSpeaking || snapshot.isRecording || snapshot.isListening || isWorking);
  const audioLevel = useVoiceAudioLevel(active);

  return (
    <div className="flex items-center gap-[2px] h-3.5" aria-hidden="true">
      {[0.48, 0.85, 1.0, 0.78, 0.45].map((factor, idx) => {
        const height = !active
          ? 3
          : snapshot.isSpeaking
            ? 6 + factor * 8
            : snapshot.isRecording
              ? 5 + factor * 6 + audioLevel * 7
              : isWorking
                ? 5 + factor * 6
                : 4 + factor * 4 + audioLevel * 8;
        return (
          <span
            key={idx}
            className={`w-[2px] rounded-full transition-all duration-100 ${barClass} ${
              active && (snapshot.isSpeaking || isWorking) ? 'kyro-wave-bar' : ''
            }`}
            style={{
              height: `${Math.max(3, Math.min(14, Math.round(height)))}px`,
              opacity: active ? 0.94 : 0.42,
              animationDelay: active && (snapshot.isSpeaking || isWorking) ? `${idx * 0.12}s` : undefined,
              animationDuration: snapshot.isSpeaking ? '0.62s' : '0.92s',
            }}
          />
        );
      })}
    </div>
  );
};

export const ComposerVoiceWaveIcon: React.FC<{ snapshot?: VoiceEngineSnapshot }> = ({
  snapshot,
}) => {
  const isWorking = Boolean(snapshot && (snapshot.isTranscribing || snapshot.isProcessing));
  const active = Boolean(
    snapshot &&
      !snapshot.micError &&
      (snapshot.isSpeaking || snapshot.isRecording || snapshot.isListening || isWorking)
  );
  const audioLevel = useVoiceAudioLevel(active);

  if (!snapshot || !active) {
    return <AudioLines className="w-4 h-4" />;
  }

  return (
    <span className="inline-flex items-center gap-[2px] h-4" aria-hidden="true">
      {[0.5, 0.95, 0.75, 0.45].map((factor, idx) => {
        const height = snapshot.isSpeaking
          ? 6 + factor * 8
          : snapshot.isRecording
            ? 6 + factor * 6 + audioLevel * 6
            : isWorking
              ? 5 + factor * 6
              : 4 + factor * 4 + audioLevel * 8;
        return (
          <span
            key={idx}
            className={`w-[2px] rounded-full bg-current transition-all duration-100 ${
              snapshot.isSpeaking || isWorking ? 'kyro-wave-bar' : ''
            }`}
            style={{
              height: `${Math.max(4, Math.min(15, Math.round(height)))}px`,
              animationDelay: snapshot.isSpeaking || isWorking ? `${idx * 0.12}s` : undefined,
              animationDuration: snapshot.isSpeaking ? '0.62s' : '0.92s',
            }}
          />
        );
      })}
    </span>
  );
};

interface InlineVoiceDockProps {
  snapshot: VoiceEngineSnapshot;
  onPrimaryAction: () => void;
  onToggleMic: () => void;
  onStopSpeaking: () => void;
  onToggleSpeechOutput: () => void;
  onCollapse: () => void;
  extraAction?: React.ReactNode;
  muteShortcut?: string;
  speakerShortcut?: string;
  assistantShortcut?: string;
}

export const InlineVoiceDock: React.FC<InlineVoiceDockProps> = ({
  snapshot,
  onPrimaryAction,
  onToggleMic,
  onStopSpeaking,
  onToggleSpeechOutput,
  onCollapse,
  extraAction,
  muteShortcut,
  speakerShortcut,
  assistantShortcut,
}) => {
  const isBusy = snapshot.isSpeaking || snapshot.isProcessing || snapshot.isTranscribing;

  const dotClass = snapshot.micError
    ? 'bg-[#EF4444]'
    : snapshot.isRecording
      ? 'bg-[#EF4444] animate-pulse'
      : isBusy
        ? 'bg-[#2563EB] dark:bg-[#60A5FA] animate-pulse'
        : snapshot.isAwake
          ? 'bg-[#D97706] animate-pulse'
          : snapshot.isListening
            ? 'bg-[#10B981]'
            : 'bg-[#A1A1AA] dark:bg-[#71717A]';

  const orbClass = snapshot.micError
    ? 'bg-[#71717A] text-white'
    : snapshot.isRecording
      ? 'bg-[#DC2626] text-white'
      : isBusy
        ? 'bg-[#2563EB] dark:bg-[#3B82F6] text-white'
        : snapshot.isListening
          ? 'bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717]'
          : 'bg-[#71717A] text-white dark:bg-[#3F3F46] dark:text-[#D4D4D4]';

  const barClass =
    snapshot.isListening && !snapshot.micError && !snapshot.isRecording && !isBusy
      ? 'bg-white dark:bg-[#171717]'
      : 'bg-white';

  const ringClass = snapshot.isRecording
    ? 'border-[#EF4444]/55 kyro-ring-pulse-fast'
    : isBusy
      ? 'border-[#2563EB]/50 kyro-ring-pulse-fast'
      : snapshot.isAwake
        ? 'border-[#D97706]/50 kyro-ring-pulse'
        : snapshot.isListening && !snapshot.micError
          ? 'border-[#10B981]/35 kyro-ring-pulse'
          : 'border-transparent';

  const secondaryHint =
    snapshot.micError ||
    snapshot.statusNote ||
    (!snapshot.isListening
      ? snapshot.listenMode === 'ptt'
        ? 'Tap Record to speak'
        : `Muted · tap Unmute to listen`
      : snapshot.listenMode === 'ptt'
        ? 'Tap Record to speak'
        : snapshot.listenMode === 'wakeword'
          ? `Say "${snapshot.wakeWord}"`
          : 'Speak naturally');

  const orbTitle = snapshot.isSpeaking
    ? 'Stop speaking'
    : snapshot.listenMode === 'ptt'
      ? snapshot.isRecording
        ? 'Stop & send'
        : 'Start recording'
      : snapshot.isListening
        ? 'Mute mic'
        : 'Unmute mic';

  return (
    <div className="rounded-t-[23px] px-4 py-2.5 bg-[#FAF7F2]/85 dark:bg-[#191919] border-b border-[#EFEAE2] dark:border-[#2A2A2A] flex items-center justify-between gap-3 select-none">
      {/* Left: Mini Reactive Orb + Status & Live Caption */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <Tooltip label={orbTitle} shortcut={muteShortcut} align="left">
          <button
            type="button"
            onClick={onPrimaryAction}
            aria-label={orbTitle}
            className={`relative w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${orbClass}`}
          >
            <span
              className={`absolute -inset-[3px] rounded-full border pointer-events-none ${ringClass}`}
            />
            <LiveWaveBars snapshot={snapshot} barClass={barClass} />
          </button>
        </Tooltip>

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
            <span className="text-[11.5px] font-semibold text-[#18181B] dark:text-[#ECECEC] shrink-0">
              {snapshot.label}
            </span>
            <span className="text-[11px] text-[#8E887F] dark:text-[#7A7A7A] truncate">
              · {secondaryHint}
            </span>
          </div>

          {snapshot.caption && (
            <p className="text-[12.5px] leading-snug text-[#27272A] dark:text-[#E4E4E7] line-clamp-2 select-text">
              {snapshot.caption}
            </p>
          )}
        </div>
      </div>

      {/* Right: Compact Inline Voice Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {extraAction}
        {snapshot.isSpeaking ? (
          <button
            type="button"
            onClick={onStopSpeaking}
            title="Stop speaking"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] hover:bg-[#DBEAFE] dark:bg-[#172554]/70 dark:text-[#60A5FA] dark:border-[#1E3A8A] dark:hover:bg-[#1E3A8A]/70 transition-colors cursor-pointer"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>Stop</span>
          </button>
        ) : snapshot.listenMode === 'ptt' ? (
          <button
            type="button"
            onClick={onPrimaryAction}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
              snapshot.isRecording
                ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA] hover:bg-[#FEE2E2] dark:bg-[#2A1414] dark:text-[#F87171] dark:border-[#522222]'
                : 'bg-[#18181B] text-white border-[#18181B] hover:bg-[#27272A] dark:bg-[#ECECEC] dark:text-[#171717] dark:border-[#ECECEC] dark:hover:bg-white'
            }`}
          >
            {snapshot.isRecording ? (
              <>
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop & Send</span>
              </>
            ) : (
              <>
                <Mic className="w-3 h-3" />
                <span>Record</span>
              </>
            )}
          </button>
        ) : snapshot.isListening ? (
          <Tooltip label="Mute mic" shortcut={muteShortcut}>
            <button
              type="button"
              onClick={onToggleMic}
              aria-label="Mute microphone"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-[#FFFFFF] hover:bg-[#F0EBE3] border-[#E5DFD5] text-[#3F3F46] dark:bg-[#242424] dark:hover:bg-[#2E2E2E] dark:border-[#333333] dark:text-[#D4D4D4] transition-colors cursor-pointer"
            >
              <MicOff className="w-3 h-3" />
              <span>Mute</span>
            </button>
          </Tooltip>
        ) : (
          <Tooltip label="Unmute mic" shortcut={muteShortcut}>
            <button
              type="button"
              onClick={onToggleMic}
              aria-label="Unmute microphone"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-[#18181B] hover:bg-[#27272A] border-[#18181B] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:border-[#ECECEC] dark:text-[#171717] transition-colors cursor-pointer"
            >
              <Mic className="w-3 h-3" />
              <span>Unmute</span>
            </button>
          </Tooltip>
        )}

        <Tooltip
          label={snapshot.voiceSpeechEnabled ? 'Mute speaker' : 'Enable speaker'}
          shortcut={speakerShortcut}
        >
          <button
            type="button"
            onClick={onToggleSpeechOutput}
            aria-label={snapshot.voiceSpeechEnabled ? 'Mute spoken replies' : 'Enable spoken replies'}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              snapshot.voiceSpeechEnabled
                ? 'text-[#18181B] hover:bg-[#EFE9DF] dark:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
                : 'text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
            }`}
          >
            {snapshot.voiceSpeechEnabled ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
          </button>
        </Tooltip>

        <Tooltip label="Hide Voice Dock" shortcut={assistantShortcut} align="right">
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide Live Voice dock"
            className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
};
