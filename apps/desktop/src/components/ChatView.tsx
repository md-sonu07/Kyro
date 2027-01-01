import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowUp,
  ChevronUp,
  Globe,
  Loader2,
  Mic,
  MousePointer2,
  RefreshCw,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { HeroView } from './HeroView';
import { ModelDropdown } from './ModelDropdown';
import { ChatMessageItem } from './ChatMessageItem';
import { ListenModeDropdown } from './ListenModeDropdown';
import { ChatVoiceDropdown } from './ChatVoiceDropdown';
import { ComposerVoiceWaveIcon, InlineVoiceDock } from './InlineVoiceDock';
import { DictationWaveLine } from './DictationWaveLine';
import { VoiceEngineHandle, VoiceEngineSnapshot } from './VoiceAssistantView';
import { parseThinkingContent } from './ThinkingBlock';
import { Tooltip } from './ui/Tooltip';
import { executeRoutine, matchRoutineByTrigger } from '../services/routines';
import {
  loadShortcuts,
  matchShortcutByVoice,
  SHORTCUT_TRIGGER_DICTATION_EVENT,
} from '../services/shortcuts';
import {
  streamChatMessage,
  executeCommand,
  getAIProviders,
  loadStoredSettings,
  openSettingsSection,
  SETTINGS_UPDATED_EVENT,
  synthesizeSpeechAudio,
  ProviderInfo,
} from '../services/api';
import { useLiveDictation } from '../hooks/useLiveDictation';
import {
  ComputerStatus,
  CURSOR_ANCHOR_ID,
  CURSOR_BAY_STATE_EVENT,
  CursorBayState,
  getComputerStatus,
  getCursorBayState,
  moveComputerCursor,
  openPrivacySettings,
  resumeComputerControl,
  runComputerControl,
  stopComputerControl,
} from '../services/computer';
import { ChatMessage, ChatSession } from '../types';

interface ChatViewProps {
  activeSession?: ChatSession | null;
  onSaveSession: (session: ChatSession) => void;
  onNewChat: () => void;
  computerMode?: boolean;
  onToggleComputerMode?: () => void;
  onSetComputerMode?: (enabled: boolean) => void;
  voiceDockOpen?: boolean;
  onSetVoiceDockOpen?: (open: boolean) => void;
  voiceSnapshot?: VoiceEngineSnapshot;
  voiceEngineRef?: React.RefObject<VoiceEngineHandle | null>;
  shortcutLabels?: {
    mute?: string;
    speaker?: string;
    assistant?: string;
    recording?: string;
    computer?: string;
  };
}

export const ChatView: React.FC<ChatViewProps> = ({
  activeSession,
  onSaveSession,
  onNewChat: _onNewChat,
  computerMode: controlledComputerMode,
  onToggleComputerMode,
  onSetComputerMode,
  voiceDockOpen = true,
  onSetVoiceDockOpen,
  voiceSnapshot,
  voiceEngineRef,
  shortcutLabels,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(activeSession?.messages || []);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  void providers;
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
  const [bayState, setBayState] = useState<CursorBayState>(() => getCursorBayState());
  const computerAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const activeStreamRef = useRef<{
    assistantMsgId: string;
    nextMessages: ChatMessage[];
    userContent: string;
    fullAnswer: string;
    metaInfo: {
      provider?: string;
      model?: string;
      fallbackFrom?: string;
      fallbackReason?: string;
    };
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = useRef(input);
  const mountedRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    inputRef.current = input;
  }, [input]);

  const {
    isListening,
    isFinalizing,
    micError,
    clearMicError,
    audioLevelRef,
    isSpeechDetectedRef,
    toggleListening,
    stopListening,
  } = useLiveDictation({
    getCurrentText: () => inputRef.current,
    onTextChange: (next) => setInput(next),
    onFocusInput: () => textareaRef.current?.focus(),
  });

  useEffect(() => {
    const onTriggerDictation = () => toggleListening();
    window.addEventListener(SHORTCUT_TRIGGER_DICTATION_EVENT, onTriggerDictation);
    return () => window.removeEventListener(SHORTCUT_TRIGGER_DICTATION_EVENT, onTriggerDictation);
  }, [toggleListening]);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      setUserName(s?.userName || 'Danish');
      if (s?.activeProvider) {
        setSelectedProvider(s.activeProvider);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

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

  useEffect(() => {
    mountedRef.current = true;
    const onBayState = (e: Event) => {
      const detail = (e as CustomEvent<CursorBayState>).detail;
      if (detail) setBayState(detail);
    };
    window.addEventListener(CURSOR_BAY_STATE_EVENT, onBayState);
    const unsubscribeStop = (window as any).electronAPI?.on?.('kyro:computer-stop', () => {
      computerAbortRef.current?.abort();
      void stopComputerControl(false);
      setComputerRunning(false);
    });
    return () => {
      mountedRef.current = false;
      window.removeEventListener(CURSOR_BAY_STATE_EVENT, onBayState);
      unsubscribeStop?.();
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      activeStreamRef.current = null;
      stopSpeaking();
    };
  }, [stopSpeaking]);

  useEffect(() => {
    if (!computerMode) return;
    void getComputerStatus().then((status) => {
      if (mountedRef.current) setComputerStatus(status);
    });
  }, [computerMode]);

  const toggleComputerMode = async () => {
    const next = !computerMode;
    if (!next) {
      computerAbortRef.current?.abort();
      await stopComputerControl(true);
      setComputerRunning(false);
    }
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
    await stopComputerControl(false);
    setComputerRunning(false);
    setIsStreaming(false);
  };

  useEffect(() => {
    if (messages.length === 0 && !voiceSnapshot?.isRecording && !voiceSnapshot?.isTranscribing) {
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming, voiceSnapshot?.isRecording, voiceSnapshot?.isTranscribing]);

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

  const handleStopResponse = () => {
    if (computerRunning) {
      void handleStopComputer();
      return;
    }
    const controller = chatAbortRef.current;
    const snap = activeStreamRef.current;
    chatAbortRef.current = null;
    activeStreamRef.current = null;
    controller?.abort();
    setIsStreaming(false);

    if (snap) {
      const stoppedContent = snap.fullAnswer.trim() || 'Response stopped.';
      const finalMessages: ChatMessage[] = snap.nextMessages.map((m) =>
        m.id === snap.assistantMsgId
          ? {
              ...m,
              content: stoppedContent,
              intentType: m.intentType || 'AI_QUERY',
              provider: snap.metaInfo.provider || m.provider,
              model: snap.metaInfo.model,
              fallbackFrom: snap.metaInfo.fallbackFrom,
              fallbackReason: snap.metaInfo.fallbackReason,
            }
          : m
      );
      setMessages(finalMessages);
      const title =
        activeSession?.title ||
        (snap.userContent.length > 38 ? snap.userContent.slice(0, 38) + '...' : snap.userContent);
      const cleanAnswer = stoppedContent
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/[*#`_~]/g, '')
        .trim();
      onSaveSession({
        id: sessionId,
        title,
        desc: cleanAnswer.slice(0, 50) + (cleanAnswer.length > 50 ? '...' : ''),
        messages: finalMessages,
        createdAt: activeSession?.createdAt || Date.now(),
        updatedAt: Date.now(),
        provider: selectedProvider,
        mode: 'chat',
      });
    }
    textareaRef.current?.focus();
  };

  const handleSend = async (textToSend?: string, baseMessages?: ChatMessage[]) => {
    const text = (textToSend ?? input).trim();
    if (!text || isStreaming) return;

    if (isListening) {
      void stopListening({ discard: true });
    }
    stopSpeaking();
    clearMicError();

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

    // Handle direct Kyro UI commands ("control my device", "open kyro settings", "disable computer control")
    const normalizedCmd = text
      .toLowerCase()
      .replace(/^[\s.,!?;:।]+|[\s.,!?;:।]+$/g, '')
      .replace(/^(?:please|can\s+you|could\s+you|would\s+you|hey\s+kyro|hey\s+cairo)[,\s]+/i, '');
    const isEnableControl = /^(?:control\s+my\s+(?:device|mac|computer|laptop|desktop|pc|screen)|turn\s+on\s+computer\s+control|enable\s+computer\s+control|start\s+computer\s+control|activate\s+computer\s+control|show\s+(?:the\s+)?cursor)$/i.test(
      normalizedCmd
    );
    const isDisableControl = /^(?:disable\s+computer\s+control|turn\s+off\s+computer\s+control|computer\s+control\s+off|stop\s+computer\s+control|turn\s+off\s+cursor|stop\s+controlling(?:\s+my\s+(?:device|mac|computer))?|hide\s+(?:the\s+)?cursor)$/i.test(
      normalizedCmd
    );
    const isNotchOpenCmd = /^(?:open|show)\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedCmd);
    const isNotchHideCmd = /^(?:hide|close)\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedCmd);
    const isNotchToggleCmd = /^toggle\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedCmd);
    const isResumeCmd = /^(?:resume|continue)(?:\s+(?:cursor|computer\s+control|task))?$/i.test(normalizedCmd);

    if (isNotchOpenCmd || isNotchHideCmd || isNotchToggleCmd) {
      const api = (window as any).electronAPI;
      if (isNotchOpenCmd) api?.send?.('kyro:notch-toggle', { open: true });
      else if (isNotchHideCmd) api?.send?.('kyro:notch-toggle', { open: false });
      else api?.send?.('kyro:notch-toggle');
      const reply = isNotchHideCmd
        ? 'Floating Notch HUD hidden.'
        : isNotchOpenCmd
          ? 'Floating Notch HUD opened on active screen.'
          : 'Toggled Floating Notch HUD.';
      const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
        m.id === assistantMsgId
          ? { ...m, content: reply, intentType: 'SYSTEM_COMMAND', actionExecuted: 'toggle_notch' }
          : m
      );
      setMessages(updatedMessages);
      setIsStreaming(false);
      return;
    }

    if (isResumeCmd && bayState.paused) {
      void resumeComputerControl();
      const reply = 'Resuming Computer Control...';
      const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
        m.id === assistantMsgId
          ? { ...m, content: reply, intentType: 'SYSTEM_COMMAND', actionExecuted: 'resume_computer' }
          : m
      );
      setMessages(updatedMessages);
      setIsStreaming(false);
      return;
    }
    const isOpenSettings =
      !/\b(?:mac|system|macos)\s+settings?\b/.test(normalizedCmd) &&
      /^(?:open|go\s+to|switch\s+to|show)\s+(?:kyro\s+|kairo\s+|cairo\s+|app\s+)?(?:settings?|customize)$/i.test(
        normalizedCmd
      );
    const isOpenShortcuts = /^(?:open|show|go\s+to)\s+(?:kyro\s+)?shortcuts?$/i.test(normalizedCmd);
    const matchedShortcut = matchShortcutByVoice(text, loadShortcuts());
    const isAutoComputerTask =
      /\b(?:play|watch)\b.*\b(?:youtube|video|song\s+on\s+youtube|music\s+video)\b/.test(normalizedCmd) ||
      /\byoutube\b.*\b(?:play|search|open|video|chalao|kholo)\b/.test(normalizedCmd) ||
      /(?:वीडियो|यूट्यूब|गाना).*(?:प्ले|चलाओ|खोलो)/.test(text);

    if (isOpenShortcuts) {
      openSettingsSection('shortcuts');
      const reply = 'Opened Shortcuts settings.';
      const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
        m.id === assistantMsgId
          ? { ...m, content: reply, intentType: 'SYSTEM_COMMAND', actionExecuted: 'open_shortcuts' }
          : m
      );
      setMessages(updatedMessages);
      setIsStreaming(false);
      onSaveSession({
        id: sessionId,
        title: activeSession?.title || text.slice(0, 38),
        desc: reply,
        messages: updatedMessages,
        createdAt: activeSession?.createdAt || Date.now(),
        updatedAt: Date.now(),
        provider: selectedProvider,
        mode: 'chat',
      });
      return;
    }

    if (matchedShortcut) {
      let reply = `Triggered shortcut: **${matchedShortcut.label}**`;
      if (matchedShortcut.actionType === 'toggle_mute') voiceEngineRef?.current?.toggleMic();
      else if (matchedShortcut.actionType === 'toggle_speaker') voiceEngineRef?.current?.toggleSpeechOutput();
      else if (matchedShortcut.actionType === 'toggle_assistant') onSetVoiceDockOpen?.(!voiceDockOpen);
      else if (matchedShortcut.actionType === 'toggle_recording') toggleListening();
      else if (matchedShortcut.actionType === 'toggle_computer') void toggleComputerMode();
      else if (matchedShortcut.actionType === 'open_settings') openSettingsSection('general');
      else if (matchedShortcut.actionType === 'command' && matchedShortcut.value) {
        const res = await executeCommand(matchedShortcut.value, selectedProvider, true);
        reply = res.text_response || reply;
      } else if (matchedShortcut.actionType === 'open_url' && matchedShortcut.value) {
        const res = await executeCommand(`open ${matchedShortcut.value}`, selectedProvider, true);
        reply = res.text_response || reply;
      }
      const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
        m.id === assistantMsgId
          ? { ...m, content: reply, intentType: 'SYSTEM_COMMAND', actionExecuted: `shortcut:${matchedShortcut.id}` }
          : m
      );
      setMessages(updatedMessages);
      setIsStreaming(false);
      return;
    }

    if (isEnableControl || isDisableControl || isOpenSettings) {
      let reply = '';
      let action = '';
      if (isEnableControl) {
        if (onSetComputerMode) onSetComputerMode(true);
        else setLocalComputerMode(true);
        reply = 'Computer Control is now active. Tell me what to click, type, or open on your Mac.';
        action = 'computer_mode_on';
      } else if (isDisableControl) {
        computerAbortRef.current?.abort();
        await stopComputerControl(true);
        setComputerRunning(false);
        if (onSetComputerMode) onSetComputerMode(false);
        else setLocalComputerMode(false);
        reply = 'Computer Control is now turned off.';
        action = 'computer_mode_off';
      } else {
        openSettingsSection('general');
        reply = 'Opened Kyro Settings.';
        action = 'open_settings';
      }
      const updatedMessages: ChatMessage[] = nextMessages.map((m) =>
        m.id === assistantMsgId
          ? { ...m, content: reply, intentType: 'SYSTEM_COMMAND', actionExecuted: action }
          : m
      );
      setMessages(updatedMessages);
      setIsStreaming(false);
      onSaveSession({
        id: sessionId,
        title: activeSession?.title || text.slice(0, 38),
        desc: reply.slice(0, 50),
        messages: updatedMessages,
        createdAt: activeSession?.createdAt || Date.now(),
        updatedAt: Date.now(),
        provider: selectedProvider,
        mode: 'chat',
      });
      return;
    }

    // Computer-use autonomous loop when Computer Control mode is toggled ON or task requires screen interaction
    if (computerMode || isAutoComputerTask) {
      if (isAutoComputerTask && !computerMode) {
        if (onSetComputerMode) onSetComputerMode(true);
        else setLocalComputerMode(true);
      }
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
            } else if (evt.event === 'paused') {
              finalStatus = evt.message || 'Paused — your cursor moved.';
            } else if (evt.event === 'resumed') {
              finalStatus = '';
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

    const controller = new AbortController();
    chatAbortRef.current = controller;

    // Trigger saved multi-step Routine if user's message matches a routine trigger/name
    const matchedRoutine = matchRoutineByTrigger(text);
    if (matchedRoutine) {
      const stepLines: string[] = [];
      let runningLine = `Running **${matchedRoutine.name}**...`;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: runningLine,
                intentType: 'SYSTEM_COMMAND',
                actionExecuted: 'routine',
              }
            : m
        )
      );

      try {
        const result = await executeRoutine(matchedRoutine, {
          signal: controller.signal,
          provider: selectedProvider,
          onStepUpdate: (progress) => {
            const label = `Step ${progress.stepIndex + 1}/${progress.totalSteps}: ${progress.step.value}`;
            if (progress.status === 'running') {
              runningLine = `Running ${label}...`;
            } else {
              const mark = progress.status === 'done' ? '✓' : '✗';
              stepLines.push(
                `${mark} ${label}${progress.output ? ` — ${progress.output}` : ''}`
              );
              runningLine = '';
            }
            const combined = [
              stepLines.map((l) => `- ${l}`).join('\n'),
              runningLine ? `\n*${runningLine}*` : '',
            ]
              .filter(Boolean)
              .join('\n');
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: combined || `Running **${matchedRoutine.name}**...`,
                      intentType: 'SYSTEM_COMMAND',
                      actionExecuted: 'routine',
                    }
                  : m
              )
            );
          },
        });

        if (chatAbortRef.current !== controller) return;
        chatAbortRef.current = null;
        setIsStreaming(false);

        const finalContent = [
          result.lines.map((l) => `- ${l}`).join('\n'),
          `**${result.summary}**`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const finalMessages: ChatMessage[] = nextMessages.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: finalContent,
                intentType: 'SYSTEM_COMMAND',
                actionExecuted: 'routine',
                executionTimeMs: result.latencyMs,
              }
            : m
        );
        setMessages(finalMessages);
        onSaveSession({
          id: sessionId,
          title: activeSession?.title || matchedRoutine.name,
          desc: result.summary.slice(0, 50),
          messages: finalMessages,
          createdAt: activeSession?.createdAt || Date.now(),
          updatedAt: Date.now(),
          provider: selectedProvider,
          mode: 'chat',
        });
      } catch (err: any) {
        if (chatAbortRef.current === controller) chatAbortRef.current = null;
        setIsStreaming(false);
        const msg = err?.name === 'AbortError' ? 'Routine stopped.' : `Routine error: ${err?.message || 'failed'}`;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, content: msg } : m))
        );
      }
      return;
    }

    activeStreamRef.current = {
      assistantMsgId,
      nextMessages,
      userContent: userMsg.content,
      fullAnswer: '',
      metaInfo: {},
    };

    try {
      // 1. Run through Fast Command Router (skip redundant non-streaming LLM call)
      const cmdResult = await executeCommand(text, selectedProvider, true, controller.signal);
      if (chatAbortRef.current !== controller || controller.signal.aborted) return;

      if (cmdResult.intent_type !== 'AI_QUERY' && !cmdResult.stream_needed) {
        chatAbortRef.current = null;
        activeStreamRef.current = null;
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
          if (chatAbortRef.current !== controller || controller.signal.aborted) return;
          fullAnswer += chunk;
          if (activeStreamRef.current) {
            activeStreamRef.current.fullAnswer = fullAnswer;
          }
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
          if (chatAbortRef.current !== controller) return;
          chatAbortRef.current = null;
          activeStreamRef.current = null;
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
          if (chatAbortRef.current !== controller || controller.signal.aborted) return;
          chatAbortRef.current = null;
          activeStreamRef.current = null;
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
          if (chatAbortRef.current !== controller || controller.signal.aborted) return;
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
          if (activeStreamRef.current) {
            activeStreamRef.current.metaInfo = metaInfo;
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
        },
        controller.signal
      );
    } catch (err: any) {
      if (chatAbortRef.current !== controller || controller.signal.aborted || err?.name === 'AbortError') {
        return;
      }
      chatAbortRef.current = null;
      activeStreamRef.current = null;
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

  const lastAssistantIdx = messages.reduce(
    (acc, m, idx) => (m.role === 'assistant' ? idx : acc),
    -1
  );

  const showLiveVoiceBubble = Boolean(voiceSnapshot?.isRecording || voiceSnapshot?.isTranscribing);
  const showInlineVoiceDock = Boolean(voiceSnapshot && voiceDockOpen);
  const isVoiceWorking = Boolean(
    voiceSnapshot && (voiceSnapshot.isSpeaking || voiceSnapshot.isProcessing || voiceSnapshot.isTranscribing)
  );

  const computerToast = computerMode ? (
    <div className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-full bg-[#FAF7F2] dark:bg-[#242424] border border-[#E5DFD5] dark:border-[#343434] text-[10.5px] font-medium text-[#3F3F46] dark:text-[#D4D4D4] shrink-0">
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
          bayState.paused
            ? 'bg-[#F59E0B]'
            : computerStatus?.accessibility_trusted && computerStatus?.screen_recording_allowed
              ? 'bg-[#10B981]'
              : 'bg-[#D97706]'
        }`}
      />
      <span className="max-w-[118px] truncate">
        {bayState.paused
          ? 'Paused'
          : computerRunning
            ? 'Controlling...'
            : computerStatus && !computerStatus.accessibility_trusted
              ? 'Accessibility'
              : computerStatus && !computerStatus.screen_recording_allowed
                ? 'Screen Perm'
                : 'Cursor Ready'}
      </span>

      {computerStatus && !computerStatus.accessibility_trusted && (
        <button
          type="button"
          onClick={() => void openPrivacySettings('accessibility')}
          className="px-1.5 py-0.5 rounded-full bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717] text-[9.5px] font-semibold cursor-pointer"
        >
          Grant
        </button>
      )}
      {computerStatus &&
        computerStatus.accessibility_trusted &&
        !computerStatus.screen_recording_allowed && (
          <button
            type="button"
            onClick={() => void openPrivacySettings('screen_recording')}
            className="px-1.5 py-0.5 rounded-full bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717] text-[9.5px] font-semibold cursor-pointer"
          >
            Grant
          </button>
        )}

      {bayState.paused && (
        <button
          type="button"
          onClick={() => void resumeComputerControl()}
          className="px-1.5 py-0.5 rounded-full bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717] text-[9.5px] font-semibold cursor-pointer"
        >
          Resume
        </button>
      )}

      {!computerRunning &&
        computerStatus?.accessibility_trusted &&
        computerStatus?.screen_recording_allowed && (
          <Tooltip label="Preview cursor">
            <button
              type="button"
              onClick={() => {
                const w = computerStatus?.display?.width || 1440;
                const h = computerStatus?.display?.height || 900;
                void moveComputerCursor(Math.round(w * 0.5), Math.round(h * 0.45));
              }}
              className="px-1.5 py-0.5 rounded-full hover:bg-[#EFE9DF] dark:hover:bg-[#323232] text-[10px] text-[#52525B] dark:text-[#A3A3A3] transition-colors cursor-pointer"
            >
              Test
            </button>
          </Tooltip>
        )}

      {computerStatus &&
        (!computerStatus.accessibility_trusted || !computerStatus.screen_recording_allowed) && (
          <Tooltip label="Refresh permissions">
            <button
              type="button"
              onClick={() => {
                void getComputerStatus().then((s) => {
                  if (mountedRef.current) setComputerStatus(s);
                });
              }}
              className="p-0.5 rounded-full hover:bg-[#EFE9DF] dark:hover:bg-[#323232] text-[#71717A] cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
            </button>
          </Tooltip>
        )}

      {computerRunning ? (
        <Tooltip label="Stop task">
          <button
            type="button"
            onClick={() => void handleStopComputer()}
            className="p-0.5 rounded-full bg-[#DC2626] text-white hover:bg-[#B91C1C] transition-colors cursor-pointer"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
          </button>
        </Tooltip>
      ) : (
        <Tooltip label="Turn off cursor">
          <button
            type="button"
            onClick={() => {
              computerAbortRef.current?.abort();
              void stopComputerControl(true);
              setComputerRunning(false);
              if (onSetComputerMode) onSetComputerMode(false);
              else setLocalComputerMode(false);
            }}
            className="p-0.5 rounded-full hover:bg-[#EFE9DF] dark:hover:bg-[#323232] text-[#8E887F] hover:text-[#18181B] dark:hover:text-[#ECECEC] transition-colors cursor-pointer"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        </Tooltip>
      )}
    </div>
  ) : null;

  const handleToggleLiveVoiceButton = () => {
    if (voiceSnapshot && !voiceSnapshot.isListening) {
      voiceEngineRef?.current?.unmuteAndActivate();
      onSetVoiceDockOpen?.(true);
      return;
    }
    onSetVoiceDockOpen?.(!voiceDockOpen);
  };

  return (
    <div className="flex flex-col h-full relative overflow-hidden font-sans">
      {/* Clean Minimal Top Bar with Voice Mode, Voice Picker & Spoken Output Toggle */}
      <div className="h-11 px-6 flex items-center justify-between gap-3 z-20 shrink-0 select-none">
        <div className="flex items-center gap-1.5">
          <ListenModeDropdown />
          <span className="h-3.5 w-px bg-[#E5DFD5] dark:bg-[#2E2E2E]" aria-hidden="true" />
          <ChatVoiceDropdown />
        </div>

        {voiceSnapshot && (
          <Tooltip
            label={voiceSnapshot.voiceSpeechEnabled ? 'Mute speaker' : 'Enable speaker'}
            shortcut={shortcutLabels?.speaker}
            position="bottom"
            align="right"
          >
            <button
              type="button"
              onClick={() => voiceEngineRef?.current?.toggleSpeechOutput()}
              aria-label={voiceSnapshot.voiceSpeechEnabled ? 'Mute spoken replies' : 'Enable spoken replies'}
              className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                voiceSnapshot.voiceSpeechEnabled
                  ? 'text-[#18181B] hover:bg-[#F4EFEA] dark:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
                  : 'text-[#8E887F] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
              }`}
            >
              {voiceSnapshot.voiceSpeechEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </button>
          </Tooltip>
        )}
      </div>

      {/* Unified Scroll Stage: Welcome Hero OR Editorial Chat + Live Spoken Turns */}
      <div className="flex-1 overflow-y-auto no-scrollbar w-full px-6">
        {messages.length === 0 && !showLiveVoiceBubble ? (
          <HeroView
            userName={userName}
            voiceSnapshot={voiceSnapshot}
            onSelectPrompt={(txt) => handleSend(txt, [])}
            onStartVoice={() => {
              voiceEngineRef?.current?.unmuteAndActivate();
              onSetVoiceDockOpen?.(true);
            }}
          />
        ) : (
          <div className="max-w-[780px] mx-auto w-full pt-5 pb-8 space-y-6">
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

            {showLiveVoiceBubble && (
              <div className="flex justify-end w-full">
                <div className="inline-flex items-center gap-2 bg-[#EFEAE2] dark:bg-[#262626] border border-[#E5DFD5] dark:border-[#303030] rounded-[18px] px-4 py-2 text-xs font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      voiceSnapshot?.isRecording
                        ? 'bg-[#EF4444] animate-pulse'
                        : 'bg-[#2563EB] dark:bg-[#60A5FA] animate-ping'
                    }`}
                  />
                  <span>{voiceSnapshot?.isRecording ? 'Listening…' : 'Transcribing…'}</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Unified Anchored Antigravity Bottom Dock */}
      <div className="w-full px-6 pb-5 pt-2 shrink-0">
        <div className="max-w-[780px] mx-auto w-full space-y-2">
          {micError && (
            <div className="text-[11px] font-mono text-[#B91C1C] px-3">{micError}</div>
          )}

          <div className="bg-[#FFFFFF] dark:bg-[#1E1E1E] rounded-[24px] border border-[#E5DFD5] dark:border-[#2E2E2E] focus-within:border-[#CFC6B8] dark:focus-within:border-[#3F3F46] transition-colors overflow-visible">
            {voiceSnapshot && (
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                  showInlineVoiceDock
                    ? 'grid-rows-[1fr] opacity-100'
                    : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                }`}
              >
                <div className="overflow-hidden">
                  <InlineVoiceDock
                    snapshot={voiceSnapshot}
                    onPrimaryAction={() => voiceEngineRef?.current?.primaryAction()}
                    onToggleMic={() => voiceEngineRef?.current?.toggleMic()}
                    onStopSpeaking={() => voiceEngineRef?.current?.stopSpeaking()}
                    onToggleSpeechOutput={() => voiceEngineRef?.current?.toggleSpeechOutput()}
                    onCollapse={() => onSetVoiceDockOpen?.(false)}
                    extraAction={computerToast}
                    muteShortcut={shortcutLabels?.mute}
                    speakerShortcut={shortcutLabels?.speaker}
                    assistantShortcut={shortcutLabels?.assistant}
                  />
                </div>
              </div>
            )}

            <div className="relative px-4 pt-3 pb-2.5 space-y-2">
              {voiceSnapshot && !showInlineVoiceDock && (
                <div className="absolute top-2.5 right-3 z-10">
                  <Tooltip label="Show Voice Dock" shortcut={shortcutLabels?.assistant} align="right">
                    <button
                      type="button"
                      onClick={() => onSetVoiceDockOpen?.(true)}
                      aria-label="Show Live Voice dock"
                      className="p-1 rounded-md text-[#A1A1AA] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:text-[#6E6E6E] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                  </Tooltip>
                </div>
              )}

              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isListening
                    ? 'Speak — text types here live...'
                    : isFinalizing
                      ? 'Finalizing transcription...'
                      : voiceSnapshot?.isListening
                        ? 'Ask anything, speak, or run a Mac command...'
                        : 'Ask anything or run a Mac command...'
                }
                rows={1}
                className={`w-full bg-transparent resize-none text-[14px] leading-relaxed text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] dark:placeholder-[#6E6E6E] focus:outline-none font-sans max-h-40 min-h-[26px] ${
                  voiceSnapshot && !showInlineVoiceDock ? 'pr-7' : ''
                }`}
              />

              <div className="flex items-center justify-between gap-2 select-none">
                <div className="flex items-center gap-1">
                  <Tooltip label="Search Web" align="left">
                    <button
                      type="button"
                      onClick={handleSearchPrefix}
                      aria-label="Search the web"
                      className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <Globe className="w-4 h-4" />
                    </button>
                  </Tooltip>

                  <Tooltip
                    label={
                      bayState.paused && bayState.activeBay === 'app'
                        ? 'Cursor paused — click to turn off'
                        : computerMode && bayState.departed && bayState.activeBay === 'app'
                          ? 'Cursor out on screen'
                          : computerMode
                            ? 'Turn off Computer Control'
                            : 'Computer Control'
                    }
                    shortcut={shortcutLabels?.computer}
                  >
                    <button
                      id={CURSOR_ANCHOR_ID}
                      type="button"
                      onClick={() => void toggleComputerMode()}
                      aria-label={computerMode ? 'Disable Computer Control' : 'Enable Computer Control'}
                      className={`relative p-1.5 rounded-lg transition-all duration-200 cursor-pointer ${
                        !computerMode
                          ? 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
                          : bayState.departed && bayState.activeBay === 'app'
                            ? bayState.paused
                              ? 'border border-dashed border-[#F59E0B] bg-[#FFFBEB]/60 dark:bg-[#2A2010]/60 text-[#B45309] dark:text-[#FBBF24]'
                              : 'border border-dashed border-[#A1A1AA]/70 dark:border-[#52525B] bg-[#F4EFEA]/60 dark:bg-[#262626]/50 text-[#71717A]'
                            : `bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717] ${
                                bayState.justDocked && bayState.activeBay === 'app' ? 'scale-110' : 'scale-100'
                              }`
                      }`}
                    >
                      <MousePointer2
                        className={`w-4 h-4 transition-all duration-200 ${
                          computerMode && bayState.departed && bayState.activeBay === 'app'
                            ? 'opacity-25 scale-90'
                            : 'opacity-100 scale-100'
                        }`}
                      />
                      {computerMode && (
                        <span
                          className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full transition-colors ${
                            bayState.paused
                              ? 'bg-[#F59E0B]'
                              : bayState.departed && bayState.activeBay === 'app'
                                ? 'bg-[#A1A1AA]'
                                : 'bg-[#10B981]'
                          }`}
                        />
                      )}
                    </button>
                  </Tooltip>

                  {(isListening || isFinalizing) && (
                    <div
                      className="inline-flex items-center pl-1.5"
                      aria-label={isFinalizing ? 'Finalizing dictation' : 'Live dictation active'}
                    >
                      <DictationWaveLine
                        isListening={isListening}
                        isFinalizing={isFinalizing}
                        audioLevelRef={audioLevelRef}
                        isSpeechDetectedRef={isSpeechDetectedRef}
                      />
                    </div>
                  )}

                  {/* Fallback placement when Voice Dock is collapsed */}
                  {!showInlineVoiceDock && computerToast}
                </div>

                <div className="flex items-center gap-1.5">
                  <ModelDropdown
                    selectedProvider={selectedProvider}
                    onSelectProvider={setSelectedProvider}
                    size="sm"
                    direction="up"
                    variant="ghost"
                  />

                  <Tooltip
                    label={
                      isFinalizing
                        ? 'Finalizing...'
                        : isListening
                          ? 'Stop recording'
                          : 'Live dictation'
                    }
                    shortcut={shortcutLabels?.recording}
                  >
                    <button
                      type="button"
                      onClick={toggleListening}
                      disabled={isFinalizing}
                      aria-label={isListening ? 'Stop live dictation' : 'Live voice dictation'}
                      className={`p-1.5 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                        isListening
                          ? 'bg-[#FEE2E2] text-[#DC2626] animate-pulse dark:bg-[#3A1C1C] dark:text-[#F87171]'
                          : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
                      }`}
                    >
                      {isFinalizing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isListening ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Mic className="w-4 h-4" />
                      )}
                    </button>
                  </Tooltip>

                  {voiceSnapshot && (
                    <Tooltip
                      label={
                        !voiceSnapshot.isListening
                          ? 'Start Live Voice'
                          : voiceDockOpen
                            ? 'Hide Voice Dock'
                            : 'Show Voice Dock'
                      }
                      shortcut={shortcutLabels?.assistant}
                    >
                      <button
                        type="button"
                        onClick={handleToggleLiveVoiceButton}
                        aria-label="Toggle Live Voice"
                        className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer border ${
                          voiceSnapshot.isRecording
                            ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA] dark:bg-[#2A1414] dark:text-[#F87171] dark:border-[#522222]'
                            : isVoiceWorking
                              ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] dark:bg-[#172554]/70 dark:text-[#60A5FA] dark:border-[#1E3A8A]'
                              : voiceSnapshot.isListening
                                ? 'bg-[#F4EFEA] text-[#18181B] border-[#E5DFD5] hover:bg-[#EAE2D5] dark:bg-[#2A2A2A] dark:text-[#ECECEC] dark:border-[#3A3A3A] dark:hover:bg-[#333333]'
                                : 'bg-transparent text-[#71717A] border-transparent hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
                        }`}
                      >
                        <ComposerVoiceWaveIcon snapshot={voiceSnapshot} />
                      </button>
                    </Tooltip>
                  )}

                  {isStreaming || computerRunning ? (
                    <Tooltip label={computerRunning ? 'Stop control' : 'Stop response'} align="right">
                      <button
                        type="button"
                        onClick={handleStopResponse}
                        aria-label={computerRunning ? 'Stop computer control' : 'Stop response'}
                        className="w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                      </button>
                    </Tooltip>
                  ) : (
                    <Tooltip label="Send" align="right">
                      <button
                        type="button"
                        onClick={() => handleSend()}
                        disabled={!input.trim()}
                        aria-label="Send message"
                        className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                          input.trim()
                            ? 'bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer'
                            : 'bg-[#EBE5DC] text-[#A1A1AA] dark:bg-[#2F2F2F] dark:text-[#6E6E6E] cursor-not-allowed'
                        }`}
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
