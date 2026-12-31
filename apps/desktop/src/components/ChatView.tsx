import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowUp,
  CheckCircle2,
  Eye,
  Globe,
  Loader2,
  Mic,
  MousePointer2,
  RefreshCw,
  ShieldCheck,
  Square,
  SquarePen,
} from 'lucide-react';
import { HeroView } from './HeroView';
import { ModelDropdown } from './ModelDropdown';
import { ChatMessageItem } from './ChatMessageItem';
import { parseThinkingContent } from './ThinkingBlock';
import {
  streamChatMessage,
  executeCommand,
  getAIProviders,
  loadStoredSettings,
  SETTINGS_UPDATED_EVENT,
  synthesizeSpeechAudio,
  transcribeAudio,
  ProviderInfo,
} from '../services/api';
import {
  ComputerStatus,
  getComputerStatus,
  hideOverlayCursor,
  moveComputerCursor,
  openPrivacySettings,
  runComputerControl,
  stopComputerControl,
} from '../services/computer';
import { ChatMessage, ChatSession } from '../types';

interface ChatViewProps {
  onOpenVoicePopup?: () => void;
  activeSession?: ChatSession | null;
  onSaveSession: (session: ChatSession) => void;
  onNewChat: () => void;
  computerMode?: boolean;
  onToggleComputerMode?: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  onOpenVoicePopup,
  activeSession,
  onSaveSession,
  onNewChat,
  computerMode: controlledComputerMode,
  onToggleComputerMode,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(activeSession?.messages || []);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>(
    activeSession?.provider || loadStoredSettings()?.activeProvider || 'gemini'
  );
  const [userName, setUserName] = useState<string>(() => loadStoredSettings()?.userName || 'Danish');
  const [sessionId, setSessionId] = useState<string>(activeSession?.id || `s-${Date.now()}`);
  const [localComputerMode, setLocalComputerMode] = useState(false);
  const computerMode =
    controlledComputerMode !== undefined ? controlledComputerMode : localComputerMode;
  const [computerRunning, setComputerRunning] = useState(false);
  const [computerStatus, setComputerStatus] = useState<ComputerStatus | null>(null);
  const computerAbortRef = useRef<AbortController | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const mountedRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      setUserName(s?.userName || 'Danish');
      if (!activeSession && s?.activeProvider) {
        setSelectedProvider(s.activeProvider);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, [activeSession]);

  useEffect(() => {
    if (activeSession) {
      setMessages(activeSession.messages || []);
      setSelectedProvider(activeSession.provider || 'ollama');
      setSessionId(activeSession.id);
    } else {
      setMessages([]);
      setSessionId(`s-${Date.now()}`);
    }
  }, [activeSession]);

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  const stopMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribeStop = (window as any).electronAPI?.on?.('kyro:computer-stop', () => {
      computerAbortRef.current?.abort();
      void stopComputerControl();
      setComputerRunning(false);
    });
    return () => {
      mountedRef.current = false;
      unsubscribeStop?.();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      stopMicStream();
      stopSpeaking();
    };
  }, [stopMicStream, stopSpeaking]);

  useEffect(() => {
    if (!computerMode) return;
    void getComputerStatus().then((status) => {
      if (mountedRef.current) setComputerStatus(status);
    });
  }, [computerMode]);

  const toggleComputerMode = async () => {
    const next = !computerMode;
    if (onToggleComputerMode) {
      onToggleComputerMode();
    } else {
      setLocalComputerMode(next);
    }
    if (next) {
      const status = await getComputerStatus();
      if (mountedRef.current) setComputerStatus(status);
    }
  };

  const handleStopComputer = async () => {
    computerAbortRef.current?.abort();
    await stopComputerControl();
    setComputerRunning(false);
    setIsStreaming(false);
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  // Load available AI providers
  useEffect(() => {
    const refreshProviders = () => {
      getAIProviders()
        .then((data) => {
          setProviders(data);
          const available = data.find((p) => p.available);
          if (available && selectedProvider === 'mock') {
            setSelectedProvider(available.name);
          }
        })
        .catch(() => {});
    };

    refreshProviders();
    const interval = setInterval(refreshProviders, 10000);
    return () => clearInterval(interval);
  }, [selectedProvider]);

  const handleSpeakMessage = async (msgId: string, rawText: string) => {
    if (speakingMsgId === msgId) {
      stopSpeaking();
      return;
    }
    stopSpeaking();

    const parsed = parseThinkingContent(rawText);
    const spoken = (parsed.answer || rawText)
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/[*#`_~>]/g, '')
      .trim();
    if (!spoken) return;

    setSpeakingMsgId(msgId);
    const fallbackBrowserSpeak = () => {
      if (typeof window === 'undefined' || !window.speechSynthesis) {
        if (mountedRef.current) setSpeakingMsgId(null);
        return;
      }
      const settings = loadStoredSettings();
      const u = new SpeechSynthesisUtterance(spoken.slice(0, 400));
      u.rate = typeof settings?.speechSpeed === 'number' ? settings.speechSpeed : 1.05;
      u.pitch = typeof settings?.speechPitch === 'number' ? settings.speechPitch : 1.0;
      u.onend = () => mountedRef.current && setSpeakingMsgId(null);
      u.onerror = () => mountedRef.current && setSpeakingMsgId(null);
      window.speechSynthesis.speak(u);
    };

    try {
      const blob = await synthesizeSpeechAudio(spoken.slice(0, 600));
      if (!mountedRef.current) return;
      if (blob && blob.size > 0) {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        const speed = loadStoredSettings()?.speechSpeed;
        if (typeof speed === 'number') audio.playbackRate = speed;
        audioRef.current = audio;
        audioUrlRef.current = url;
        audio.onended = () => mountedRef.current && stopSpeaking();
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
          audioRef.current = null;
          fallbackBrowserSpeak();
        };
        await audio.play();
      } else {
        fallbackBrowserSpeak();
      }
    } catch {
      fallbackBrowserSpeak();
    }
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

  const handleSend = async (textToSend?: string, baseMessages?: ChatMessage[]) => {
    const text = (textToSend ?? input).trim();
    if (!text || isStreaming) return;

    stopSpeaking();
    setMicError(null);

    const priorMessages = baseMessages ?? messages;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const assistantMsgId = `a-${Date.now() + 1}`;
    const assistantMsgPlaceholder: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      provider: selectedProvider,
    };

    const nextMessages = [...priorMessages, userMsg, assistantMsgPlaceholder];
    setMessages(nextMessages);
    setInput('');
    setIsStreaming(true);

    // Computer-use autonomous loop when Computer Control mode is toggled ON
    if (computerMode) {
      setComputerRunning(true);
      const controller = new AbortController();
      computerAbortRef.current = controller;
      const stepLines: string[] = [];
      let finalStatus = '';

      try {
        await runComputerControl(
          text,
          (evt) => {
            if (evt.event === 'step') {
              const mark = evt.ok ? '✓' : '✗';
              stepLines.push(`${mark} Step ${evt.step}: ${evt.summary || evt.action}`);
            } else if (evt.event === 'done') {
              finalStatus = evt.summary || 'Done.';
            } else if (evt.event === 'interrupted') {
              finalStatus = 'Stopped by user.';
            } else if (evt.event === 'error') {
              finalStatus = `Blocked: ${evt.message || 'Unknown error'}`;
              if (evt.needs_permission) {
                void getComputerStatus().then((s) => {
                  if (mountedRef.current) setComputerStatus(s);
                });
              }
            }
            const combined = [
              stepLines.length > 0 ? stepLines.map((l) => `- ${l}`).join('\n') : '',
              finalStatus ? `\n**${finalStatus}**` : '',
            ]
              .filter(Boolean)
              .join('\n');

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: combined || 'Observing screen...',
                      intentType: 'SYSTEM_COMMAND',
                      actionExecuted: 'computer_control',
                    }
                  : m
              )
            );
          },
          controller.signal
        );
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          finalStatus = `Error: ${err?.message || 'failed'}`;
        } else {
          finalStatus = 'Stopped by user.';
        }
      } finally {
        computerAbortRef.current = null;
        setComputerRunning(false);
        setIsStreaming(false);
        const content =
          [
            stepLines.length > 0 ? stepLines.map((l) => `- ${l}`).join('\n') : '',
            finalStatus ? `\n**${finalStatus}**` : '',
          ]
            .filter(Boolean)
            .join('\n') || 'Computer control finished.';

        const finalMessages: ChatMessage[] = nextMessages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content,
                intentType: 'SYSTEM_COMMAND',
                actionExecuted: 'computer_control',
              }
            : m
        );
        setMessages(finalMessages);
        onSaveSession({
          id: sessionId,
          title: activeSession?.title || text.slice(0, 38),
          desc: finalStatus.slice(0, 50) || 'Computer control session',
          messages: finalMessages,
          createdAt: activeSession?.createdAt || Date.now(),
          updatedAt: Date.now(),
          provider: selectedProvider,
          mode: 'chat',
        });
      }
      return;
    }

    try {
      // 1. Run through Fast Command Router (skip redundant non-streaming LLM call)
      const cmdResult = await executeCommand(text, selectedProvider, true);

      if (cmdResult.intent_type !== 'AI_QUERY' && !cmdResult.stream_needed) {
        const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: cmdResult.text_response,
                intentType: cmdResult.intent_type,
                actionExecuted: cmdResult.action_executed,
                executionTimeMs: cmdResult.execution_time_ms,
              }
            : m
        );
        setMessages(updatedMessages);
        setIsStreaming(false);

        const title =
          activeSession?.title ||
          (userMsg.content.length > 38 ? userMsg.content.slice(0, 38) + '...' : userMsg.content);
        const desc =
          cmdResult.text_response.slice(0, 50) +
          (cmdResult.text_response.length > 50 ? '...' : '');
        onSaveSession({
          id: sessionId,
          title,
          desc,
          messages: updatedMessages,
          createdAt: activeSession?.createdAt || Date.now(),
          updatedAt: Date.now(),
          provider: selectedProvider,
          mode: 'chat',
        });
        return;
      }

      // 2. Knowledge question / AI query -> stream answer from active model
      const history = [...priorMessages, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      let fullAnswer = '';
      let metaInfo: {
        provider?: string;
        model?: string;
        fallbackFrom?: string;
        fallbackReason?: string;
      } = {};
      await streamChatMessage(
        history,
        selectedProvider,
        (chunk) => {
          fullAnswer += chunk;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: m.content + chunk,
                    intentType: 'AI_QUERY',
                  }
                : m
            )
          );
        },
        () => {
          setIsStreaming(false);

          const finalMessages: ChatMessage[] = nextMessages.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: fullAnswer,
                  intentType: 'AI_QUERY',
                  provider: metaInfo.provider || m.provider,
                  model: metaInfo.model,
                  fallbackFrom: metaInfo.fallbackFrom,
                  fallbackReason: metaInfo.fallbackReason,
                }
              : m
          );
          setMessages(finalMessages);
          const title =
            activeSession?.title ||
            (userMsg.content.length > 38 ? userMsg.content.slice(0, 38) + '...' : userMsg.content);
          const cleanAnswer = fullAnswer
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .replace(/[*#`_~]/g, '')
            .trim();
          const desc = cleanAnswer.slice(0, 50) + (cleanAnswer.length > 50 ? '...' : '');

          onSaveSession({
            id: sessionId,
            title,
            desc: desc || 'Conversation with Kyro AI',
            messages: finalMessages,
            createdAt: activeSession?.createdAt || Date.now(),
            updatedAt: Date.now(),
            provider: selectedProvider,
            mode: 'chat',
          });
        },
        (err) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, content: m.content + `\n\n*(Error: ${err.message})*` }
                : m
            )
          );
          setIsStreaming(false);
        },
        (meta) => {
          if (meta.fallback) {
            metaInfo = {
              provider: meta.provider,
              model: meta.model,
              fallbackFrom: meta.requestedProvider || selectedProvider,
              fallbackReason: meta.fallbackReason,
            };
          } else {
            metaInfo = {
              provider: meta.provider,
              model: meta.model,
            };
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    provider: metaInfo.provider || m.provider,
                    model: metaInfo.model,
                    fallbackFrom: metaInfo.fallbackFrom,
                    fallbackReason: metaInfo.fallbackReason,
                  }
                : m
            )
          );
        }
      );
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, content: `Error executing command: ${err.message}` }
            : m
        )
      );
      setIsStreaming(false);
    }
  };

  const handleRegenerate = () => {
    if (isStreaming || messages.length === 0) return;
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx === -1) return;
    const prompt = messages[lastUserIdx].content;
    const prior = messages.slice(0, lastUserIdx);
    handleSend(prompt, prior);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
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

  // If no conversation yet, render Hero View
  if (messages.length === 0) {
    return (
      <HeroView
        onSendMessage={(txt) => handleSend(txt, [])}
        selectedProvider={selectedProvider}
        setSelectedProvider={setSelectedProvider}
        providers={providers}
      />
    );
  }

  const firstUserMsg = messages.find((m) => m.role === 'user')?.content || 'Conversation';
  const headerTitle = activeSession?.title || firstUserMsg;
  const lastAssistantIdx = messages.reduce(
    (acc, m, idx) => (m.role === 'assistant' ? idx : acc),
    -1
  );

  return (
    <div className="flex flex-col h-full relative overflow-hidden font-sans">
      {/* Ultra-Clean Minimal Conversation Header */}
      <div className="h-11 px-6 flex items-center justify-between gap-3 z-10 shrink-0 select-none">
        <div className="text-xs font-semibold text-[#52525B] truncate max-w-md">
          {headerTitle}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onNewChat}
            title="New chat"
            className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 transition-colors cursor-pointer"
          >
            <SquarePen className="w-4 h-4" />
          </button>
          {onOpenVoicePopup && (
            <button
              type="button"
              onClick={onOpenVoicePopup}
              title="Quick voice spotlight (⌘K)"
              className="px-2 py-1 rounded-lg text-[11px] font-mono text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 transition-colors cursor-pointer"
            >
              ⌘K
            </button>
          )}
        </div>
      </div>

      {/* Full-Width Scroll Container (Scrollbar Flush at Window Right Edge) */}
      <div className="flex-1 overflow-y-auto w-full px-6">
        <div className="max-w-3xl mx-auto w-full pt-5 pb-10 space-y-7">
          {messages.map((msg, idx) => (
            <ChatMessageItem
              key={msg.id}
              role={msg.role}
              content={msg.content}
              timestamp={msg.timestamp}
              userName={msg.role === 'user' ? userName : undefined}
              provider={msg.provider}
              model={msg.model}
              fallbackFrom={msg.fallbackFrom}
              fallbackReason={msg.fallbackReason}
              intentType={msg.intentType}
              actionExecuted={msg.actionExecuted}
              executionTimeMs={msg.executionTimeMs}
              isStreaming={isStreaming && idx === messages.length - 1 && msg.role === 'assistant'}
              isSpeaking={speakingMsgId === msg.id}
              isLastAssistant={msg.role === 'assistant' && idx === lastAssistantIdx}
              onSpeak={
                msg.role === 'assistant'
                  ? (text) => handleSpeakMessage(msg.id, text)
                  : undefined
              }
              onRegenerate={
                msg.role === 'assistant' && idx === lastAssistantIdx && !isStreaming
                  ? handleRegenerate
                  : undefined
              }
            />
          ))}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Sleek Floating Seamless Composer */}
      <div className="w-full px-6 pb-5 pt-2 shrink-0">
        <div className="max-w-3xl mx-auto w-full space-y-1.5">
          {micError && (
            <div className="text-[11px] font-mono text-[#B91C1C] px-3">{micError}</div>
          )}

          {computerMode && (
            <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-[#EAE4DB] dark:border-[#2E2E2E] p-3.5 space-y-3 font-sans">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-[#FEF3C7] dark:bg-[#3A2E14] text-[#D97706] dark:text-[#FBBF24] border border-[#FDE68A] dark:border-[#5C451C] flex items-center justify-center shrink-0">
                    <MousePointer2 className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#18181B] dark:text-[#ECECEC]">
                        Computer Control
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                          computerStatus?.accessibility_trusted && computerStatus?.screen_recording_allowed
                            ? 'bg-[#ECFDF5] text-[#047857] dark:bg-[#14261E] dark:text-[#34D399]'
                            : 'bg-[#FFFBEB] text-[#B45309] dark:bg-[#2A2418] dark:text-[#FBBF24]'
                        }`}
                      >
                        {computerStatus?.accessibility_trusted && computerStatus?.screen_recording_allowed
                          ? 'Ready'
                          : 'Setup required'}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-[#8E887F] truncate">
                      Cairo points, clicks, drags & types with its own arrow · ⌘⇧Esc to stop
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const w = computerStatus?.display?.width || 1440;
                      const h = computerStatus?.display?.height || 900;
                      void moveComputerCursor(Math.round(w * 0.5), Math.round(h * 0.45));
                      setTimeout(() => hideOverlayCursor(), 1600);
                    }}
                    title="Preview Cairo's arrow cursor"
                    className="px-2 py-1 rounded-lg text-[10.5px] font-medium bg-[#FAF7F2] hover:bg-[#EFE9DF] dark:bg-[#2A2A2A] dark:hover:bg-[#333333] border border-[#EAE4DB] dark:border-[#333333] text-[#3F3F46] dark:text-[#D4D4D4] cursor-pointer"
                  >
                    Test Cursor
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void getComputerStatus().then((s) => {
                        if (mountedRef.current) setComputerStatus(s);
                      });
                    }}
                    title="Refresh permission status"
                    className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  {computerRunning && (
                    <button
                      type="button"
                      onClick={() => void handleStopComputer()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#DC2626] text-white text-[10.5px] font-semibold hover:bg-[#B91C1C] cursor-pointer"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      Stop
                    </button>
                  )}
                </div>
              </div>

              {computerStatus &&
                (!computerStatus.accessibility_trusted || !computerStatus.screen_recording_allowed) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#171717] border border-[#EFE9DF] dark:border-[#2A2A2A]">
                      <div className="flex items-center gap-2 min-w-0">
                        <ShieldCheck
                          className={`w-4 h-4 shrink-0 ${
                            computerStatus.accessibility_trusted ? 'text-[#10B981]' : 'text-[#D97706]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-[#18181B] dark:text-[#ECECEC]">
                            Accessibility
                          </div>
                          <div className="text-[10px] text-[#8E887F] truncate">
                            Mouse & keyboard control
                          </div>
                        </div>
                      </div>
                      {computerStatus.accessibility_trusted ? (
                        <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openPrivacySettings('accessibility')}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer shrink-0"
                        >
                          Grant
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#171717] border border-[#EFE9DF] dark:border-[#2A2A2A]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Eye
                          className={`w-4 h-4 shrink-0 ${
                            computerStatus.screen_recording_allowed ? 'text-[#10B981]' : 'text-[#D97706]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-[#18181B] dark:text-[#ECECEC]">
                            Screen Recording
                          </div>
                          <div className="text-[10px] text-[#8E887F] truncate">
                            Let Cairo see your screen
                          </div>
                        </div>
                      </div>
                      {computerStatus.screen_recording_allowed ? (
                        <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openPrivacySettings('screen_recording')}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer shrink-0"
                        >
                          Grant
                        </button>
                      )}
                    </div>
                  </div>
                )}
            </div>
          )}

          <div className="bg-[#FFFFFF] rounded-[22px] border border-[#E5DFD5] focus-within:border-[#D6CEC2] shadow-sm px-4 pt-3 pb-2.5 space-y-2 transition-colors">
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
                    : 'Ask anything or run a Mac command...'
              }
              rows={1}
              className="w-full bg-transparent resize-none text-[14px] leading-relaxed text-[#18181B] placeholder-[#A1A1AA] focus:outline-none font-sans max-h-40 min-h-[26px]"
            />

            <div className="flex items-center justify-between gap-2 select-none">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleSearchPrefix}
                  title="Search the web"
                  className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] transition-colors cursor-pointer"
                >
                  <Globe className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void toggleComputerMode()}
                  title={computerMode ? 'Disable Computer Control' : 'Enable Computer Control (arrow cursor)'}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    computerMode
                      ? 'bg-[#FEF3C7] text-[#B45309] dark:bg-[#3A2E14] dark:text-[#FBBF24]'
                      : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA]'
                  }`}
                >
                  <MousePointer2 className="w-4 h-4" />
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
                  size="sm"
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
                  onClick={() => handleSend()}
                  disabled={!input.trim() || isStreaming}
                  title="Send message"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                    input.trim() && !isStreaming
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
      </div>
    </div>
  );
};
