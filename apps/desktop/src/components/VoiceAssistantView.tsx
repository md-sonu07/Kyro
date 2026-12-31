import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  SquarePen,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ModelDropdown } from './ModelDropdown';
import { VoiceDropdown } from './VoiceDropdown';
import { ChatMessageItem } from './ChatMessageItem';
import { parseThinkingContent } from './ThinkingBlock';
import {
  executeCommand,
  streamChatMessage,
  getTTSVoices,
  synthesizeSpeechWithMeta,
  SynthesizeSpeechResult,
  transcribeAudio,
  loadStoredSettings,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
  TTSVoiceInfo,
} from '../services/api';
import {
  runComputerControl,
  stopComputerControl,
} from '../services/computer';
import { ChatMessage, ChatSession } from '../types';

type ListenMode = 'handsfree' | 'wakeword' | 'ptt';

interface DialogueMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  time: string;
  intent?: string;
  action?: string;
  latency?: number;
  isStreaming?: boolean;
}

export interface LiveVoiceState {
  visible: boolean;
  phase: 'listening' | 'recording' | 'transcribing' | 'thinking' | 'speaking';
  label: string;
}

export interface BackgroundVoiceTurn {
  userMsgId: string;
  assistantMsgId: string;
  userText: string;
  assistantText: string;
  timestamp: string;
  intent?: string;
  action?: string;
  latency?: number;
  provider: string;
  isDone: boolean;
}

interface VoiceAssistantViewProps {
  isActiveView?: boolean;
  onBackToChat: () => void;
  onNewChat?: () => void;
  onSaveSession?: (session: ChatSession) => void;
  activeSession?: ChatSession | null;
  onLiveStateChange?: (state: LiveVoiceState) => void;
  onNotchStateChange?: (state: LiveVoiceState) => void;
  onBackgroundTurn?: (turn: BackgroundVoiceTurn) => void;
  stopSignal?: number;
}

const LISTEN_MODE_OPTIONS: Array<{ value: ListenMode; label: string }> = [
  { value: 'handsfree', label: 'Hands-Free' },
  { value: 'wakeword', label: 'Wake Word' },
  { value: 'ptt', label: 'Push-to-Talk' },
];

const DEFAULT_VOICES: TTSVoiceInfo[] = [
  {
    id: 'en-US-JennyNeural',
    name: 'Jenny (EN)',
    gender: 'Female',
    language: 'en-US',
    accent: 'US',
    description: 'Clear conversational voice',
  },
  {
    id: 'en-US-GuyNeural',
    name: 'Guy (EN)',
    gender: 'Male',
    language: 'en-US',
    accent: 'US',
    description: 'Warm male voice',
  },
  {
    id: 'hi-IN-MadhurNeural',
    name: 'Madhur (HI)',
    gender: 'Male',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Natural Hindi male voice',
  },
  {
    id: 'hi-IN-SwaraNeural',
    name: 'Swara (HI)',
    gender: 'Female',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Clear Hindi female voice',
  },
  {
    id: 'en-US-AvaMultilingualNeural',
    name: 'Ava (HI + EN)',
    gender: 'Female',
    language: 'multilingual',
    accent: 'Multi',
    description: 'Bilingual Hindi/English voice',
  },
];

function stripEdgePunct(value: string): string {
  return value.replace(/^[\s.,!?;:।"'`]+|[\s.,!?;:।"'`]+$/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Module-level guard so StrictMode/HMR never leaves two mic loops running concurrently
let activeGlobalMicCleanup: (() => void) | null = null;

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function matchWakeWord(
  transcript: string,
  configuredWakeWord: string
): { matched: boolean; remainder: string } {
  const cleaned = stripEdgePunct(transcript.trim());
  if (!cleaned) return { matched: false, remainder: '' };

  const custom = stripEdgePunct((configuredWakeWord || '').trim());
  const candidates = [
    custom,
    // Common English & TinyASR phonetic variants for "Hey Cairo / Hey Kyro"
    'hey kyro',
    'hay kyro',
    'hey cairo',
    'hay cairo',
    'hey kairo',
    'hay kairo',
    'hey kiro',
    'hay kiro',
    'may kyro',
    'may cairo',
    'may kiro',
    'hey arrow',
    'ay cairo',
    'ay kyro',
    'hey chairo',
    'a chairo',
    'a cairo',
    'a caro',
    'a kyro',
    'a kiro',
    'a kero',
    'a karo',
    'ek arrow',
    'ek airo',
    'ek ayro',
    'ek cairo',
    'ek kyro',
    'hi kyro',
    'hi cairo',
    'hi kairo',
    'hi kiro',
    'hello kyro',
    'hello cairo',
    'hello kairo',
    'ok kyro',
    'okay kyro',
    'ok cairo',
    'okay cairo',
    'hey kyra',
    'hey karo',
    'hey kero',
    'hey caro',
    'hey kylo',
    'hey chiro',
    'hey gyro',
    'kyro',
    'cairo',
    'kairo',
    'kiro',
    'chairo',
    'nikairo',
    'ek iro',
    'hey iro',
    'arrow',
    // Common Hindi / Devanagari & TinyASR Indian-accent variants
    'हे कायरो',
    'हे काइरो',
    'हे कैरो',
    'हे केरो',
    'हे किरो',
    'हे कीरो',
    'हे काहिरा',
    'हे काइरा',
    'हे कैरा',
    'हे एका हिरवा',
    'हे काय रो',
    'एक आए रो',
    'एक आयरो',
    'एक कायरो',
    'एक कैरो',
    'एक काइरो',
    'एक केरो',
    'एक किरो',
    'एक arrow',
    'हाय कायरो',
    'हाय कैरो',
    'हेलो कायरो',
    'हेलो कैरो',
    'ओके कायरो',
    'ओके कैरो',
    'ए कायरो',
    'ए कैरो',
    'कायरो',
    'काइरो',
    'कैरो',
    'केरो',
    'किरो',
    'कीरो',
    'काहिरा',
    'काइरा',
    'कैरा',
    'काइरॉ',
    'काईरो',
    'कहीरो',
    'कायरों',
    'कैरों',
  ].filter(Boolean);

  for (const phrase of candidates) {
    const re = new RegExp(`^${escapeRegExp(phrase)}[,\\s.!?।:;-]*`, 'i');
    const match = cleaned.match(re);
    if (match) {
      const remainder = stripEdgePunct(cleaned.slice(match[0].length)).replace(/^(?:और|or|and)[,\s]+/i, '');
      return { matched: true, remainder: stripEdgePunct(remainder) };
    }
  }

  // Fuzzy fallback: greeting prefix + token within edit distance <= 2 of cairo/kyro/kairo/kiro
  const words = cleaned.split(/\s+/);
  const greetingSet = new Set([
    'hey', 'hay', 'hi', 'hii', 'he', 'hello', 'ok', 'okay', 'a', 'eh', 'ey', 'may', 'ay', 'ai', 'ek',
    'हे', 'हाय', 'हेलो', 'ओके', 'ए', 'एक',
  ]);
  const targets = ['kyro', 'cairo', 'kairo', 'kiro', 'chairo', 'karo', 'kero', 'caro', 'arrow'];
  if (words.length >= 2) {
    const first = stripEdgePunct(words[0]).toLowerCase();
    const second = stripEdgePunct(words[1]).toLowerCase();
    if (greetingSet.has(first) && second.length >= 3 && second.length <= 7) {
      const isClose = targets.some((t) => editDistance(second, t) <= 2);
      if (isClose) {
        const remainder = stripEdgePunct(words.slice(2).join(' '));
        return { matched: true, remainder };
      }
    }
  }

  return { matched: false, remainder: '' };
}

function encodeMonoWav(chunks: Float32Array[], inputSampleRate: number): Blob {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(totalLen / ratio));

  // Merge chunks into a single Float32Array
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  // Downsample to 16kHz mono PCM16 + write 44-byte RIFF/WAVE header
  const buffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buffer);
  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // linear PCM
  view.setUint16(22, 1, true);  // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true);  // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, outLen * 2, true);

  let writePos = 44;
  for (let i = 0; i < outLen; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(totalLen, Math.floor((i + 1) * ratio) || start + 1);
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += merged[j];
      count += 1;
    }
    const sample = Math.max(-1, Math.min(1, count > 0 ? sum / count : merged[start] || 0));
    view.setInt16(writePos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    writePos += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function playWakeChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
    setTimeout(() => ctx.close().catch(() => {}), 300);
  } catch {
    // ignore audio chime errors
  }
}

const VALID_LISTEN_MODES: ListenMode[] = ['handsfree', 'wakeword', 'ptt'];

function parseListenMode(value: unknown): ListenMode {
  return typeof value === 'string' && VALID_LISTEN_MODES.includes(value as ListenMode)
    ? (value as ListenMode)
    : 'handsfree';
}

function persistVoicePrefs(patch: { voiceMicMuted?: boolean; voiceListenMode?: ListenMode }): void {
  const current = loadStoredSettings() || {};
  saveStoredSettings({ ...current, ...patch });
}

function isComputerControlIntent(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith('computer:') || lower.startsWith('screen:')) return true;
  const patterns = [
    /\b(?:click|double[- ]click|right[- ]click|tap|press)\b\s+(?:on\s+|the\s+|my\s+)?/,
    /\b(?:move|point|drag|scroll)\b.*\b(?:cursor|arrow|mouse|screen|page|down|up|settings|button|tab|window)\b/,
    /\bpoint\s+at\b/,
    /\bon\s+(?:my\s+|the\s+)?screen\b/,
    /\btype\b.+\b(?:in|into|inside|on)\b/,
    /\b(?:go to|switch to|open)\s+(?:settings|projects|tasks|agents|voice assistant|customize)\b/,
    /\bscroll\s+(?:down|up|left|right)\b/,
    /\bcontrol\s+my\s+(?:mac|computer|screen)\b/,
    /\bscreen\s+par\b/,
    /(?:क्लिक|स्क्रॉल|कर्सर|एरो|स्क्रीन\s+पर)/,
  ];
  return patterns.some((re) => re.test(lower));
}

function isStopComputerIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase());
  return ['stop', 'stop control', 'cancel', 'ruko', 'रुको', 'बंद करो'].includes(lower);
}

function pickWakeGreeting(transcript: string): string {
  const hasDevanagari = /[\u0900-\u097F]/.test(transcript);
  if (hasDevanagari) {
    return 'हाँ, बताइए, मैं आपकी क्या मदद कर सकता हूँ?';
  }
  return 'How can I help you?';
}

export const VoiceAssistantView: React.FC<VoiceAssistantViewProps> = ({
  isActiveView = true,
  onBackToChat,
  onNewChat,
  onSaveSession,
  activeSession,
  onLiveStateChange,
  onNotchStateChange,
  onBackgroundTurn,
  stopSignal = 0,
}) => {
  const initialSettings = loadStoredSettings();

  const [sessionId, setSessionId] = useState<string>(activeSession?.id || `voice-${Date.now()}`);
  const [sessionCreatedAt, setSessionCreatedAt] = useState<number>(activeSession?.createdAt || Date.now());
  const [listenMode, setListenMode] = useState<ListenMode>(() =>
    parseListenMode(initialSettings?.voiceListenMode)
  );
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const [isListening, setIsListening] = useState<boolean>(
    () => initialSettings?.voiceMicMuted !== true
  );
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isAwake, setIsAwake] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [voiceSpeechEnabled, setVoiceSpeechEnabled] = useState<boolean>(
    () => initialSettings?.autoSpeak ?? true
  );
  const [wakeWord, setWakeWord] = useState<string>(
    () => initialSettings?.wakeWord || 'Hey Kyro'
  );
  const [silenceTimeoutMs, setSilenceTimeoutMs] = useState<number>(() => {
    const val = Number(initialSettings?.silenceTimeoutMs);
    return Number.isFinite(val) ? Math.min(2000, Math.max(500, val)) : 900;
  });
  const [ttsProvider, setTtsProvider] = useState<string>(
    () => initialSettings?.ttsProvider || 'auto'
  );
  const [textInput, setTextInput] = useState('');
  const [availableVoices, setAvailableVoices] = useState<TTSVoiceInfo[]>(DEFAULT_VOICES);
  const [selectedVoice, setSelectedVoice] = useState<string>(
    () => initialSettings?.selectedVoice || 'en-US-JennyNeural'
  );
  const [selectedProvider, setSelectedProvider] = useState<string>(
    activeSession?.provider || initialSettings?.activeProvider || 'gemini'
  );
  const [userName, setUserName] = useState<string>(() => initialSettings?.userName || 'Danish');
  const [audioLevel, setAudioLevel] = useState(0);
  const [dialogue, setDialogue] = useState<DialogueMessage[]>(() => {
    if (activeSession && activeSession.messages.length > 0) {
      return activeSession.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        time: m.timestamp,
        intent: m.intentType,
        action: m.actionExecuted,
        latency: m.executionTimeMs,
      }));
    }
    return [];
  });

  // Live refs so async MediaRecorder/Audio/VAD callbacks never read stale values
  const mountedRef = useRef(true);
  const isActiveViewRef = useRef(isActiveView);
  const activeSessionRef = useRef<ChatSession | null | undefined>(activeSession);
  const onBackgroundTurnRef = useRef(onBackgroundTurn);
  const keepAwakeAfterSpeechRef = useRef(false);
  const listenModeRef = useRef<ListenMode>(listenMode);
  const isListeningRef = useRef(isListening);
  const isRecordingRef = useRef(false);
  const isPassiveWakeCaptureRef = useRef(false);
  const isTranscribingRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isProcessingRef = useRef(false);
  const selectedProviderRef = useRef(selectedProvider);
  const selectedVoiceRef = useRef(selectedVoice);
  const ttsProviderRef = useRef(ttsProvider);
  const voiceSpeechEnabledRef = useRef(voiceSpeechEnabled);
  const wakeWordRef = useRef(wakeWord);
  const silenceTimeoutRef = useRef(silenceTimeoutMs);
  const dialogueRef = useRef<DialogueMessage[]>(dialogue);
  const awakeUntilRef = useRef(0);
  const cooldownUntilRef = useRef(0);
  const statusNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const speechEpochRef = useRef(0);
  const speechAbortRef = useRef<AbortController | null>(null);
  const speechQueueRef = useRef<Array<{ text: string; audioPromise: Promise<SynthesizeSpeechResult>; epoch: number }>>([]);
  const speechDrainingRef = useRef(false);
  const speechStreamOpenRef = useRef(false);
  const spokenCursorRef = useRef(0);
  const turnLockedVoiceRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const preRollChunksRef = useRef<Float32Array[]>([]);
  const preRollSamplesRef = useRef(0);
  const pcmCaptureChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(48000);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const speechStartTimeRef = useRef(0);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const dialogueEndRef = useRef<HTMLDivElement>(null);
  const handleVoiceCommandRef = useRef<(text: string) => Promise<void>>(async () => {});
  const processRecordedBlobRef = useRef<
    (blob: Blob, duration: number, passiveWake?: boolean) => Promise<void>
  >(async () => {});

  // Sync refs
  useEffect(() => { isActiveViewRef.current = isActiveView; }, [isActiveView]);
  useEffect(() => { activeSessionRef.current = activeSession; }, [activeSession]);
  useEffect(() => { onBackgroundTurnRef.current = onBackgroundTurn; }, [onBackgroundTurn]);
  useEffect(() => { listenModeRef.current = listenMode; }, [listenMode]);
  useEffect(() => { isListeningRef.current = isListening; }, [isListening]);
  useEffect(() => { isSpeakingRef.current = isSpeaking; }, [isSpeaking]);
  useEffect(() => { isProcessingRef.current = isProcessing; }, [isProcessing]);
  useEffect(() => { selectedProviderRef.current = selectedProvider; }, [selectedProvider]);
  useEffect(() => { selectedVoiceRef.current = selectedVoice; }, [selectedVoice]);
  useEffect(() => { ttsProviderRef.current = ttsProvider; }, [ttsProvider]);
  useEffect(() => { voiceSpeechEnabledRef.current = voiceSpeechEnabled; }, [voiceSpeechEnabled]);
  useEffect(() => { wakeWordRef.current = wakeWord; }, [wakeWord]);
  useEffect(() => { silenceTimeoutRef.current = silenceTimeoutMs; }, [silenceTimeoutMs]);
  useEffect(() => { dialogueRef.current = dialogue; }, [dialogue]);

  const flashStatusNote = useCallback((msg: string, ms = 2500) => {
    if (statusNoteTimerRef.current) clearTimeout(statusNoteTimerRef.current);
    setStatusNote(msg);
    statusNoteTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setStatusNote(null);
    }, ms);
  }, []);

  const clearSafetyGuard = useCallback(() => {
    if (safetyGuardTimerRef.current) {
      clearTimeout(safetyGuardTimerRef.current);
      safetyGuardTimerRef.current = null;
    }
  }, []);

  const stopRecordingQuietly = useCallback((discard = false) => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    const wasPassive = isPassiveWakeCaptureRef.current;
    isPassiveWakeCaptureRef.current = false;
    if (mountedRef.current && !wasPassive) setIsRecording(false);

    if (pcmCaptureChunksRef.current.length > 0) {
      const captured = pcmCaptureChunksRef.current;
      pcmCaptureChunksRef.current = [];
      const duration = Date.now() - speechStartTimeRef.current;
      if (!discard) {
        const wavBlob = encodeMonoWav(captured, sampleRateRef.current || 48000);
        void processRecordedBlobRef.current(wavBlob, duration, wasPassive);
      }
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
  }, []);

  const finishProcessing = useCallback(() => {
    clearSafetyGuard();
    isProcessingRef.current = false;
    isTranscribingRef.current = false;
    if (mountedRef.current) {
      setIsProcessing(false);
      setIsTranscribing(false);
    }
  }, [clearSafetyGuard]);

  const stopSpeaking = useCallback(() => {
    speechEpochRef.current += 1;
    speechStreamOpenRef.current = false;
    speechDrainingRef.current = false;
    speechQueueRef.current = [];
    if (speechAbortRef.current) {
      speechAbortRef.current.abort();
      speechAbortRef.current = null;
    }
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
      } catch {}
      currentAudioRef.current = null;
    }
    if (currentAudioUrlRef.current) {
      URL.revokeObjectURL(currentAudioUrlRef.current);
      currentAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    cooldownUntilRef.current = Date.now() + 700;
    if (keepAwakeAfterSpeechRef.current) {
      keepAwakeAfterSpeechRef.current = false;
      awakeUntilRef.current = Date.now() + 15000;
      if (mountedRef.current) setIsAwake(true);
    }
    if (mountedRef.current) setIsSpeaking(false);
    finishProcessing();
  }, [finishProcessing]);

  const startSafetyGuard = useCallback(() => {
    clearSafetyGuard();
    safetyGuardTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      if (isSpeakingRef.current || isProcessingRef.current || isTranscribingRef.current) {
        stopSpeaking();
      }
    }, 25000);
  }, [clearSafetyGuard, stopSpeaking]);

  // Load voices & sync Settings live
  useEffect(() => {
    getTTSVoices()
      .then((voices) => {
        if (voices && voices.length > 0 && mountedRef.current) {
          setAvailableVoices(voices);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (!s) return;
      setUserName(s.userName || 'Danish');
      if (s.selectedVoice) setSelectedVoice(s.selectedVoice);
      if (s.ttsProvider) setTtsProvider(s.ttsProvider);
      if (typeof s.autoSpeak === 'boolean') setVoiceSpeechEnabled(s.autoSpeak);
      if (s.wakeWord) setWakeWord(s.wakeWord);
      if (Number.isFinite(Number(s.silenceTimeoutMs))) {
        setSilenceTimeoutMs(Math.min(2000, Math.max(500, Number(s.silenceTimeoutMs))));
      }
      if (typeof s.voiceMicMuted === 'boolean') {
        const shouldListen = !s.voiceMicMuted;
        setIsListening(shouldListen);
        isListeningRef.current = shouldListen;
      }
      if (s.voiceListenMode) {
        const parsedMode = parseListenMode(s.voiceListenMode);
        setListenMode(parsedMode);
        listenModeRef.current = parsedMode;
      }
      if (!activeSession && s.activeProvider) setSelectedProvider(s.activeProvider);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, [activeSession]);

  const lastActiveSessionIdRef = useRef<string | null>(activeSession?.id || null);

  useEffect(() => {
    const nextId = activeSession?.id || null;
    if (activeSession && (isActiveView || activeSession.mode === 'voice')) {
      setSessionId(activeSession.id);
      setSessionCreatedAt(activeSession.createdAt || Date.now());
      setSelectedProvider(activeSession.provider || 'gemini');
      setDialogue(
        activeSession.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          time: m.timestamp,
          intent: m.intentType,
          action: m.actionExecuted,
          latency: m.executionTimeMs,
        }))
      );
      lastActiveSessionIdRef.current = nextId;
    } else if (!activeSession && lastActiveSessionIdRef.current !== null) {
      // Sidebar "New chat" cleared activeSession -> start fresh voice conversation
      setSessionId(`voice-${Date.now()}`);
      setSessionCreatedAt(Date.now());
      dialogueRef.current = [];
      setDialogue([]);
      lastActiveSessionIdRef.current = null;
    }
  }, [activeSession, isActiveView]);

  useEffect(() => {
    if (!isActiveView) return;
    dialogueEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [dialogue, isRecording, isTranscribing, isActiveView]);

  // Keep mic tracks enabled whenever in background (Chat mode) so wake word works anywhere
  useEffect(() => {
    if (!micStreamRef.current) return;
    const shouldEnable = !isActiveView || listenMode !== 'ptt' || isListening;
    micStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = shouldEnable;
    });
  }, [isActiveView, listenMode, isListening]);

  // Handle stop signal from floating top-right pill
  const lastStopSignalRef = useRef(stopSignal);
  useEffect(() => {
    if (stopSignal !== lastStopSignalRef.current) {
      lastStopSignalRef.current = stopSignal;
      keepAwakeAfterSpeechRef.current = false;
      awakeUntilRef.current = 0;
      setIsAwake(false);
      stopRecordingQuietly();
      stopSpeaking();
    }
  }, [stopSignal, stopRecordingQuietly, stopSpeaking]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (modeMenuRef.current && !modeMenuRef.current.contains(e.target as Node)) {
        setIsModeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Keep awake state indicator accurate (both wakeword mode & background Chat mode)
  useEffect(() => {
    if (listenMode !== 'wakeword' && isActiveView) {
      setIsAwake(false);
      return;
    }
    const timer = setInterval(() => {
      const awakeNow = Date.now() < awakeUntilRef.current;
      setIsAwake(awakeNow);
    }, 300);
    return () => clearInterval(timer);
  }, [listenMode, isActiveView]);

  // Report compact live state to App for top-right floating indicator (Chat) and macOS notch HUD (when window is hidden)
  useEffect(() => {
    let activeState: LiveVoiceState;
    if (isSpeaking) {
      activeState = { visible: true, phase: 'speaking', label: 'Speaking...' };
    } else if (isTranscribing) {
      activeState = { visible: true, phase: 'transcribing', label: 'Transcribing...' };
    } else if (isProcessing) {
      activeState = { visible: true, phase: 'thinking', label: 'Thinking...' };
    } else if (isRecording) {
      activeState = { visible: true, phase: 'recording', label: 'Recording...' };
    } else if (isAwake) {
      activeState = { visible: true, phase: 'listening', label: 'Listening...' };
    } else {
      activeState = { visible: false, phase: 'listening', label: '' };
    }

    if (onLiveStateChange) {
      if (isActiveView) {
        onLiveStateChange({ visible: false, phase: 'listening', label: '' });
      } else {
        onLiveStateChange(activeState);
      }
    }

    if (onNotchStateChange) {
      // On hidden/minimized window, also show Listening when unmuted on Voice Assistant tab
      if (!activeState.visible && isActiveView && isListening && listenMode !== 'ptt') {
        onNotchStateChange({
          visible: true,
          phase: 'listening',
          label: listenMode === 'wakeword' ? `Waiting for "${wakeWord}"` : 'Listening...',
        });
      } else {
        onNotchStateChange(activeState);
      }
    }
  }, [
    isActiveView,
    isSpeaking,
    isTranscribing,
    isProcessing,
    isRecording,
    isAwake,
    isListening,
    listenMode,
    wakeWord,
    onLiveStateChange,
    onNotchStateChange,
  ]);

  const cleanForSpeech = useCallback((raw: string) => {
    const parsed = parseThinkingContent(raw);
    return (parsed.answer || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/[*#`_~>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }, []);

  const drainSpeechQueue = useCallback(
    async (epoch: number) => {
      if (speechDrainingRef.current) return;
      speechDrainingRef.current = true;

      try {
        while (mountedRef.current && speechEpochRef.current === epoch) {
          const item = speechQueueRef.current.shift();
          if (!item) {
            if (!speechStreamOpenRef.current) break;
            // Wait briefly for next streamed sentence from LLM
            await new Promise((r) => setTimeout(r, 80));
            continue;
          }
          if (item.epoch !== epoch) continue;

          isSpeakingRef.current = true;
          if (mountedRef.current) setIsSpeaking(true);
          startSafetyGuard();

          const res = await item.audioPromise;
          if (!mountedRef.current || speechEpochRef.current !== epoch) break;

          await new Promise<void>((resolve) => {
            const finishChunk = () => {
              if (currentAudioUrlRef.current) {
                URL.revokeObjectURL(currentAudioUrlRef.current);
                currentAudioUrlRef.current = null;
              }
              currentAudioRef.current = null;
              resolve();
            };

            const fallbackBrowser = () => {
              if (
                !mountedRef.current ||
                speechEpochRef.current !== epoch ||
                typeof window === 'undefined' ||
                !window.speechSynthesis
              ) {
                finishChunk();
                return;
              }
              const s = loadStoredSettings();
              const utterance = new SpeechSynthesisUtterance(item.text.slice(0, 400));
              utterance.rate = typeof s?.speechSpeed === 'number' ? s.speechSpeed : 1.05;
              utterance.pitch = typeof s?.speechPitch === 'number' ? s.speechPitch : 1.0;
              utterance.onend = () => finishChunk();
              utterance.onerror = () => finishChunk();
              window.speechSynthesis.speak(utterance);
            };

            if (res.blob && res.blob.size > 0) {
              const storedSpeed = loadStoredSettings()?.speechSpeed;
              const audioUrl = URL.createObjectURL(res.blob);
              const audio = new Audio(audioUrl);
              if (typeof storedSpeed === 'number') audio.playbackRate = storedSpeed;
              currentAudioRef.current = audio;
              currentAudioUrlRef.current = audioUrl;
              audio.onended = () => finishChunk();
              audio.onerror = () => fallbackBrowser();
              audio.play().catch(() => fallbackBrowser());
            } else {
              fallbackBrowser();
            }
          });
        }
      } finally {
        if (speechEpochRef.current === epoch) {
          speechDrainingRef.current = false;
          if (speechQueueRef.current.length === 0 && !speechStreamOpenRef.current) {
            stopSpeaking();
          }
        }
      }
    },
    [startSafetyGuard, stopSpeaking]
  );

  const enqueueSpeechSentence = useCallback(
    (sentence: string, epoch: number) => {
      if (!voiceSpeechEnabledRef.current) return;
      const trimmed = sentence.trim();
      // Skip bare punctuation chunks like ")" or "."
      if (!trimmed || !/[a-zA-Z0-9\u0900-\u097F]/.test(trimmed) || speechEpochRef.current !== epoch) {
        return;
      }
      if (!speechAbortRef.current) {
        speechAbortRef.current = new AbortController();
      }
      // Start synthesizing immediately so sentence #2 is ready while sentence #1 plays
      const audioPromise = synthesizeSpeechWithMeta(
        trimmed.slice(0, 420),
        turnLockedVoiceRef.current || selectedVoiceRef.current || 'en-US-JennyNeural',
        ttsProviderRef.current || 'auto',
        speechAbortRef.current.signal
      ).then((res) => {
        // Lock the resolved voice for the rest of this turn so speaker never changes mid-reply
        if (!turnLockedVoiceRef.current && res.voice && speechEpochRef.current === epoch) {
          turnLockedVoiceRef.current = res.voice;
        }
        return res;
      });
      speechQueueRef.current.push({ text: trimmed, audioPromise, epoch });
      void drainSpeechQueue(epoch);
    },
    [drainSpeechQueue]
  );

  const resetAndStartSpeechStream = useCallback(() => {
    speechEpochRef.current += 1;
    if (speechAbortRef.current) {
      speechAbortRef.current.abort();
    }
    speechAbortRef.current = new AbortController();
    speechQueueRef.current = [];
    speechDrainingRef.current = false;
    speechStreamOpenRef.current = true;
    spokenCursorRef.current = 0;
    turnLockedVoiceRef.current = null;
    return speechEpochRef.current;
  }, []);

  const feedSpeechStream = useCallback(
    (fullRawText: string, epoch: number, flushAll = false) => {
      if (!voiceSpeechEnabledRef.current || speechEpochRef.current !== epoch) return;
      // Do not start reading until any <think> block is closed
      if (/<think>/i.test(fullRawText) && !/<\/think>/i.test(fullRawText)) return;

      const cleaned = cleanForSpeech(fullRawText);
      if (cleaned.length <= spokenCursorRef.current) return;

      const pending = cleaned.slice(spokenCursorRef.current);
      if (flushAll) {
        spokenCursorRef.current = cleaned.length;
        if (pending.trim()) enqueueSpeechSentence(pending.trim(), epoch);
        return;
      }

      // Split on natural sentence boundaries (. ! ? । \n) so playback starts right away
      const sentenceRe = /([^.!?।\n]{12,}[.!?।\n]+)/g;
      let match: RegExpExecArray | null;
      let consumed = 0;
      while ((match = sentenceRe.exec(pending)) !== null) {
        const piece = match[1].trim();
        if (piece.length >= 10) {
          enqueueSpeechSentence(piece, epoch);
          consumed = match.index + match[1].length;
        }
      }
      // For ultra-responsive Skydive-like voice replies, flush the first clause on comma/colon once >= 24 chars
      if (consumed === 0 && spokenCursorRef.current === 0 && pending.length >= 24) {
        const clauseMatch = pending.match(/^([^,;:\n]{20,}[,;:])\s+/);
        if (clauseMatch) {
          enqueueSpeechSentence(clauseMatch[1].trim(), epoch);
          consumed = clauseMatch[0].length;
        }
      }
      if (consumed > 0) {
        spokenCursorRef.current += consumed;
      }
    },
    [cleanForSpeech, enqueueSpeechSentence]
  );

  const speakText = useCallback(
    async (text: string, keepAwake = false) => {
      if (!voiceSpeechEnabledRef.current) {
        if (keepAwake) {
          awakeUntilRef.current = Date.now() + 15000;
          if (mountedRef.current) setIsAwake(true);
        }
        cooldownUntilRef.current = Date.now() + 400;
        finishProcessing();
        return;
      }

      const spokenContent = cleanForSpeech(text);
      if (!spokenContent) {
        if (keepAwake) {
          awakeUntilRef.current = Date.now() + 15000;
          if (mountedRef.current) setIsAwake(true);
        }
        cooldownUntilRef.current = Date.now() + 400;
        finishProcessing();
        return;
      }

      stopSpeaking();
      // Set keepAwake AFTER stopSpeaking so the greeting end refreshes the 15s listening window
      keepAwakeAfterSpeechRef.current = keepAwake;
      const epoch = resetAndStartSpeechStream();
      speechStreamOpenRef.current = false;
      enqueueSpeechSentence(spokenContent.slice(0, 600), epoch);
    },
    [cleanForSpeech, enqueueSpeechSentence, finishProcessing, resetAndStartSpeechStream, stopSpeaking]
  );

  const convertDialogueToMessages = (items: DialogueMessage[]): ChatMessage[] =>
    items.map((d) => ({
      id: d.id,
      role: d.role,
      content: d.content,
      timestamp: d.time,
      provider: selectedProviderRef.current,
      intentType: d.intent,
      actionExecuted: d.action,
      executionTimeMs: d.latency,
    }));

  const persistSession = useCallback(
    (items: DialogueMessage[], provider: string) => {
      if (!onSaveSession || items.length === 0) return;
      const messages = convertDialogueToMessages(items);
      const firstUser = messages.find((m) => m.role === 'user');
      const lastAsst = [...messages].reverse().find((m) => m.role === 'assistant');
      const title =
        activeSession?.title ||
        (firstUser ? `🎤 ${firstUser.content.slice(0, 36)}` : '🎤 Voice chat');
      const cleanDesc = (lastAsst?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/[*#`_~]/g, '')
        .trim();
      onSaveSession({
        id: sessionId,
        title,
        desc: cleanDesc.slice(0, 50) || 'Voice conversation with Kyro',
        messages,
        createdAt: sessionCreatedAt,
        updatedAt: Date.now(),
        provider,
        mode: 'voice',
      });
    },
    [onSaveSession, activeSession, sessionId, sessionCreatedAt]
  );

  const handleVoiceCommand = useCallback(
    async (text: string) => {
      const queryText = text.trim();
      if (!queryText) {
        finishProcessing();
        return;
      }

      if (isStopComputerIntent(queryText)) {
        await stopComputerControl();
        stopSpeaking();
        flashStatusNote('Stopped computer control', 2000);
        return;
      }

      isProcessingRef.current = true;
      setIsProcessing(true);
      startSafetyGuard();

      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;
      const runInChat = !isActiveViewRef.current && Boolean(onBackgroundTurnRef.current);
      const currentProv = selectedProviderRef.current;

      const userMsg: DialogueMessage = {
        id: userMsgId,
        role: 'user',
        content: queryText,
        time: nowLabel,
      };
      const assistantPlaceholder: DialogueMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        time: nowLabel,
        isStreaming: true,
      };

      const nextDialogue = [...dialogueRef.current, userMsg, assistantPlaceholder];
      if (!runInChat) {
        dialogueRef.current = nextDialogue;
        setDialogue(nextDialogue);
      } else {
        onBackgroundTurnRef.current?.({
          userMsgId,
          assistantMsgId,
          userText: queryText,
          assistantText: '',
          timestamp: nowLabel,
          provider: currentProv,
          isDone: false,
        });
      }

      // Autonomous voice-triggered Computer Control (moves Cairo's aligned arrow cursor & interacts)
      if (isComputerControlIntent(queryText)) {
        const cleanGoal = queryText.replace(/^(?:computer|screen):\s*/i, '').trim();
        const stepLines: string[] = [];
        let summaryText = '';
        try {
          await runComputerControl(cleanGoal, (evt) => {
            if (evt.event === 'step') {
              stepLines.push(`${evt.ok ? '✓' : '✗'} Step ${evt.step}: ${evt.summary || evt.action}`);
            } else if (evt.event === 'done') {
              summaryText = evt.summary || 'Done.';
            } else if (evt.event === 'interrupted') {
              summaryText = 'Stopped.';
            } else if (evt.event === 'error') {
              summaryText = evt.message || 'Could not complete action.';
            }
            const combined = [
              stepLines.map((l) => `- ${l}`).join('\n'),
              summaryText ? `\n**${summaryText}**` : '',
            ]
              .filter(Boolean)
              .join('\n') || 'Observing screen...';
            if (runInChat) {
              onBackgroundTurnRef.current?.({
                userMsgId,
                assistantMsgId,
                userText: queryText,
                assistantText: combined,
                timestamp: nowLabel,
                intent: 'SYSTEM_COMMAND',
                action: 'computer_control',
                provider: currentProv,
                isDone: false,
              });
            } else {
              setDialogue((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMsgId
                    ? {
                        ...msg,
                        content: combined,
                        intent: 'SYSTEM_COMMAND',
                        action: 'computer_control',
                        isStreaming: true,
                      }
                    : msg
                )
              );
            }
          });
          const finalText =
            [
              stepLines.map((l) => `- ${l}`).join('\n'),
              summaryText ? `\n**${summaryText}**` : '',
            ]
              .filter(Boolean)
              .join('\n') || 'Done.';
          if (runInChat) {
            onBackgroundTurnRef.current?.({
              userMsgId,
              assistantMsgId,
              userText: queryText,
              assistantText: finalText,
              timestamp: nowLabel,
              intent: 'SYSTEM_COMMAND',
              action: 'computer_control',
              provider: currentProv,
              isDone: true,
            });
          } else {
            const doneDialogue = dialogueRef.current.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    content: finalText,
                    intent: 'SYSTEM_COMMAND',
                    action: 'computer_control',
                    isStreaming: false,
                  }
                : msg
            );
            dialogueRef.current = doneDialogue;
            setDialogue(doneDialogue);
            persistSession(doneDialogue, currentProv);
          }
          await speakText(summaryText || 'Done.');
        } catch (err: any) {
          const msg = `Computer control error: ${err?.message || 'failed'}`;
          if (!runInChat) {
            const errDialogue = dialogueRef.current.map((d) =>
              d.id === assistantMsgId ? { ...d, content: msg, isStreaming: false } : d
            );
            dialogueRef.current = errDialogue;
            setDialogue(errDialogue);
          }
          finishProcessing();
        }
        return;
      }

      try {
        const cmdResult = await executeCommand(queryText, currentProv, true);

        if (cmdResult.intent_type !== 'AI_QUERY' && !cmdResult.stream_needed) {
          if (runInChat) {
            onBackgroundTurnRef.current?.({
              userMsgId,
              assistantMsgId,
              userText: queryText,
              assistantText: cmdResult.text_response,
              timestamp: nowLabel,
              intent: cmdResult.intent_type,
              action: cmdResult.action_executed,
              latency: cmdResult.execution_time_ms,
              provider: currentProv,
              isDone: true,
            });
          } else {
            const updatedDialogue: DialogueMessage[] = dialogueRef.current.map((msg) =>
              msg.id === assistantMsgId
                ? {
                    ...msg,
                    content: cmdResult.text_response,
                    intent: cmdResult.intent_type,
                    action: cmdResult.action_executed,
                    latency: cmdResult.execution_time_ms,
                    isStreaming: false,
                  }
                : msg
            );
            dialogueRef.current = updatedDialogue;
            setDialogue(updatedDialogue);
            persistSession(updatedDialogue, currentProv);
          }
          await speakText(cmdResult.voice_response || cmdResult.text_response);
          return;
        }

        let fullAnswer = '';
        const streamSpeechEpoch = voiceSpeechEnabledRef.current
          ? resetAndStartSpeechStream()
          : -1;
        const baseHistory = runInChat
          ? (activeSessionRef.current?.messages || []).map((m) => ({
              role: m.role,
              content: m.content,
            }))
          : nextDialogue.filter((d) => !d.isStreaming && d.content).map((d) => ({ role: d.role, content: d.content }));
        const chatHistory = runInChat
          ? [...baseHistory, { role: 'user', content: queryText }]
          : baseHistory;

        await streamChatMessage(
          chatHistory.length > 0 ? chatHistory : [{ role: 'user', content: queryText }],
          currentProv,
          (chunk) => {
            fullAnswer += chunk;
            if (streamSpeechEpoch >= 0) {
              feedSpeechStream(fullAnswer, streamSpeechEpoch, false);
            }
            if (runInChat) {
              onBackgroundTurnRef.current?.({
                userMsgId,
                assistantMsgId,
                userText: queryText,
                assistantText: fullAnswer,
                timestamp: nowLabel,
                intent: 'AI_QUERY',
                provider: currentProv,
                isDone: false,
              });
            } else {
              setDialogue((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMsgId
                    ? { ...msg, content: fullAnswer, intent: 'AI_QUERY', isStreaming: true }
                    : msg
                )
              );
            }
          },
          async () => {
            if (runInChat) {
              onBackgroundTurnRef.current?.({
                userMsgId,
                assistantMsgId,
                userText: queryText,
                assistantText: fullAnswer,
                timestamp: nowLabel,
                intent: 'AI_QUERY',
                provider: currentProv,
                isDone: true,
              });
            } else {
              const finalDialogue: DialogueMessage[] = dialogueRef.current.map((msg) =>
                msg.id === assistantMsgId
                  ? { ...msg, content: fullAnswer, intent: 'AI_QUERY', isStreaming: false }
                  : msg
              );
              dialogueRef.current = finalDialogue;
              setDialogue(finalDialogue);
              persistSession(finalDialogue, currentProv);
            }
            if (streamSpeechEpoch >= 0) {
              feedSpeechStream(fullAnswer, streamSpeechEpoch, true);
              speechStreamOpenRef.current = false;
              if (!speechDrainingRef.current && speechQueueRef.current.length === 0) {
                cooldownUntilRef.current = Date.now() + 400;
                finishProcessing();
              }
            } else {
              cooldownUntilRef.current = Date.now() + 400;
              finishProcessing();
            }
          },
          (err) => {
            if (streamSpeechEpoch >= 0) {
              speechStreamOpenRef.current = false;
              stopSpeaking();
            }
            if (runInChat) {
              onBackgroundTurnRef.current?.({
                userMsgId,
                assistantMsgId,
                userText: queryText,
                assistantText: `Error: ${err.message}`,
                timestamp: nowLabel,
                provider: currentProv,
                isDone: true,
              });
            } else {
              const errDialogue: DialogueMessage[] = dialogueRef.current.map((msg) =>
                msg.id === assistantMsgId
                  ? { ...msg, content: `Error: ${err.message}`, isStreaming: false }
                  : msg
              );
              dialogueRef.current = errDialogue;
              setDialogue(errDialogue);
            }
            finishProcessing();
          }
        );
      } catch (err: any) {
        if (runInChat) {
          onBackgroundTurnRef.current?.({
            userMsgId,
            assistantMsgId,
            userText: queryText,
            assistantText: `Error: ${err.message}`,
            timestamp: nowLabel,
            provider: currentProv,
            isDone: true,
          });
        } else {
          const errDialogue: DialogueMessage[] = dialogueRef.current.map((msg) =>
            msg.id === assistantMsgId
              ? { ...msg, content: `Error: ${err.message}`, isStreaming: false }
              : msg
          );
          dialogueRef.current = errDialogue;
          setDialogue(errDialogue);
        }
        finishProcessing();
      }
    },
    [feedSpeechStream, finishProcessing, persistSession, resetAndStartSpeechStream, speakText, startSafetyGuard, stopSpeaking]
  );

  const triggerWakeGreeting = useCallback(
    async (transcript: string) => {
      playWakeChime();
      awakeUntilRef.current = Date.now() + 15000;
      setIsAwake(true);
      flashStatusNote('Awake — speak your command', 3500);
      const greeting = pickWakeGreeting(transcript);
      await speakText(greeting, true);
    },
    [flashStatusNote, speakText]
  );

  const processRecordedBlob = useCallback(
    async (audioBlob: Blob, durationMs: number, passiveWake = false) => {
      if (!mountedRef.current) return;
      if (passiveWake) {
        const stillNeedsPassive =
          (!isListeningRef.current && (listenModeRef.current as ListenMode) !== 'ptt') ||
          (!isActiveViewRef.current && Date.now() >= awakeUntilRef.current);
        if (!stillNeedsPassive) return;
        if (audioBlob.size < 1200 || durationMs < 250) return;

        isTranscribingRef.current = true;
        try {
          // Use local TinyASR Hindi/multilingual pack first during wake standby (~600ms vs ~1.6s EN+HI retry)
          const { text } = await transcribeAudio(audioBlob, 'tinyasr', 'hi-IN');
          const stillPassiveAfter =
            (!isListeningRef.current && (listenModeRef.current as ListenMode) !== 'ptt') ||
            (!isActiveViewRef.current && Date.now() >= awakeUntilRef.current);
          if (!mountedRef.current || !stillPassiveAfter) {
            return;
          }
          const transcript = (text || '').trim();
          if (!transcript) return;

          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);
          if (!wakeCheck.matched) {
            console.info(`[Wake Standby] Heard "${transcript}" (no wake match)`);
            return;
          }

          if (!isListeningRef.current) {
            setIsListening(true);
            isListeningRef.current = true;
            persistVoicePrefs({ voiceMicMuted: false });
          }

          if (wakeCheck.remainder) {
            playWakeChime();
            awakeUntilRef.current = 0;
            keepAwakeAfterSpeechRef.current = false;
            setIsAwake(false);
            await handleVoiceCommandRef.current(wakeCheck.remainder);
          } else {
            await triggerWakeGreeting(transcript);
          }
        } catch {
          // Remain silently in standby on wake transcription failure
        } finally {
          isTranscribingRef.current = false;
        }
        return;
      }

      const minBytes = listenModeRef.current === 'ptt' ? 500 : 3000;
      const minDuration = listenModeRef.current === 'ptt' ? 250 : 500;
      if (audioBlob.size < minBytes || durationMs < minDuration) {
        return;
      }

      isTranscribingRef.current = true;
      setIsTranscribing(true);
      try {
        const { text } = await transcribeAudio(audioBlob);
        if (!mountedRef.current) return;
        const transcript = (text || '').trim();
        isTranscribingRef.current = false;
        setIsTranscribing(false);

        if (!transcript) {
          if (listenModeRef.current === 'ptt') {
            flashStatusNote('No speech detected');
          }
          return;
        }

        // In Chat/background mode when awake, execute command immediately then return to standby
        if (!isActiveViewRef.current) {
          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);
          awakeUntilRef.current = 0;
          keepAwakeAfterSpeechRef.current = false;
          setIsAwake(false);
          if (wakeCheck.matched && !wakeCheck.remainder) {
            await triggerWakeGreeting(transcript);
            return;
          }
          await handleVoiceCommandRef.current(
            wakeCheck.matched && wakeCheck.remainder ? wakeCheck.remainder : transcript
          );
          return;
        }

        if (listenModeRef.current === 'wakeword') {
          const awakeNow = Date.now() < awakeUntilRef.current;
          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);

          if (awakeNow && !wakeCheck.matched) {
            awakeUntilRef.current = 0;
            keepAwakeAfterSpeechRef.current = false;
            setIsAwake(false);
            await handleVoiceCommandRef.current(transcript);
            return;
          }

          if (!wakeCheck.matched) {
            flashStatusNote(`Heard "${transcript.slice(0, 32)}" — say "${wakeWordRef.current}"`, 2600);
            return;
          }

          if (wakeCheck.remainder) {
            awakeUntilRef.current = 0;
            keepAwakeAfterSpeechRef.current = false;
            setIsAwake(false);
            await handleVoiceCommandRef.current(wakeCheck.remainder);
            return;
          }

          await triggerWakeGreeting(transcript);
          return;
        }

        // Even in hands-free mode, bare wake phrase gets a friendly spoken greeting
        const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);
        if (wakeCheck.matched && !wakeCheck.remainder) {
          await triggerWakeGreeting(transcript);
          return;
        }

        await handleVoiceCommandRef.current(
          wakeCheck.matched && wakeCheck.remainder ? wakeCheck.remainder : transcript
        );
      } catch {
        isTranscribingRef.current = false;
        if (mountedRef.current) {
          setIsTranscribing(false);
          flashStatusNote('Transcription failed');
        }
      }
    },
    [flashStatusNote, triggerWakeGreeting]
  );

  useEffect(() => {
    handleVoiceCommandRef.current = handleVoiceCommand;
  }, [handleVoiceCommand]);

  useEffect(() => {
    processRecordedBlobRef.current = processRecordedBlob;
  }, [processRecordedBlob]);

  const startMediaRecorder = useCallback((passive = false) => {
    const stream = micStreamRef.current;
    if (!stream || isRecordingRef.current) return false;
    // Prefer zero-latency PCM capture with 700ms pre-roll ring buffer so "Hey Kyro" is never clipped
    if (scriptNodeRef.current) {
      pcmCaptureChunksRef.current = [...preRollChunksRef.current];
      preRollChunksRef.current = [];
      preRollSamplesRef.current = 0;
      speechStartTimeRef.current = Date.now();
      isPassiveWakeCaptureRef.current = passive;
      isRecordingRef.current = true;
      if (!passive) setIsRecording(true);
      return true;
    }
    try {
      audioChunksRef.current = [];
      speechStartTimeRef.current = Date.now();
      isPassiveWakeCaptureRef.current = passive;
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
        const duration = Date.now() - speechStartTimeRef.current;
        const wasPassive = isPassiveWakeCaptureRef.current;
        isPassiveWakeCaptureRef.current = false;
        isRecordingRef.current = false;
        if (mountedRef.current && !wasPassive) setIsRecording(false);
        await processRecordedBlobRef.current(blob, duration, wasPassive);
      };

      recorder.start(100);
      mediaRecorderRef.current = recorder;
      isRecordingRef.current = true;
      if (!passive) setIsRecording(true);
      return true;
    } catch {
      isPassiveWakeCaptureRef.current = false;
      return false;
    }
  }, []);

  // Microphone Setup + Adaptive Time-Domain RMS VAD
  useEffect(() => {
    // Ensure only one mic/VAD loop runs even across React StrictMode or Vite HMR
    activeGlobalMicCleanup?.();
    mountedRef.current = true;
    let active = true;

    const cleanup = () => {
      if (!active) return;
      active = false;
      if (activeGlobalMicCleanup === cleanup) {
        activeGlobalMicCleanup = null;
      }
      mountedRef.current = false;
      clearSafetyGuard();
      if (statusNoteTimerRef.current) clearTimeout(statusNoteTimerRef.current);
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (scriptNodeRef.current) {
        try {
          scriptNodeRef.current.disconnect();
        } catch {}
        scriptNodeRef.current = null;
      }
      if (silentGainRef.current) {
        try {
          silentGainRef.current.disconnect();
        } catch {}
        silentGainRef.current = null;
      }
      preRollChunksRef.current = [];
      preRollSamplesRef.current = 0;
      pcmCaptureChunksRef.current = [];
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((track) => track.stop());
        micStreamRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      if (currentAudioRef.current) {
        try {
          currentAudioRef.current.pause();
        } catch {}
        currentAudioRef.current = null;
      }
      if (currentAudioUrlRef.current) {
        URL.revokeObjectURL(currentAudioUrlRef.current);
        currentAudioUrlRef.current = null;
      }
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
    activeGlobalMicCleanup = cleanup;

    const initMic = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        const shouldEnable =
          !isActiveViewRef.current || listenModeRef.current !== 'ptt' || isListeningRef.current;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = shouldEnable;
        });
        setMicError(null);

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const audioCtx = new AudioCtx();
        audioContextRef.current = audioCtx;
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }

        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        analyserRef.current = analyser;
        sampleRateRef.current = audioCtx.sampleRate || 48000;

        const source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        // 700ms rolling PCM ring buffer so the beginning of "Hey Kyro" is never dropped
        const maxPreRollSamples = Math.floor(sampleRateRef.current * 0.7);
        const scriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        scriptNode.onaudioprocess = (event) => {
          if (!active) return;
          const input = event.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          if (isRecordingRef.current) {
            pcmCaptureChunksRef.current.push(copy);
          } else {
            preRollChunksRef.current.push(copy);
            preRollSamplesRef.current += copy.length;
            while (preRollSamplesRef.current > maxPreRollSamples && preRollChunksRef.current.length > 1) {
              const dropped = preRollChunksRef.current.shift();
              if (dropped) preRollSamplesRef.current -= dropped.length;
            }
          }
        };
        source.connect(scriptNode);
        scriptNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        scriptNodeRef.current = scriptNode;
        silentGainRef.current = silentGain;

        const timeData = new Uint8Array(analyser.fftSize);
        let noiseFloor = 0.015;
        let loudFrames = 0;
        const calibrationUntil = Date.now() + 350;

        const loop = () => {
          if (!active) return;

          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const sample = (timeData[i] - 128) / 128;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          const visual = Math.min(1, rms * 6);

          const busy =
            isSpeakingRef.current || isProcessingRef.current || isTranscribingRef.current;
          const awakeNow = Date.now() < awakeUntilRef.current;
          const bgStandby = !isActiveViewRef.current && !awakeNow;
          const passiveStandby =
            (!isListeningRef.current && listenModeRef.current !== 'ptt') || bgStandby;
          const activeListen = isActiveViewRef.current ? isListeningRef.current : awakeNow;
          const canListen =
            (activeListen || passiveStandby) && !busy && Date.now() >= cooldownUntilRef.current;

          setAudioLevel(activeListen && !busy ? visual : 0);

          if ((listenModeRef.current !== 'ptt' || !isActiveViewRef.current) && canListen && Date.now() >= calibrationUntil) {
            if (!isRecordingRef.current) {
              noiseFloor = Math.min(0.06, Math.max(0.008, noiseFloor * 0.96 + rms * 0.04));
            }

            const startThreshold = Math.max(0.032, noiseFloor * 2.5 + 0.014);
            const silenceThreshold = Math.max(0.016, noiseFloor * 1.5 + 0.007);

            if (rms >= startThreshold) {
              loudFrames += 1;
              if (!isRecordingRef.current && loudFrames >= 2) {
                loudFrames = 0;
                startMediaRecorder(passiveStandby);
              }
              if (silenceTimerRef.current) {
                clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = null;
              }
              if (
                isRecordingRef.current &&
                Date.now() - speechStartTimeRef.current > (passiveStandby ? 5000 : 12000)
              ) {
                stopRecordingQuietly();
              }
            } else {
              loudFrames = 0;
              if (rms < silenceThreshold && isRecordingRef.current && !silenceTimerRef.current) {
                const waitMs = passiveStandby
                  ? Math.min(550, silenceTimeoutRef.current)
                  : silenceTimeoutRef.current;
                silenceTimerRef.current = setTimeout(() => {
                  stopRecordingQuietly();
                }, waitMs);
              }
            }
          } else {
            loudFrames = 0;
            if (isRecordingRef.current && listenModeRef.current !== 'ptt' && busy) {
              stopRecordingQuietly();
            }
          }

          animationFrameRef.current = requestAnimationFrame(loop);
        };

        loop();
      } catch {
        if (active) {
          setMicError('Microphone permission denied or unavailable.');
          setIsListening(false);
        }
      }
    };

    initMic();

    return cleanup;
  }, [clearSafetyGuard, startMediaRecorder, stopRecordingQuietly]);

  const handlePrimaryAction = () => {
    if (isSpeaking) {
      stopSpeaking();
      return;
    }

    if (listenMode === 'ptt') {
      if (isTranscribing || isProcessing) return;
      if (isRecording) {
        stopRecordingQuietly();
      } else {
        if (!isListening) {
          setIsListening(true);
          isListeningRef.current = true;
          persistVoicePrefs({ voiceMicMuted: false });
          micStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = true;
          });
        }
        startMediaRecorder(false);
      }
      return;
    }

    if (isListening) {
      setIsListening(false);
      isListeningRef.current = false;
      persistVoicePrefs({ voiceMicMuted: true });
      stopRecordingQuietly();
      awakeUntilRef.current = 0;
      setIsAwake(false);
      // Keep mic tracks enabled in handsfree/wakeword so passive local wake-word can unmute
      micStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      setAudioLevel(0);
    } else {
      setIsListening(true);
      isListeningRef.current = true;
      persistVoicePrefs({ voiceMicMuted: false });
      stopRecordingQuietly();
      micStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      cooldownUntilRef.current = Date.now() + 200;
    }
  };

  const handleModeChange = (nextMode: ListenMode) => {
    stopRecordingQuietly();
    awakeUntilRef.current = 0;
    setIsAwake(false);
    setListenMode(nextMode);
    listenModeRef.current = nextMode;
    persistVoicePrefs({ voiceListenMode: nextMode });
    micStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = nextMode !== 'ptt' || isListeningRef.current;
    });
  };

  const clearDialogue = () => {
    stopSpeaking();
    dialogueRef.current = [];
    setDialogue([]);
  };

  const handleStartNewVoiceChat = () => {
    stopSpeaking();
    keepAwakeAfterSpeechRef.current = false;
    awakeUntilRef.current = 0;
    setIsAwake(false);
    setSessionId(`voice-${Date.now()}`);
    setSessionCreatedAt(Date.now());
    dialogueRef.current = [];
    setDialogue([]);
    lastActiveSessionIdRef.current = null;
    onNewChat?.();
  };

  const statusInfo = (() => {
    if (micError) return { label: 'Mic unavailable', dot: 'bg-[#EF4444]' };
    if (isSpeaking) return { label: 'Speaking...', dot: 'bg-[#D97706] animate-ping' };
    if (isTranscribing) return { label: 'Transcribing...', dot: 'bg-[#D97706] animate-pulse' };
    if (isProcessing) return { label: 'Thinking...', dot: 'bg-[#D97706] animate-pulse' };
    if (isRecording) return { label: 'Recording...', dot: 'bg-[#EF4444] animate-pulse' };
    if (!isListening) return { label: 'Mic muted', dot: 'bg-[#71717A]' };
    if (listenMode === 'ptt') return { label: 'Click orb to speak', dot: 'bg-[#10B981]' };
    if (listenMode === 'wakeword') {
      return isAwake
        ? { label: 'Awake — speak now', dot: 'bg-[#D97706] animate-pulse' }
        : { label: `Say "${wakeWord}"`, dot: 'bg-[#10B981] animate-pulse' };
    }
    return { label: 'Listening...', dot: 'bg-[#10B981] animate-pulse' };
  })();

  const orbScale = 1 + (isSpeaking ? 0.08 : isRecording ? 0.05 + audioLevel * 0.14 : audioLevel * 0.06);

  return (
    <div className="flex-1 flex flex-col select-none relative overflow-hidden font-sans h-full">
      {/* Minimal Top Bar */}
      <div className="h-12 px-5 border-b border-[#EBE5DC] dark:border-[#242424] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <span className="h-4 w-px bg-[#E5DFD5] dark:bg-[#2E2E2E]" />

          <div className="relative inline-block text-left" ref={modeMenuRef}>
            <button
              type="button"
              onClick={() => setIsModeMenuOpen((v) => !v)}
              title="Voice listening mode"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer select-none ${
                isModeMenuOpen
                  ? 'bg-[#F4EFEA] text-[#18181B] dark:bg-[#2A2A2A] dark:text-[#ECECEC]'
                  : ''
              }`}
            >
              <span>
                {LISTEN_MODE_OPTIONS.find((opt) => opt.value === listenMode)?.label || 'Hands-Free'}
              </span>
              <ChevronDown
                className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 shrink-0 ${
                  isModeMenuOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
                }`}
              />
            </button>

            {isModeMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-44 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl z-50 p-1.5 space-y-0.5 font-sans">
                {LISTEN_MODE_OPTIONS.map((opt) => {
                  const isSelected = opt.value === listenMode;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        handleModeChange(opt.value);
                        setIsModeMenuOpen(false);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                          : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleStartNewVoiceChat}
            title="New voice chat"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#242424] transition-colors cursor-pointer"
          >
            <SquarePen className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <VoiceDropdown
            voices={availableVoices}
            selectedVoiceId={selectedVoice}
            onSelectVoice={setSelectedVoice}
          />

          <ModelDropdown
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
            size="sm"
            direction="down"
            variant="ghost"
          />

          <button
            type="button"
            onClick={() => {
              const next = !voiceSpeechEnabled;
              setVoiceSpeechEnabled(next);
              voiceSpeechEnabledRef.current = next;
              if (!next) stopSpeaking();
            }}
            title={voiceSpeechEnabled ? 'Mute voice output' : 'Enable voice output'}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              voiceSpeechEnabled
                ? 'text-[#B45309] bg-[#FEF3C7] hover:bg-[#FDE68A]'
                : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424]'
            }`}
          >
            {voiceSpeechEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 overflow-hidden min-h-0">
        {/* Left: Clean Matte Voice Orb Panel (no blur bleed / white shadow) */}
        <div className="lg:col-span-5 flex flex-col items-center justify-between p-6 bg-[#FAF7F2]/60 dark:bg-[#141414] rounded-2xl border border-[#EAE4DB] dark:border-[#242424] min-h-0">
          {/* Status Pill */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] text-xs font-medium text-[#18181B]">
            <span className={`w-2 h-2 rounded-full ${statusInfo.dot}`} />
            <span>{statusInfo.label}</span>
          </div>

          {/* Interactive Orb */}
          <div className="flex flex-col items-center justify-center my-auto py-8 gap-6 w-full">
            <div className="relative flex items-center justify-center w-48 h-48">
              {/* Heartbeat Ripple Rings (border-only, zero hazy shadow) */}
              {!micError && (isListening || isRecording || isSpeaking || isAwake) ? (
                <>
                  <div
                    className={`absolute w-36 h-36 rounded-full border-2 pointer-events-none ${
                      isSpeaking || isAwake
                        ? 'border-[#F59E0B]/55 kyro-ring-pulse-fast'
                        : isRecording
                          ? 'border-[#EF4444]/60 kyro-ring-pulse-fast'
                          : 'border-[#10B981]/45 kyro-ring-pulse'
                    }`}
                  />
                  <div
                    className={`absolute w-36 h-36 rounded-full border pointer-events-none ${
                      isSpeaking || isAwake
                        ? 'border-[#F59E0B]/40 kyro-ring-pulse-fast'
                        : isRecording
                          ? 'border-[#EF4444]/45 kyro-ring-pulse-fast'
                          : 'border-[#10B981]/35 kyro-ring-pulse'
                    }`}
                    style={{ animationDelay: isSpeaking || isRecording || isAwake ? '0.675s' : '1.1s' }}
                  />
                </>
              ) : (
                <div className="absolute w-40 h-40 rounded-full border border-[#E5DFD5] dark:border-[#2A2A2A] pointer-events-none" />
              )}

              <button
                type="button"
                onClick={handlePrimaryAction}
                title={
                  isSpeaking
                    ? 'Stop speaking'
                    : listenMode === 'ptt'
                      ? isRecording
                        ? 'Stop & send'
                        : 'Start recording'
                      : isListening
                        ? 'Mute mic'
                        : 'Unmute mic'
                }
                className="relative w-32 h-32 rounded-full flex items-center justify-center cursor-pointer transition-transform duration-100 focus:outline-none"
                style={{
                  transform: `scale(${orbScale})`,
                  background: isSpeaking
                    ? 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)'
                    : isRecording
                      ? 'linear-gradient(135deg, #DC2626 0%, #991B1B 100%)'
                      : isListening
                        ? 'linear-gradient(135deg, #27272A 0%, #18181B 100%)'
                        : '#3F3F46',
                }}
              >
                {isTranscribing || isProcessing ? (
                  <Loader2 className="w-7 h-7 text-[#FBBF24] animate-spin" />
                ) : (
                  <div className="flex items-center gap-1.5 h-10">
                    {[0.5, 0.85, 1.15, 0.8, 0.45].map((factor, idx) => {
                      const active = !micError && (isSpeaking || isRecording || isListening);
                      const baseHeight = isSpeaking
                        ? 22 + factor * 12
                        : isRecording
                          ? 18 + factor * 14 + audioLevel * 18
                          : isListening
                            ? 12 + factor * 10 + audioLevel * 22
                            : 4;
                      return (
                        <span
                          key={idx}
                          className={`w-1.5 rounded-full bg-white transition-all duration-75 ${
                            active ? 'kyro-wave-bar' : ''
                          }`}
                          style={{
                            height: `${Math.max(4, Math.min(36, baseHeight))}px`,
                            opacity: active ? 0.94 : 0.35,
                            animationDelay: active ? `${idx * 0.14}s` : undefined,
                            animationDuration: isSpeaking || isRecording ? '0.68s' : '1.25s',
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </button>
            </div>

            {/* Dynamic Live Sound-Wave Equalizer */}
            <div className="w-52 space-y-2 text-center">
              <div className="h-7 flex items-center justify-center gap-1" aria-hidden="true">
                {[0.28, 0.4, 0.56, 0.72, 0.88, 0.98, 1, 0.92, 1, 0.96, 0.82, 0.68, 0.52, 0.38, 0.28].map(
                  (envelope, idx) => {
                    const waveActive =
                      !micError &&
                      !isTranscribing &&
                      !isProcessing &&
                      (isSpeaking || isRecording || isListening);
                    const isCalmMuted = !waveActive;
                    const barHeight = isCalmMuted
                      ? 3
                      : isSpeaking
                        ? Math.round(8 + envelope * 18)
                        : isRecording
                          ? Math.round(7 + envelope * 14 + audioLevel * 12 * envelope)
                          : Math.round(6 + envelope * 10 + audioLevel * 16 * envelope);
                    const barColor = isCalmMuted
                      ? 'bg-[#D6CEC2] dark:bg-[#3A3A3A]'
                      : isRecording
                        ? 'bg-[#EF4444]'
                        : isSpeaking || isAwake
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#10B981]';
                    return (
                      <span
                        key={idx}
                        className={`w-[3px] rounded-full transition-colors duration-150 ${barColor} ${
                          waveActive ? 'kyro-wave-bar' : ''
                        }`}
                        style={{
                          height: `${Math.max(3, Math.min(26, barHeight))}px`,
                          opacity: isCalmMuted ? 0.55 : isRecording || isSpeaking ? 0.95 : 0.82,
                          animationDelay: waveActive ? `${(idx * 0.09) % 0.95}s` : undefined,
                          animationDuration:
                            isSpeaking || isRecording
                              ? `${0.58 + (idx % 3) * 0.12}s`
                              : `${1.05 + (idx % 4) * 0.16}s`,
                        }}
                      />
                    );
                  }
                )}
              </div>
              <div className="text-[11px] text-[#8E887F] min-h-[16px] truncate">
                {micError ||
                  statusNote ||
                  (!isListening
                    ? listenMode === 'ptt'
                      ? 'Muted — click to record'
                      : `Muted — click Unmute or say "${wakeWord}"`
                    : listenMode === 'wakeword'
                      ? `Wake phrase: "${wakeWord}"`
                      : listenMode === 'ptt'
                        ? 'Tap orb to record & send'
                        : 'Speak naturally — auto-sends on pause')}
              </div>
            </div>
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            onClick={handlePrimaryAction}
            className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              isSpeaking
                ? 'bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] hover:bg-[#FDE68A]'
                : isRecording && listenMode === 'ptt'
                  ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] hover:bg-[#FEE2E2]'
                  : !isListening
                    ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] hover:bg-[#FEE2E2]'
                    : 'bg-[#18181B] text-white hover:bg-[#27272A] dark:bg-[#ECECEC] dark:text-[#171717] dark:hover:bg-white'
            }`}
          >
            {isSpeaking ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Speaking</span>
              </>
            ) : listenMode === 'ptt' ? (
              isRecording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop & Send</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>Start Recording</span>
                </>
              )
            ) : isListening ? (
              <>
                <Mic className="w-3.5 h-3.5" />
                <span>Mute Microphone</span>
              </>
            ) : (
              <>
                <MicOff className="w-3.5 h-3.5" />
                <span>Unmute Microphone</span>
              </>
            )}
          </button>
        </div>

        {/* Right: Clean Minimal Conversation Pane */}
        <div className="lg:col-span-7 flex flex-col bg-[#FFFFFF]/50 dark:bg-[#171717] rounded-2xl border border-[#EAE4DB] dark:border-[#242424] overflow-hidden min-h-0">
          <div className="h-11 px-5 border-b border-[#F4EFEA] dark:border-[#222222] flex items-center justify-between shrink-0">
            <span className="text-xs font-semibold text-[#52525B]">Conversation</span>
            <button
              type="button"
              onClick={clearDialogue}
              title="Clear conversation"
              className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            className={`flex-1 px-5 py-5 select-text ${
              dialogue.length === 0 && !isRecording && !isTranscribing
                ? 'overflow-hidden flex items-center justify-center'
                : 'overflow-y-auto space-y-6'
            }`}
          >
            {dialogue.length === 0 && !isRecording && !isTranscribing && (
              isAwake || isSpeaking || isProcessing ? (
                <div className="flex flex-col items-center justify-center gap-3 text-center px-6">
                  <div className="relative flex items-center justify-center w-14 h-14">
                    <span
                      className={`absolute inset-0 rounded-full border-2 ${
                        isSpeaking || isProcessing
                          ? 'border-[#F59E0B]/55 kyro-ring-pulse-fast'
                          : 'border-[#10B981]/50 kyro-ring-pulse'
                      }`}
                    />
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center ${
                        isSpeaking || isProcessing
                          ? 'bg-[#FEF3C7] dark:bg-[#3A2E14]'
                          : 'bg-[#ECFDF5] dark:bg-[#14261E]'
                      }`}
                    >
                      <div className="flex items-center gap-[3px] h-4" aria-hidden="true">
                        {[0.45, 0.9, 1, 0.65, 0.5].map((f, idx) => (
                          <span
                            key={idx}
                            className={`w-[2.5px] rounded-full kyro-wave-bar ${
                              isSpeaking || isProcessing ? 'bg-[#F59E0B]' : 'bg-[#10B981]'
                            }`}
                            style={{
                              height: `${Math.round(6 + f * 10)}px`,
                              animationDelay: `${idx * 0.11}s`,
                              animationDuration: isSpeaking ? '0.6s' : '1.05s',
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold text-[#18181B] dark:text-[#ECECEC]">
                      {isSpeaking
                        ? "I'm listening — go ahead"
                        : isProcessing
                          ? 'Thinking...'
                          : "Awake — I'm listening"}
                    </div>
                    <div className="text-[11px] text-[#8E887F]">
                      Speak your question or Mac command
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-[#8E887F] text-center px-6">
                  {listenMode === 'wakeword'
                    ? `Say "${wakeWord}" followed by a question or Mac command.`
                    : listenMode === 'ptt'
                      ? 'Click "Start Recording" or type a command below.'
                      : 'Start speaking or type a command below.'}
                </div>
              )
            )}

            {dialogue.map((msg, idx) => (
              <ChatMessageItem
                key={msg.id}
                role={msg.role}
                content={msg.content}
                timestamp={msg.time}
                userName={msg.role === 'user' ? userName : undefined}
                intentType={msg.intent}
                actionExecuted={msg.action}
                executionTimeMs={msg.latency}
                isStreaming={msg.isStreaming}
                isLastAssistant={msg.role === 'assistant' && idx === dialogue.length - 1}
                onSpeak={msg.role === 'assistant' ? (txt) => speakText(txt) : undefined}
              />
            ))}

            {(isRecording || isTranscribing) && (
              <div className="flex justify-end w-full">
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-[20px] bg-[#EAE2D5] dark:bg-[#2F2F2F] text-xs font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isRecording ? 'bg-[#EF4444] animate-pulse' : 'bg-[#D97706] animate-ping'
                    }`}
                  />
                  <span>{isRecording ? 'Listening...' : 'Transcribing...'}</span>
                </div>
              </div>
            )}

            <div ref={dialogueEndRef} />
          </div>

          {/* Sleek Seamless Bottom Input */}
          <div className="p-3.5 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (textInput.trim()) {
                  handleVoiceCommand(textInput.trim());
                  setTextInput('');
                }
              }}
              className="flex items-center gap-2 bg-[#FFFFFF] dark:bg-[#212121] px-3.5 py-2 rounded-[20px] border border-[#E5DFD5] dark:border-[#2E2E2E] focus-within:border-[#D6CEC2] dark:focus-within:border-[#3A3A3A] transition-colors"
            >
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type a message or command..."
                className="flex-1 text-[13.5px] bg-transparent focus:outline-none text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] select-text"
              />
              <button
                type="submit"
                disabled={!textInput.trim()}
                title="Send"
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                  textInput.trim()
                    ? 'bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] cursor-pointer'
                    : 'bg-[#EBE5DC] text-[#A1A1AA] dark:bg-[#2F2F2F] dark:text-[#6E6E6E] cursor-not-allowed'
                }`}
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
