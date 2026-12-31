import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowUp,
  Globe,
  Loader2,
  Mic,
  Square,
} from 'lucide-react';
import { ModelDropdown } from './ModelDropdown';
import { loadStoredSettings, SETTINGS_UPDATED_EVENT, transcribeAudio } from '../services/api';
import { ProviderInfo } from '../types';

interface HeroViewProps {
  onSendMessage: (text: string) => void;
  selectedProvider: string;
  setSelectedProvider: (provider: string) => void;
  providers: ProviderInfo[];
}

export const HeroView: React.FC<HeroViewProps> = ({
  onSendMessage,
  selectedProvider,
  setSelectedProvider,
  providers: _providers,
}) => {
  const [input, setInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>(() => loadStoredSettings()?.userName || 'Danish');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    const sync = () => setUserName(loadStoredSettings()?.userName || 'Danish');
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  const stopMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      stopMicStream();
    };
  }, [stopMicStream]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  };

  const toggleVoice = async () => {
    setMicError(null);
    if (isListening) {
      setIsListening(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      return;
    }

    if (isTranscribing || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone not available.');
      return;
    }

    try {
      audioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        audioChunksRef.current = [];
        stopMicStream();
        if (!mountedRef.current) return;
        if (blob.size < 400) return;

        setIsTranscribing(true);
        try {
          const { text } = await transcribeAudio(blob);
          if (!mountedRef.current) return;
          if (text && text.trim()) {
            const clean = text.trim();
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
            textareaRef.current?.focus();
          } else {
            setMicError('No speech detected.');
          }
        } catch {
          if (mountedRef.current) setMicError('Transcription failed.');
        } finally {
          if (mountedRef.current) setIsTranscribing(false);
        }
      };

      recorder.start(100);
      mediaRecorderRef.current = recorder;
      setIsListening(true);
    } catch {
      stopMicStream();
      setIsListening(false);
      setMicError('Microphone permission denied.');
    }
  };

  const handleSearchPrefix = () => {
    setInput((prev) => {
      const trimmed = prev.trimStart();
      if (/^search\s+/i.test(trimmed)) return prev;
      return trimmed ? `search ${trimmed}` : 'search ';
    });
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (input.trim()) {
        onSendMessage(input.trim());
      }
    }
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 max-w-3xl mx-auto w-full space-y-7 select-none font-sans">
      {/* Hero Headline */}
      <div className="text-center space-y-2.5">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFFFFF]/80 border border-[#EAE4DB] text-[11px] font-semibold text-[#71717A] shadow-sm">
          Local-first Desktop Agent · Voice & Commands Ready
        </span>
        <h1 className="text-4xl md:text-5xl font-bold tracking-tight text-[#18181B] text-center">
          {getGreeting()}, {userName}
        </h1>
      </div>

      {/* Main Composer Card */}
      <div className="w-full space-y-1.5">
        {micError && (
          <div className="text-[11px] font-mono text-[#B91C1C] px-2">{micError}</div>
        )}
        <div className="w-full bg-[#FFFFFF] rounded-[22px] border border-[#E5DFD5] focus-within:border-[#D6CEC2] shadow-sm px-4 pt-3.5 pb-2.5 space-y-2.5 transition-colors">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isListening
                ? 'Recording... click stop when done'
                : isTranscribing
                  ? 'Transcribing speech...'
                  : 'How can I help you today?'
            }
            rows={2}
            className="w-full bg-transparent resize-none text-[14px] leading-relaxed text-[#18181B] placeholder-[#A1A1AA] focus:outline-none font-sans max-h-40"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 text-[#71717A]">
              <button
                type="button"
                onClick={handleSearchPrefix}
                title="Search Web"
                className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] transition-colors cursor-pointer"
              >
                <Globe className="w-4 h-4" />
              </button>

              {(isListening || isTranscribing) && (
                <span className="text-[11px] font-mono text-[#D97706] pl-1">
                  {isListening ? 'Recording...' : 'Transcribing...'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <ModelDropdown
                selectedProvider={selectedProvider}
                onSelectProvider={setSelectedProvider}
                direction="up"
                variant="ghost"
              />

              <button
                type="button"
                onClick={toggleVoice}
                disabled={isTranscribing}
                title={
                  isTranscribing
                    ? 'Transcribing...'
                    : isListening
                      ? 'Stop recording'
                      : 'Record voice message'
                }
                className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                  isListening
                    ? 'bg-[#FEE2E2] text-[#DC2626] animate-pulse'
                    : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA]'
                }`}
              >
                {isTranscribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isListening ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (input.trim()) onSendMessage(input.trim());
                }}
                disabled={!input.trim()}
                title="Send message"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                  input.trim()
                    ? 'bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer'
                    : 'bg-[#EBE5DC] text-[#A1A1AA] dark:bg-[#2F2F2F] dark:text-[#6E6E6E] cursor-not-allowed'
                }`}
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Starter Actions */}
      <div className="flex flex-wrap items-center justify-center gap-2 max-w-2xl">
        {[
          'Open Chrome',
          'Battery status',
          'Toggle dark mode',
          'Set brightness to 70%',
          'Take a screenshot',
        ].map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onSendMessage(prompt)}
            className="px-3.5 py-1.5 rounded-lg bg-[#FFFFFF]/85 hover:bg-[#FFFFFF] border border-[#EAE4DB] hover:border-[#D97706]/50 text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors cursor-pointer"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
};
