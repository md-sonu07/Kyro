import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Send,
  Zap,
  Volume2,
  Globe,
  Folder,
  Sliders,
  BotMessageSquare,
  Sparkles,
  X
} from 'lucide-react';
import { Button } from './ui';
import { executeCommand, transcribeAudio } from '../services/api';
import { CommandResult, ChatMessage, ChatSession } from '../types';

interface VoicePopupProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProvider: string;
  onSaveSession?: (session: ChatSession) => void;
}

export const VoicePopup: React.FC<VoicePopupProps> = ({
  isOpen,
  onClose,
  selectedProvider,
  onSaveSession,
}) => {
  const [input, setInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [loading, setLoading] = useState(false);
  const [lastResult, setLastResult] = useState<CommandResult | null>(null);
  const [voiceSpeechEnabled, setVoiceSpeechEnabled] = useState(true);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const isListeningRef = useRef(false);
  const loadingRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Focus input when opened
  useEffect(() => {
    isOpenRef.current = isOpen;
    if (isOpen) {
      setSpeechError(null);
      setTimeout(() => inputRef.current?.focus(), 50);
    } else {
      isListeningRef.current = false;
      setIsListening(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
    }
  }, [isOpen]);

  const speakReply = (text: string) => {
    if (!voiceSpeechEnabled || !window.speechSynthesis) return;
    window.speechSynthesis.cancel(); // Stop ongoing speech
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.05;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  };

  const handleRunCommand = async (cmdText?: string) => {
    const text = (cmdText !== undefined ? cmdText : input).trim();
    if (!text || loadingRef.current) return;

    isListeningRef.current = false;
    setIsListening(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }

    setLoading(true);
    try {
      const res = await executeCommand(text, selectedProvider);
      setLastResult(res);
      setInput('');

      // Speak the voice response
      if (res.voice_response) {
        speakReply(res.voice_response);
      }

      // Save to chat session history
      if (onSaveSession) {
        const userMsg: ChatMessage = {
          id: `u-${Date.now()}`,
          role: 'user',
          content: text,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        const assistantMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.text_response,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          provider: selectedProvider,
          intentType: res.intent_type,
          actionExecuted: res.action_executed,
          executionTimeMs: res.execution_time_ms,
        };
        const title = text.length > 38 ? text.slice(0, 38) + '...' : text;
        const desc = res.text_response.slice(0, 50) + (res.text_response.length > 50 ? '...' : '');

        onSaveSession({
          id: `v-${Date.now()}`,
          title: `🎤 ${title}`,
          desc: desc || 'Voice assistant command',
          messages: [userMsg, assistantMsg],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          provider: selectedProvider,
          mode: 'voice',
        });
      }
    } catch (err: any) {
      setLastResult({
        success: false,
        intent_type: 'UNKNOWN',
        voice_response: `Error: ${err.message}`,
        text_response: `Failed to execute command: ${err.message}`,
        execution_time_ms: 0,
        stream_needed: false,
      });
    } finally {
      setLoading(false);
    }
  };

  const toggleListening = async () => {
    if (isListening) {
      // User clicked to stop and transcribe
      setIsListening(false);
      isListeningRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      return;
    }

    try {
      setSpeechError(null);
      setInput('Listening to your voice...');
      audioChunksRef.current = [];

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        audioChunksRef.current = [];
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }

        if (!isOpenRef.current) return;
        if (audioBlob.size > 500) {
          try {
            setInput('Transcribing speech...');
            setLoading(true);
            const { text } = await transcribeAudio(audioBlob);
            if (!isOpenRef.current) return;
            setLoading(false);
            if (text && text.trim()) {
              setInput(text.trim());
              handleRunCommand(text.trim());
            } else {
              setInput('');
              setSpeechError('No speech detected. Please speak clearly or type.');
            }
          } catch (err: any) {
            setLoading(false);
            setInput('');
            setSpeechError('Transcription failed. Please check backend or type command.');
          }
        } else {
          setInput('');
        }
      };

      recorder.start(100);
      mediaRecorderRef.current = recorder;
      setIsListening(true);
      isListeningRef.current = true;
    } catch (err: any) {
      setIsListening(false);
      isListeningRef.current = false;
      setSpeechError('Microphone permission denied or not available.');
    }
  };

  if (!isOpen) return null;

  const quickShortcuts = [
    { label: "open chrome", icon: Globe },
    { label: "open vscode", icon: Folder },
    { label: "open spotify", icon: Sliders },
    { label: "search for React 19 features", icon: Globe },
    { label: "mute", icon: Volume2 },
    { label: "what is artificial intelligence?", icon: BotMessageSquare },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/40 backdrop-blur-md animate-fadeIn select-none font-sans">
      {/* Click outside to close */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Floating Spotlight Card */}
      <div className="relative w-full max-w-xl mx-4 rounded-2xl bg-[#FAF7F2] dark:bg-[#1C1C1C] border border-[#EAE4DB] dark:border-[#2E2E2E] p-5 shadow-2xl space-y-4 z-10 animate-slideDown">

        {/* Top Header Controls */}
        <div className="flex items-center justify-between border-b border-[#EBE5DC] pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#18181B] to-[#27272A] border border-[#3F3F46] flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-[#F59E0B]" />
            </div>
            <span className="font-bold text-sm text-[#18181B]">
              Kyro Fast Assistant
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#D97706] border border-[#EBE3D7] font-mono font-semibold">
              VOICE & COMMANDS
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant={voiceSpeechEnabled ? 'amber' : 'secondary'}
              size="xs"
              onClick={() => setVoiceSpeechEnabled(!voiceSpeechEnabled)}
              title={voiceSpeechEnabled ? "Voice Output Enabled" : "Voice Output Muted"}
              className="!p-1.5"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onClose}
              className="!p-1.5 text-[#71717A] hover:text-[#18181B]"
            >
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* Search & Voice Input Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleRunCommand();
          }}
          className="relative flex items-center gap-2 bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] focus-within:border-[#D97706] focus-within:ring-2 focus-within:ring-[#D97706]/20 rounded-xl px-3 py-2 transition-all"
        >
          {/* Push-to-Talk Mic Button */}
          <Button
            type="button"
            variant={isListening ? 'danger' : 'secondary'}
            size="sm"
            onClick={toggleListening}
            className={`!p-2 !rounded-lg ${isListening ? 'animate-pulse' : ''}`}
            title={isListening ? 'Stop listening' : 'Start voice recognition'}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </Button>

          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={isListening ? "Listening... Speak your command..." : "Say or type: 'open chrome', 'search for...', 'brightness 80%'"}
            className="flex-1 bg-transparent text-xs sm:text-sm text-[#18181B] placeholder-[#A1A1AA] focus:outline-none font-sans"
          />

          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!input.trim() || loading}
            loading={loading}
            className="!p-2 !rounded-lg"
          >
            <Send className="w-3.5 h-3.5" />
          </Button>
        </form>

        {/* Speech Recognition Error Notice */}
        {speechError && (
          <div className="flex items-center justify-between text-xs text-[#B45309] bg-[#FEF3C7] border border-[#FDE68A] rounded-xl px-3 py-2 animate-fadeIn font-sans">
            <span>{speechError}</span>
            <button
              type="button"
              onClick={() => setSpeechError(null)}
              className="text-[#92400E] hover:text-[#78350F] font-bold ml-2 text-sm leading-none cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* Listening Waveform Animation */}
        {isListening && (
          <div className="flex items-center justify-center gap-1.5 py-2">
            {[12, 24, 16, 32, 20, 28, 14, 22].map((height, i) => (
              <span
                key={i}
                style={{ height: `${height}px` }}
                className="w-1 bg-[#D97706] rounded-full animate-pulse"
              />
            ))}
            <span className="text-xs text-[#D97706] font-mono ml-2">Live Listening...</span>
          </div>
        )}

        {/* Fast Command Feedback Result */}
        {lastResult && (
          <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EAE4DB] space-y-2 animate-fadeIn text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${lastResult.intent_type === 'OPEN_APP' ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20' :
                  lastResult.intent_type === 'SEARCH_WEB' ? 'bg-blue-500/10 text-blue-600 border border-blue-500/20' :
                    lastResult.intent_type === 'GREETING' ? 'bg-[#FEF3C7] text-[#D97706] border border-[#FDE68A]' :
                      'bg-purple-500/10 text-purple-600 border border-purple-500/20'
                  }`}>
                  {lastResult.intent_type}
                </span>
                {lastResult.action_executed && (
                  <span className="text-[#71717A] font-mono text-[11px]">
                    ↳ {lastResult.action_executed}
                  </span>
                )}
              </div>
              <span className="text-[#71717A] font-mono text-[10px] flex items-center gap-1">
                <Zap className="w-3 h-3 text-[#D97706]" /> {lastResult.execution_time_ms}ms
              </span>
            </div>

            <p className="text-[#18181B] text-xs leading-relaxed font-sans pt-1">
              {lastResult.text_response}
            </p>
          </div>
        )}

        {/* Quick Command Suggestions */}
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-bold text-[#71717A] uppercase tracking-wider">
            Quick Actions
          </div>
          <div className="flex flex-wrap gap-1.5">
            {quickShortcuts.map((sc, idx) => (
              <Button
                key={idx}
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  setInput(sc.label);
                  handleRunCommand(sc.label);
                }}
                className="!font-mono !text-xs !bg-[#FFFFFF] hover:!bg-[#FAF7F2] !border-[#EAE4DB] !text-[#18181B] !rounded-lg"
                icon={<sc.icon className="w-3 h-3 text-[#D97706]" />}
              >
                {sc.label}
              </Button>
            ))}
          </div>
        </div>

        {/* Footer Shortcut Tip */}
        <div className="text-center text-[11px] text-[#A1A1AA] font-mono pt-1">
          Press <kbd className="px-1.5 py-0.5 rounded bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#71717A] text-[10px] font-semibold">Esc</kbd> to close • Click Mic for Push-to-Talk
        </div>
      </div>
    </div>
  );
};
