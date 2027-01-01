import React, { useState, useEffect, useRef, useCallback, useImperativeHandle } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  SquarePen,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ModelDropdown } from './ModelDropdown';
import { VoiceDropdown } from './VoiceDropdown';
import { TTSEngineId } from './VoicePickerModal';
import { ChatMessageItem } from './ChatMessageItem';
import { parseThinkingContent } from './ThinkingBlock';
import {
  executeCommand,
  streamChatMessage,
  getTTSVoices,
  synthesizeSpeechWithMeta,
  SynthesizeSpeechResult,
  transcribeAudio,
  warmupLocalLLM,
  loadStoredSettings,
  saveStoredSettings,
  CHAT_DICTATION_STATE_EVENT,
  SETTINGS_UPDATED_EVENT,
  TTSVoiceInfo,
  openSettingsSection,
} from '../services/api';
import { encodeMonoWav } from '../utils/audioWav';
import {
  getCursorBayState,
  resumeComputerControl,
  runComputerControl,
  stopComputerControl,
} from '../services/computer';
import { executeRoutine, matchRoutineByTrigger } from '../services/routines';
import {
  loadShortcuts,
  matchShortcutByVoice,
} from '../services/shortcuts';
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
  caption?: string;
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

export const VOICE_AUDIO_LEVEL_EVENT = 'kyro:voice-audio-level';

export interface VoiceEngineSnapshot {
  phase: 'listening' | 'recording' | 'transcribing' | 'thinking' | 'speaking';
  label: string;
  caption: string;
  isListening: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  isProcessing: boolean;
  isSpeaking: boolean;
  isAwake: boolean;
  listenMode: ListenMode;
  wakeWord: string;
  voiceSpeechEnabled: boolean;
  micError: string | null;
  statusNote: string | null;
}

export interface VoiceEngineHandle {
  primaryAction: () => void;
  toggleMic: () => void;
  unmuteAndActivate: () => void;
  stopSpeaking: () => void;
  toggleSpeechOutput: () => void;
}

interface VoiceAssistantViewProps {
  isActiveView?: boolean;
  drawerMode?: boolean;
  headless?: boolean;
  onBackToChat: () => void;
  onNewChat?: () => void;
  onSaveSession?: (session: ChatSession) => void;
  activeSession?: ChatSession | null;
  onLiveStateChange?: (state: LiveVoiceState) => void;
  onNotchStateChange?: (state: LiveVoiceState) => void;
  onSnapshotChange?: (snapshot: VoiceEngineSnapshot) => void;
  onBackgroundTurn?: (turn: BackgroundVoiceTurn) => void;
  onWake?: () => void;
  onSetComputerMode?: (enabled: boolean) => void;
  computerMode?: boolean;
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
    'hey gairo',
    'he gairo',
    'gairo',
    'he kairo',
    'he kyro',
    'hey kayro',
    'hi kairo',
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
    'how are you',
    'namaste',
    'hello',
    'hey',
    'hi',
    'नमस्ते',
    'हेलो',
    'हाय',
    'कैसे हो',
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
  const targets = ['kyro', 'cairo', 'kairo', 'kiro', 'chairo', 'karo', 'kero', 'caro', 'arrow', 'gairo', 'kayro'];
  if (words.length >= 2) {
    const scanLimit = words.length <= 6 ? words.length - 1 : 1;
    for (let i = 0; i < scanLimit; i += 1) {
      const first = stripEdgePunct(words[i]).toLowerCase();
      const second = stripEdgePunct(words[i + 1]).toLowerCase();
      if (greetingSet.has(first) && second.length >= 3 && second.length <= 7) {
        const isClose = targets.some((t) => editDistance(second, t) <= 2);
        if (isClose) {
          const remainder = stripEdgePunct(words.slice(i + 2).join(' '));
          return { matched: true, remainder };
        }
      }
    }
  }

  return { matched: false, remainder: '' };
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
    /\bdo\s+this(?:\s+for\s+me)?\b/,
    /\b(?:use|using|with|by|via)\s+(?:the\s+|your\s+)?(?:cursor|arrow|mouse)\b/,
    /\bcursor\s+se\b/,
    /\b(?:click|double[- ]click|right[- ]click|tap|press)\b\s+(?:on\s+|the\s+|my\s+)?/,
    /\b(?:move|point|drag|scroll)\b.*\b(?:cursor|arrow|mouse|screen|page|down|up|settings|button|tab|window)\b/,
    /\bpoint\s+at\b/,
    /\bon\s+(?:my\s+|the\s+)?screen\b/,
    /\btype\b.+\b(?:in|into|inside|on)\b/,
    /\b(?:go to|switch to|open)\s+(?:settings|projects|tasks|agents|voice assistant|customize)\b/,
    /\bscroll\s+(?:down|up|left|right)\b/,
    /\bcontrol\s+my\s+(?:mac|computer|screen|device|laptop|desktop|pc)\b/,
    /\b(?:play|watch)\b.*\b(?:youtube|video|song\s+on\s+youtube|music\s+video)\b/,
    /\byoutube\b.*\b(?:play|search|open|video|chalao|kholo)\b/,
    /\bscreen\s+par\b/,
    /(?:क्लिक|स्क्रॉल|कर्सर|एरो|स्क्रीन\s+पर|कर्सर\s+से|यह\s+कर\s+दो|ये\s+कर\s+दो)/,
    /(?:वीडियो|यूट्यूब|गाना).*(?:प्ले|चलाओ|खोलो)/,
  ];
  return patterns.some((re) => re.test(lower));
}

function isEnableComputerModeIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase()).replace(/^(?:please|can\s+you|could\s+you|hey\s+kyro|hey\s+cairo)[,\s]+/i, '');
  return /^(?:control\s+my\s+(?:device|mac|computer|laptop|desktop|pc|screen)|turn\s+on\s+computer\s+control|enable\s+computer\s+control|start\s+computer\s+control|control\s+mode|activate\s+computer\s+control|show\s+(?:the\s+)?cursor)$/i.test(
    lower
  );
}

function isDisableComputerModeIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase()).replace(/^(?:please|can\s+you|could\s+you)[,\s]+/i, '');
  return (
    /^(?:disable\s+computer\s+control|turn\s+off\s+computer\s+control|computer\s+control\s+off|stop\s+computer\s+control|turn\s+off\s+cursor|stop\s+controlling(?:\s+my\s+(?:device|mac|computer))?|hide\s+(?:the\s+)?cursor)$/i.test(
      lower
    ) || /(?:कर्सर\s+बंद\s+करो|कंप्यूटर\s+कंट्रोल\s+बंद\s+करो)/.test(text)
  );
}

function isOpenKyroSettingsIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase()).replace(/^(?:please|can\s+you|could\s+you|would\s+you)[,\s]+/i, '');
  if (/\b(?:mac|system|macos)\s+settings?\b/.test(lower)) return false;
  return /^(?:open|go\s+to|switch\s+to|show)\s+(?:kyro\s+|kairo\s+|cairo\s+|app\s+)?(?:settings?|customize)$/i.test(
    lower
  );
}

function cleanComputerGoal(text: string): string {
  return text
    .replace(/^(?:computer|screen):\s*/i, '')
    .replace(/^(?:hey\s+|hi\s+|ok\s+|okay\s+)?(?:kyro|cairo|kairo)[,\s]+/i, '')
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+)?control\s+my\s+(?:computer|device|mac|laptop|desktop|pc|screen)\s*(?:and|then|,)?\s*/i, '')
    .replace(/\bdo\s+this(?:\s+for\s+me)?[,\s]*/gi, '')
    .replace(/\b(?:like|please)\s+(?=open|click|type|scroll|drag|go|search)/gi, '')
    .replace(/\b(?:using|with|by|via)\s+(?:the\s+|your\s+)?(?:cursor|arrow|mouse)\b/gi, '')
    .replace(/\bcursor\s+se\b/gi, '')
    .trim() || text.trim();
}

function isStopComputerIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase());
  return ['stop', 'stop control', 'cancel', 'ruko', 'रुको', 'बंद करो'].includes(lower);
}

function isMuteVoiceIntent(text: string): boolean {
  const lower = stripEdgePunct(text.trim().toLowerCase());
  if (!lower) return false;
  return /^(?:(?:hey|hi|ok|okay|हे|ओके)\s+(?:kyro|cairo|kairo|kiro|कायरो|कैरो)[,\s]+)?(?:mute(?:\s+(?:mic|microphone|yourself|now))?|stop\s+listening|go\s+to\s+sleep|sleep(?:\s+now)?|quiet|म्यूट(?:\s+करो|\s+हो\s+जाओ)?|चुप(?:\s+हो\s+जाओ|\s+रहो)?|सुनना\s+बंद\s+करो)$/i.test(
    lower
  );
}

const NOISE_FILLERS = new Set([
  'um', 'uh', 'uhh', 'umm', 'hmm', 'hm', 'mmm', 'ah', 'oh', 'er', 'erm', 'eh',
  'huh', 'ha', 'haan', 'ha.', 'the', 'a', 'an', 'it', 'to', 'you', 'i', 'and',
  'or', 'so', 'but', 'of', 'in', 'on', 'is', 'was', 'yeah', 'yep', 'yup', 'nah',
  'thank you', 'thanks', 'thank you.', 'bye', 'okay.', 'ok.', 'silence',
  'हा', 'हाँ', 'हम्म', 'अं', 'ओह', 'आह', 'ए', 'नहीं', 'ठीक', 'जी',
]);

function isNoiseOrFillerTranscript(text: string, lastSpokenText: string): boolean {
  const cleaned = stripEdgePunct(text.trim().toLowerCase());
  if (!cleaned) return true;
  if (!/[a-zA-Z0-9\u0900-\u097F]/.test(cleaned)) return true;
  if (cleaned.length < 3 && !['hi', 'no', 'on', 'up'].includes(cleaned)) return true;
  if (NOISE_FILLERS.has(cleaned)) return true;
  // Ignore obvious self-echo of what Kyro just spoke
  const normSpoken = stripEdgePunct((lastSpokenText || '').trim().toLowerCase());
  if (normSpoken && cleaned.length >= 6 && normSpoken.includes(cleaned)) return true;
  return false;
}

const WAKE_GREETINGS_EN = 'How can I help you?';
const WAKE_GREETINGS_HI = 'हाँ, बताइए, मैं आपकी क्या मदद कर सकता हूँ?';

function pickWakeGreeting(transcript: string): string {
  const hasDevanagari = /[\u0900-\u097F]/.test(transcript);
  if (hasDevanagari) {
    return WAKE_GREETINGS_HI;
  }
  return WAKE_GREETINGS_EN;
}

export const VoiceAssistantView = React.forwardRef<VoiceEngineHandle, VoiceAssistantViewProps>(({
  isActiveView = true,
  drawerMode = false,
  headless = false,
  onBackToChat,
  onNewChat,
  onSaveSession,
  activeSession,
  onLiveStateChange,
  onNotchStateChange,
  onSnapshotChange,
  onBackgroundTurn,
  onWake,
  onSetComputerMode,
  computerMode = false,
  stopSignal = 0,
}, ref) => {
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
    return Number.isFinite(val) ? Math.min(2000, Math.max(350, val)) : 550;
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
  const [liveCaption, setLiveCaption] = useState('');
  const captionClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  const headlessRef = useRef(headless);
  const activeSessionRef = useRef<ChatSession | null | undefined>(activeSession);
  const onBackgroundTurnRef = useRef(onBackgroundTurn);
  const onWakeRef = useRef(onWake);
  const onSetComputerModeRef = useRef(onSetComputerMode);
  const computerModeRef = useRef(computerMode);
  const keepAwakeAfterSpeechRef = useRef(false);
  const listenModeRef = useRef<ListenMode>(listenMode);
  const isListeningRef = useRef(isListening);
  const chatDictationActiveRef = useRef<boolean>(
    typeof window !== 'undefined' &&
      Boolean((window as unknown as { __kyroChatDictationActive?: boolean }).__kyroChatDictationActive)
  );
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
  const hasWokenSessionRef = useRef<boolean>(false);
  const lastSpokenTextRef = useRef<string>('');
  const greetingCacheRef = useRef<Map<string, SynthesizeSpeechResult>>(new Map());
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
  useEffect(() => { headlessRef.current = headless; }, [headless]);
  useEffect(() => { activeSessionRef.current = activeSession; }, [activeSession]);
  useEffect(() => { onBackgroundTurnRef.current = onBackgroundTurn; }, [onBackgroundTurn]);
  useEffect(() => { onWakeRef.current = onWake; }, [onWake]);
  useEffect(() => { onSetComputerModeRef.current = onSetComputerMode; }, [onSetComputerMode]);
  useEffect(() => { computerModeRef.current = computerMode; }, [computerMode]);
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
    cooldownUntilRef.current = Date.now() + 450;
    if (keepAwakeAfterSpeechRef.current) {
      keepAwakeAfterSpeechRef.current = false;
      awakeUntilRef.current = hasWokenSessionRef.current ? Number.MAX_SAFE_INTEGER : Date.now() + 15000;
      if (mountedRef.current) setIsAwake(true);
    }
    if (mountedRef.current) setIsSpeaking(false);
    if (captionClearTimerRef.current) clearTimeout(captionClearTimerRef.current);
    captionClearTimerRef.current = setTimeout(() => {
      if (mountedRef.current && !isSpeakingRef.current && !isProcessingRef.current) {
        setLiveCaption('');
      }
    }, 2600);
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

  // Load voices & pre-cache instant wake-word greetings in background for 0ms reply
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
    // Only reset locked voice when the user explicitly changes voice/provider in Settings
    turnLockedVoiceRef.current = null;
    let cancelled = false;
    const prov = ttsProvider || 'auto';
    const voice = selectedVoice || 'en-US-JennyNeural';
    const phrases = [WAKE_GREETINGS_EN, WAKE_GREETINGS_HI];
    const warm = async () => {
      for (const phrase of phrases) {
        if (cancelled) return;
        const cacheKey = `${prov}|${voice}|${phrase}`;
        if (greetingCacheRef.current.has(cacheKey)) continue;
        try {
          const res = await synthesizeSpeechWithMeta(phrase, voice, prov);
          if (!cancelled && res?.blob && res.blob.size > 0) {
            greetingCacheRef.current.set(cacheKey, res);
          }
        } catch {
          // Non-fatal; fallback synthesizes on demand
        }
      }
    };
    const timer = setTimeout(() => void warm(), 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ttsProvider, selectedVoice]);

  useEffect(() => {
    if (selectedProvider === 'ollama') {
      void warmupLocalLLM('ollama');
    }
  }, [selectedProvider]);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (!s) return;
      setUserName(s.userName || 'Danish');
      if (s.selectedVoice && s.selectedVoice !== selectedVoiceRef.current) {
        setSelectedVoice(s.selectedVoice);
        selectedVoiceRef.current = s.selectedVoice;
        turnLockedVoiceRef.current = null;
      }
      if (s.ttsProvider && s.ttsProvider !== ttsProviderRef.current) {
        setTtsProvider(s.ttsProvider);
        ttsProviderRef.current = s.ttsProvider;
        turnLockedVoiceRef.current = null;
      }
      if (typeof s.autoSpeak === 'boolean') setVoiceSpeechEnabled(s.autoSpeak);
      if (s.wakeWord) setWakeWord(s.wakeWord);
      if (Number.isFinite(Number(s.silenceTimeoutMs))) {
        setSilenceTimeoutMs(Math.min(2000, Math.max(350, Number(s.silenceTimeoutMs))));
      }
      if (typeof s.voiceMicMuted === 'boolean') {
        const shouldListen = !s.voiceMicMuted;
        setIsListening(shouldListen);
        isListeningRef.current = shouldListen;
        if (!shouldListen) {
          hasWokenSessionRef.current = false;
          awakeUntilRef.current = 0;
          keepAwakeAfterSpeechRef.current = false;
          setIsAwake(false);
        }
      }
      if (s.voiceListenMode) {
        const parsedMode = parseListenMode(s.voiceListenMode);
        if (parsedMode !== listenModeRef.current) {
          stopRecordingQuietly();
          hasWokenSessionRef.current = false;
          awakeUntilRef.current = 0;
          setIsAwake(false);
          setListenMode(parsedMode);
          listenModeRef.current = parsedMode;
          micStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = parsedMode !== 'ptt' || isListeningRef.current;
          });
        }
      }
      if (s.activeProvider) setSelectedProvider(s.activeProvider);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, [stopRecordingQuietly]);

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

  // Sync hardware mic stream strictly with mute state & chat dictation lock
  useEffect(() => {
    if (!micStreamRef.current) return;
    const shouldEnable = isListening && !chatDictationActiveRef.current;
    micStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = shouldEnable;
    });
    if (!shouldEnable) {
      setAudioLevel(0);
    }
  }, [isActiveView, listenMode, isListening]);

  // Handle stop signal from floating top-right pill
  const lastStopSignalRef = useRef(stopSignal);
  useEffect(() => {
    if (stopSignal !== lastStopSignalRef.current) {
      lastStopSignalRef.current = stopSignal;
      hasWokenSessionRef.current = false;
      keepAwakeAfterSpeechRef.current = false;
      awakeUntilRef.current = 0;
      setIsAwake(false);
      stopRecordingQuietly();
      stopSpeaking();
    }
  }, [stopSignal, stopRecordingQuietly, stopSpeaking]);

  // Isolate Chat composer live dictation so spoken words stay in the input box and never trigger Voice Assistant auto-send
  useEffect(() => {
    const onDictationState = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>)?.detail?.active);
      chatDictationActiveRef.current = active;
      if (active) {
        stopRecordingQuietly(true);
        stopSpeaking();
        preRollChunksRef.current = [];
        preRollSamplesRef.current = 0;
        micStreamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        setAudioLevel(0);
      } else {
        cooldownUntilRef.current = Date.now() + 900;
        micStreamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = isListeningRef.current;
        });
      }
    };
    window.addEventListener(CHAT_DICTATION_STATE_EVENT, onDictationState);
    return () => window.removeEventListener(CHAT_DICTATION_STATE_EVENT, onDictationState);
  }, [stopRecordingQuietly, stopSpeaking]);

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

  // Report compact live state to App for top-bar Voice icon color and macOS notch HUD (when window is hidden)
  useEffect(() => {
    let activeState: LiveVoiceState;
    if (isSpeaking) {
      activeState = { visible: true, phase: 'speaking', label: 'Speaking...', caption: liveCaption };
    } else if (isTranscribing) {
      activeState = { visible: true, phase: 'transcribing', label: 'Transcribing...', caption: liveCaption };
    } else if (isProcessing) {
      activeState = { visible: true, phase: 'thinking', label: 'Thinking...', caption: liveCaption };
    } else if (isRecording) {
      activeState = { visible: true, phase: 'recording', label: 'Recording...', caption: liveCaption };
    } else if (isAwake || (headless && isListening && listenMode === 'handsfree')) {
      activeState = { visible: true, phase: 'listening', label: 'Listening...', caption: liveCaption };
    } else {
      activeState = { visible: false, phase: 'listening', label: '', caption: '' };
    }

    if (onLiveStateChange) {
      if (isActiveView && !drawerMode && !headless) {
        onLiveStateChange({ visible: false, phase: 'listening', label: '', caption: '' });
      } else {
        onLiveStateChange(activeState);
      }
    }

    if (onNotchStateChange) {
      // Keep the notch HUD connected & visible after speaking (never auto-disconnect) while mic is ON
      if (!activeState.visible && isListening) {
        onNotchStateChange({
          visible: true,
          phase: 'listening',
          label: listenMode === 'wakeword' ? `Listening · "${wakeWord}"` : 'Listening...',
          caption: liveCaption,
        });
      } else {
        onNotchStateChange(activeState);
      }
    }
  }, [
    isActiveView,
    drawerMode,
    headless,
    isSpeaking,
    isTranscribing,
    isProcessing,
    isRecording,
    isAwake,
    isListening,
    listenMode,
    wakeWord,
    liveCaption,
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
            await new Promise((r) => setTimeout(r, 30));
            continue;
          }
          if (item.epoch !== epoch) continue;

          isSpeakingRef.current = true;
          if (captionClearTimerRef.current) {
            clearTimeout(captionClearTimerRef.current);
            captionClearTimerRef.current = null;
          }
          if (mountedRef.current) {
            setIsSpeaking(true);
            const cleanChunk = item.text.trim();
            lastSpokenTextRef.current = cleanChunk;
            setLiveCaption(cleanChunk);
          }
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
              const prefVoice = turnLockedVoiceRef.current || selectedVoiceRef.current || '';
              const hasHindi = /[\u0900-\u097F]/.test(item.text);
              const isMale = /Andrew|Brian|Guy|Christopher|Madhur|Rishi/i.test(prefVoice);
              const targetName = hasHindi ? 'Lekha' : isMale ? 'Rishi' : 'Samantha';
              const sysVoices = window.speechSynthesis.getVoices();
              const matchedVoice = sysVoices.find((v) => v.name === targetName);
              if (matchedVoice) utterance.voice = matchedVoice;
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
      const prov = ttsProviderRef.current || 'auto';
      const voice = turnLockedVoiceRef.current || selectedVoiceRef.current || 'en-US-JennyNeural';
      const cacheKey = `${prov}|${voice}|${trimmed}`;
      const cached = greetingCacheRef.current.get(cacheKey);
      let audioPromise: Promise<SynthesizeSpeechResult>;
      if (cached) {
        audioPromise = Promise.resolve(cached);
      } else {
        if (!speechAbortRef.current) {
          speechAbortRef.current = new AbortController();
        }
        // Start synthesizing immediately so sentence #2 is ready while sentence #1 plays
        audioPromise = synthesizeSpeechWithMeta(
          trimmed.slice(0, 420),
          voice,
          prov,
          speechAbortRef.current.signal
        ).then((res) => {
          // Lock the resolved voice immediately (and update if backend fell back to a healthier voice)
          if (res.voice && speechEpochRef.current === epoch && (!turnLockedVoiceRef.current || res.voice !== voice)) {
            turnLockedVoiceRef.current = res.voice;
          }
          if (
            (trimmed === WAKE_GREETINGS_EN || trimmed === WAKE_GREETINGS_HI) &&
            res?.blob &&
            res.blob.size > 0
          ) {
            greetingCacheRef.current.set(cacheKey, res);
          }
          return res;
        });
      }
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
    // Keep turnLockedVoiceRef locked across the session so the assistant never switches voices mid-conversation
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
      const sentenceRe = /([^.!?।\n]{8,}[.!?।\n]+)/g;
      let match: RegExpExecArray | null;
      let consumed = 0;
      while ((match = sentenceRe.exec(pending)) !== null) {
        const piece = match[1].trim();
        if (piece.length >= 8) {
          enqueueSpeechSentence(piece, epoch);
          consumed = match.index + match[1].length;
        }
      }
      // For ultra-responsive voice replies, flush the first clause on comma/colon once >= 18 chars
      if (consumed === 0 && spokenCursorRef.current === 0 && pending.length >= 18) {
        const clauseMatch = pending.match(/^([^,;:\n]{16,}[,;:])\s+/);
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
          awakeUntilRef.current = hasWokenSessionRef.current ? Number.MAX_SAFE_INTEGER : Date.now() + 15000;
          if (mountedRef.current) setIsAwake(true);
        }
        cooldownUntilRef.current = Date.now() + 400;
        finishProcessing();
        return;
      }

      const spokenContent = cleanForSpeech(text);
      if (!spokenContent) {
        if (keepAwake) {
          awakeUntilRef.current = hasWokenSessionRef.current ? Number.MAX_SAFE_INTEGER : Date.now() + 15000;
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

      if (isMuteVoiceIntent(queryText)) {
        hasWokenSessionRef.current = false;
        awakeUntilRef.current = 0;
        keepAwakeAfterSpeechRef.current = false;
        stopSpeaking();
        setIsAwake(false);
        setIsListening(false);
        isListeningRef.current = false;
        persistVoicePrefs({ voiceMicMuted: true });
        flashStatusNote('Muted — say "Hey Kyro" or unmute', 2600);
        finishProcessing();
        return;
      }

      if (isDisableComputerModeIntent(queryText)) {
        await stopComputerControl(true);
        onSetComputerModeRef.current?.(false);
        flashStatusNote('Computer Control turned off', 2000);
        await speakText('Computer Control is now turned off.');
        finishProcessing();
        return;
      }

      if (isStopComputerIntent(queryText)) {
        await stopComputerControl(false);
        stopSpeaking();
        flashStatusNote('Stopped current task (cursor resting)', 2000);
        finishProcessing();
        return;
      }

      const normalizedQuickCmd = stripEdgePunct(queryText.trim().toLowerCase()).replace(
        /^(?:please|can\s+you|could\s+you|would\s+you|hey\s+kyro|hey\s+cairo)[,\s]+/i,
        ''
      );
      if (/^(?:open|show)\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedQuickCmd)) {
        (window as any).electronAPI?.send?.('kyro:notch-toggle', { open: true });
        flashStatusNote('Notch HUD opened', 1800);
        await speakText('Opened Notch HUD.');
        finishProcessing();
        return;
      }
      if (/^(?:hide|close)\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedQuickCmd)) {
        (window as any).electronAPI?.send?.('kyro:notch-toggle', { open: false });
        flashStatusNote('Notch HUD hidden', 1800);
        await speakText('Hidden Notch HUD.');
        finishProcessing();
        return;
      }
      if (/^toggle\s+(?:the\s+)?(?:floating\s+)?notch(?:\s+hud)?$/i.test(normalizedQuickCmd)) {
        (window as any).electronAPI?.send?.('kyro:notch-toggle');
        flashStatusNote('Notch HUD toggled', 1800);
        await speakText('Toggled Notch HUD.');
        finishProcessing();
        return;
      }
      if (
        /^(?:resume|continue)(?:\s+(?:cursor|computer\s+control|task))?$/i.test(normalizedQuickCmd) &&
        getCursorBayState().paused
      ) {
        await resumeComputerControl();
        flashStatusNote('Resuming Computer Control', 1800);
        await speakText('Resuming.');
        finishProcessing();
        return;
      }

      if (isEnableComputerModeIntent(queryText)) {
        onSetComputerModeRef.current?.(true);
        const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const reply = 'Computer Control is now active. Tell me what to click, type, or open on your Mac.';
        if (!isActiveViewRef.current && onBackgroundTurnRef.current) {
          onBackgroundTurnRef.current({
            userMsgId: `u-${Date.now()}`,
            assistantMsgId: `a-${Date.now() + 1}`,
            userText: queryText,
            assistantText: reply,
            timestamp: nowLabel,
            intent: 'SYSTEM_COMMAND',
            action: 'computer_mode_on',
            provider: selectedProviderRef.current,
            isDone: true,
          });
        }
        flashStatusNote('Computer Control active', 2200);
        await speakText(reply);
        finishProcessing();
        return;
      }

      if (isOpenKyroSettingsIntent(queryText)) {
        openSettingsSection('general');
        const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const reply = 'Opened Kyro Settings.';
        if (!isActiveViewRef.current && onBackgroundTurnRef.current) {
          onBackgroundTurnRef.current({
            userMsgId: `u-${Date.now()}`,
            assistantMsgId: `a-${Date.now() + 1}`,
            userText: queryText,
            assistantText: reply,
            timestamp: nowLabel,
            intent: 'SYSTEM_COMMAND',
            action: 'open_settings',
            provider: selectedProviderRef.current,
            isDone: true,
          });
        }
        await speakText(reply);
        finishProcessing();
        return;
      }

      const normalizedVoiceCmd = stripEdgePunct(queryText.trim().toLowerCase()).replace(
        /^(?:please|can\s+you|could\s+you|would\s+you|hey\s+kyro|hey\s+cairo)[,\s]+/i,
        ''
      );
      if (/^(?:open|show|go\s+to)\s+(?:kyro\s+)?shortcuts?$/i.test(normalizedVoiceCmd)) {
        openSettingsSection('shortcuts');
        const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const reply = 'Opened Shortcuts settings.';
        if (!isActiveViewRef.current && onBackgroundTurnRef.current) {
          onBackgroundTurnRef.current({
            userMsgId: `u-${Date.now()}`,
            assistantMsgId: `a-${Date.now() + 1}`,
            userText: queryText,
            assistantText: reply,
            timestamp: nowLabel,
            intent: 'SYSTEM_COMMAND',
            action: 'open_shortcuts',
            provider: selectedProviderRef.current,
            isDone: true,
          });
        }
        await speakText(reply);
        finishProcessing();
        return;
      }

      const matchedShortcut = matchShortcutByVoice(queryText, loadShortcuts());
      if (matchedShortcut) {
        const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        let reply = `Triggered shortcut: ${matchedShortcut.label}.`;
        if (matchedShortcut.actionType === 'command' && matchedShortcut.value) {
          const res = await executeCommand(matchedShortcut.value, selectedProviderRef.current, true);
          reply = res.text_response || reply;
        } else if (matchedShortcut.actionType === 'open_url' && matchedShortcut.value) {
          const res = await executeCommand(
            `open ${matchedShortcut.value}`,
            selectedProviderRef.current,
            true
          );
          reply = res.text_response || reply;
        } else {
          window.dispatchEvent(
            new CustomEvent('kyro:execute-shortcut', { detail: matchedShortcut })
          );
        }
        if (!isActiveViewRef.current && onBackgroundTurnRef.current) {
          onBackgroundTurnRef.current({
            userMsgId: `u-${Date.now()}`,
            assistantMsgId: `a-${Date.now() + 1}`,
            userText: queryText,
            assistantText: reply,
            timestamp: nowLabel,
            intent: 'SYSTEM_COMMAND',
            action: `shortcut:${matchedShortcut.id}`,
            provider: selectedProviderRef.current,
            isDone: true,
          });
        }
        if (matchedShortcut.actionType !== 'toggle_mute') {
          await speakText(reply);
        }
        finishProcessing();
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

      // Trigger saved multi-step Routine by voice phrase
      const matchedRoutine = matchRoutineByTrigger(queryText);
      if (matchedRoutine) {
        const stepLines: string[] = [];
        try {
          const result = await executeRoutine(matchedRoutine, {
            provider: currentProv,
            onStepUpdate: (progress) => {
              const label = `Step ${progress.stepIndex + 1}/${progress.totalSteps}: ${progress.step.value}`;
              let runningLine = '';
              if (progress.status === 'running') {
                runningLine = `Running ${label}...`;
              } else {
                const mark = progress.status === 'done' ? '✓' : '✗';
                stepLines.push(`${mark} ${label}${progress.output ? ` — ${progress.output}` : ''}`);
              }
              const combined = [
                stepLines.map((l) => `- ${l}`).join('\n'),
                runningLine ? `\n*${runningLine}*` : '',
              ]
                .filter(Boolean)
                .join('\n') || `Running ${matchedRoutine.name}...`;
              if (runInChat) {
                onBackgroundTurnRef.current?.({
                  userMsgId,
                  assistantMsgId,
                  userText: queryText,
                  assistantText: combined,
                  timestamp: nowLabel,
                  intent: 'SYSTEM_COMMAND',
                  action: 'routine',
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
                          action: 'routine',
                          isStreaming: true,
                        }
                      : msg
                  )
                );
              }
            },
          });

          const finalText = [
            result.lines.map((l) => `- ${l}`).join('\n'),
            `**${result.summary}**`,
          ]
            .filter(Boolean)
            .join('\n\n');

          if (runInChat) {
            onBackgroundTurnRef.current?.({
              userMsgId,
              assistantMsgId,
              userText: queryText,
              assistantText: finalText,
              timestamp: nowLabel,
              intent: 'SYSTEM_COMMAND',
              action: 'routine',
              latency: result.latencyMs,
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
                    action: 'routine',
                    latency: result.latencyMs,
                    isStreaming: false,
                  }
                : msg
            );
            dialogueRef.current = doneDialogue;
            setDialogue(doneDialogue);
            persistSession(doneDialogue, currentProv);
          }
          await speakText(result.summary);
        } catch (err: any) {
          const msg = `Routine error: ${err?.message || 'failed'}`;
          if (runInChat) {
            onBackgroundTurnRef.current?.({
              userMsgId,
              assistantMsgId,
              userText: queryText,
              assistantText: msg,
              timestamp: nowLabel,
              intent: 'SYSTEM_COMMAND',
              action: 'routine',
              provider: currentProv,
              isDone: true,
            });
          } else {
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

      // Autonomous voice-triggered Computer Control (keeps mode ON persistently until user turns it off)
      if (computerModeRef.current || isComputerControlIntent(queryText)) {
        onSetComputerModeRef.current?.(true);
        const cleanGoal = cleanComputerGoal(queryText);
        const stepLines: string[] = [];
        let summaryText = '';
        try {
          await runComputerControl(cleanGoal, (evt) => {
            startSafetyGuard();
            if (evt.event === 'step') {
              stepLines.push(`${evt.ok ? '✓' : '✗'} Step ${evt.step}: ${evt.summary || evt.action}`);
            } else if (evt.event === 'paused') {
              summaryText = evt.message || 'Paused — your cursor moved.';
            } else if (evt.event === 'resumed') {
              summaryText = '';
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
          if (runInChat) {
            onBackgroundTurnRef.current?.({
              userMsgId,
              assistantMsgId,
              userText: queryText,
              assistantText: msg,
              timestamp: nowLabel,
              intent: 'SYSTEM_COMMAND',
              action: 'computer_control',
              provider: currentProv,
              isDone: true,
            });
          } else {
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
          chatHistory.length > 0 ? chatHistory.slice(-10) : [{ role: 'user', content: queryText }],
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
          },
          undefined,
          undefined,
          { voiceMode: true }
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
      hasWokenSessionRef.current = true;
      awakeUntilRef.current = Number.MAX_SAFE_INTEGER;
      setIsAwake(true);
      onWakeRef.current?.();
      flashStatusNote('Listening continuously — say "mute" anytime', 3200);
      const greeting = pickWakeGreeting(transcript);
      await speakText(greeting, true);
    },
    [flashStatusNote, speakText]
  );

  const processRecordedBlob = useCallback(
    async (audioBlob: Blob, durationMs: number, passiveWake = false) => {
      if (!mountedRef.current || chatDictationActiveRef.current) return;
      if (passiveWake) {
        // When manually muted, NEVER capture or send audio to STT
        if (!isListeningRef.current) return;
        const stillNeedsPassive = headlessRef.current
          ? listenModeRef.current === 'wakeword' &&
            !hasWokenSessionRef.current &&
            Date.now() >= awakeUntilRef.current
          : !isActiveViewRef.current && Date.now() >= awakeUntilRef.current;
        if (!stillNeedsPassive && listenModeRef.current !== 'wakeword') return;
        if (audioBlob.size < 1200 || durationMs < 250) return;

        isTranscribingRef.current = true;
        try {
          // Respect the user's configured STT engine/pack/language
          const { text } = await transcribeAudio(audioBlob);
          if (!mountedRef.current || !isListeningRef.current || chatDictationActiveRef.current) {
            return;
          }
          const transcript = (text || '').trim();
          if (!transcript) return;

          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);
          if (!wakeCheck.matched) {
            flashStatusNote(`Heard "${transcript.slice(0, 28)}" — say "${wakeWordRef.current}"`, 2200);
            console.info(`[Wake Standby] Heard "${transcript}" (no wake match)`);
            return;
          }

          if (!isListeningRef.current) {
            setIsListening(true);
            isListeningRef.current = true;
            persistVoicePrefs({ voiceMicMuted: false });
          }

          // Check explicit voice mute command first
          if (isMuteVoiceIntent(transcript)) {
            hasWokenSessionRef.current = false;
            awakeUntilRef.current = 0;
            keepAwakeAfterSpeechRef.current = false;
            setIsAwake(false);
            setIsListening(false);
            isListeningRef.current = false;
            persistVoicePrefs({ voiceMicMuted: true });
            flashStatusNote('Muted — say "Hey Kyro" or unmute', 2400);
            return;
          }

          hasWokenSessionRef.current = true;
          awakeUntilRef.current = Number.MAX_SAFE_INTEGER;
          setIsAwake(true);
          onWakeRef.current?.();

          if (wakeCheck.remainder) {
            playWakeChime();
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
        if (!mountedRef.current || chatDictationActiveRef.current) {
          isTranscribingRef.current = false;
          setIsTranscribing(false);
          return;
        }
        const transcript = (text || '').trim();
        isTranscribingRef.current = false;
        setIsTranscribing(false);

        if (!transcript) {
          return;
        }

        // Voice mute command always works immediately
        if (isMuteVoiceIntent(transcript)) {
          hasWokenSessionRef.current = false;
          awakeUntilRef.current = 0;
          keepAwakeAfterSpeechRef.current = false;
          stopSpeaking();
          setIsAwake(false);
          setIsListening(false);
          isListeningRef.current = false;
          persistVoicePrefs({ voiceMicMuted: true });
          flashStatusNote('Muted — say "Hey Kyro" or unmute', 2400);
          return;
        }

        // Ignore background filler, tiny STT glitches, and self-echo
        if (
          listenModeRef.current !== 'ptt' &&
          isNoiseOrFillerTranscript(transcript, lastSpokenTextRef.current)
        ) {
          console.info(`[Noise Filter] Ignored "${transcript}"`);
          return;
        }

        if (captionClearTimerRef.current) {
          clearTimeout(captionClearTimerRef.current);
          captionClearTimerRef.current = null;
        }
        setLiveCaption(transcript);

        // In Chat/background mode: once woken, keep continuously listening until manually muted or "mute" spoken
        if (!isActiveViewRef.current) {
          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);
          if (wakeCheck.matched && !wakeCheck.remainder) {
            await triggerWakeGreeting(transcript);
            return;
          }
          hasWokenSessionRef.current = true;
          awakeUntilRef.current = Number.MAX_SAFE_INTEGER;
          setIsAwake(true);
          if (wakeCheck.matched) onWakeRef.current?.();
          await handleVoiceCommandRef.current(
            wakeCheck.matched && wakeCheck.remainder ? wakeCheck.remainder : transcript
          );
          return;
        }

        if (listenModeRef.current === 'wakeword') {
          const awakeNow = hasWokenSessionRef.current || Date.now() < awakeUntilRef.current;
          const wakeCheck = matchWakeWord(transcript, wakeWordRef.current);

          if (awakeNow) {
            // Already woken once: stay continuously listening and execute valid commands directly
            if (wakeCheck.matched && !wakeCheck.remainder) {
              await triggerWakeGreeting(transcript);
              return;
            }
            awakeUntilRef.current = Number.MAX_SAFE_INTEGER;
            await handleVoiceCommandRef.current(
              wakeCheck.matched && wakeCheck.remainder ? wakeCheck.remainder : transcript
            );
            return;
          }

          if (!wakeCheck.matched) {
            flashStatusNote(`Heard "${transcript.slice(0, 32)}" — say "${wakeWordRef.current}" or "Hello"`, 2600);
            return;
          }

          hasWokenSessionRef.current = true;
          awakeUntilRef.current = Number.MAX_SAFE_INTEGER;
          setIsAwake(true);
          onWakeRef.current?.();

          if (wakeCheck.remainder) {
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

    const resumeAudioIfSuspended = () => {
      if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
        audioContextRef.current.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resumeAudioIfSuspended);
    window.addEventListener('keydown', resumeAudioIfSuspended);

    const cleanup = () => {
      if (!active) return;
      active = false;
      window.removeEventListener('pointerdown', resumeAudioIfSuspended);
      window.removeEventListener('keydown', resumeAudioIfSuspended);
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
        stream.getAudioTracks().forEach((t) => {
          t.enabled = isListeningRef.current && !chatDictationActiveRef.current;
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
          if (!active || chatDictationActiveRef.current) return;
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
        let lastEmittedLevelStep = -1;
        let lastEmittedAt = 0;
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
            chatDictationActiveRef.current ||
            isSpeakingRef.current ||
            isProcessingRef.current ||
            isTranscribingRef.current;
          const awakeNow = hasWokenSessionRef.current || Date.now() < awakeUntilRef.current;
          // In unified headless mode, Chat IS the active workspace — obey listenMode directly:
          // - handsfree: actively listens & responds to every utterance immediately
          // - wakeword: waits for "Hey Kyro" once, then stays continuously awake until muted
          // - ptt: manual Record button only
          const needsWakeGate = headlessRef.current
            ? listenModeRef.current === 'wakeword' && !awakeNow
            : (!isActiveViewRef.current && !awakeNow) ||
              (listenModeRef.current === 'wakeword' && !awakeNow);
          const passiveStandby = isListeningRef.current && needsWakeGate;
          const activeListen =
            isListeningRef.current && !needsWakeGate && listenModeRef.current !== 'ptt';
          const canListen =
            isListeningRef.current &&
            (activeListen || passiveStandby) &&
            !busy &&
            Date.now() >= cooldownUntilRef.current;

          const nextLevel = activeListen && !busy ? visual : 0;
          if (headlessRef.current) {
            const nowMs = Date.now();
            const step = Math.round(nextLevel * 20);
            if (step !== lastEmittedLevelStep && (step === 0 || nowMs - lastEmittedAt >= 60)) {
              lastEmittedLevelStep = step;
              lastEmittedAt = nowMs;
              window.dispatchEvent(new CustomEvent<number>(VOICE_AUDIO_LEVEL_EVENT, { detail: nextLevel }));
            }
          } else {
            setAudioLevel(nextLevel);
          }

          if (listenModeRef.current !== 'ptt' && canListen && Date.now() >= calibrationUntil) {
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
                  ? Math.min(420, silenceTimeoutRef.current)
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
          audioContextRef.current?.resume().catch(() => {});
        }
        startMediaRecorder(false);
      }
      return;
    }

    if (isListening) {
      setIsListening(false);
      isListeningRef.current = false;
      persistVoicePrefs({ voiceMicMuted: true });
      stopRecordingQuietly(true);
      hasWokenSessionRef.current = false;
      awakeUntilRef.current = 0;
      setIsAwake(false);
      // Truly silence hardware mic stream when muted
      micStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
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
      audioContextRef.current?.resume().catch(() => {});
      cooldownUntilRef.current = Date.now() + 200;
    }
  };

  const handleModeChange = (nextMode: ListenMode) => {
    stopRecordingQuietly();
    hasWokenSessionRef.current = false;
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
    hasWokenSessionRef.current = false;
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

  const currentPhase: VoiceEngineSnapshot['phase'] = isSpeaking
    ? 'speaking'
    : isTranscribing
      ? 'transcribing'
      : isProcessing
        ? 'thinking'
        : isRecording
          ? 'recording'
          : 'listening';

  useEffect(() => {
    if (!onSnapshotChange) return;
    onSnapshotChange({
      phase: currentPhase,
      label: statusInfo.label,
      caption: liveCaption,
      isListening,
      isRecording,
      isTranscribing,
      isProcessing,
      isSpeaking,
      isAwake,
      listenMode,
      wakeWord,
      voiceSpeechEnabled,
      micError,
      statusNote,
    });
  }, [
    onSnapshotChange,
    currentPhase,
    statusInfo.label,
    liveCaption,
    isListening,
    isRecording,
    isTranscribing,
    isProcessing,
    isSpeaking,
    isAwake,
    listenMode,
    wakeWord,
    voiceSpeechEnabled,
    micError,
    statusNote,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      primaryAction: () => {
        handlePrimaryAction();
      },
      toggleMic: () => {
        if (listenModeRef.current === 'ptt') {
          handlePrimaryAction();
          return;
        }
        if (isListeningRef.current) {
          setIsListening(false);
          isListeningRef.current = false;
          persistVoicePrefs({ voiceMicMuted: true });
          stopRecordingQuietly(true);
          hasWokenSessionRef.current = false;
          awakeUntilRef.current = 0;
          setIsAwake(false);
          micStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setAudioLevel(0);
          window.dispatchEvent(new CustomEvent<number>(VOICE_AUDIO_LEVEL_EVENT, { detail: 0 }));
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
      },
      unmuteAndActivate: () => {
        if (!isListeningRef.current) {
          setIsListening(true);
          isListeningRef.current = true;
          persistVoicePrefs({ voiceMicMuted: false });
          stopRecordingQuietly();
          micStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = true;
          });
          cooldownUntilRef.current = Date.now() + 200;
        }
        if (
          listenModeRef.current === 'ptt' &&
          !isRecordingRef.current &&
          !isProcessingRef.current &&
          !isTranscribingRef.current
        ) {
          startMediaRecorder(false);
        }
      },
      stopSpeaking: () => {
        stopSpeaking();
      },
      toggleSpeechOutput: () => {
        const next = !voiceSpeechEnabledRef.current;
        setVoiceSpeechEnabled(next);
        voiceSpeechEnabledRef.current = next;
        const current = loadStoredSettings() || {};
        saveStoredSettings({ ...current, autoSpeak: next });
        if (!next) stopSpeaking();
      },
    }),
    [handlePrimaryAction, startMediaRecorder, stopRecordingQuietly, stopSpeaking]
  );

  const orbScale = 1 + (isSpeaking ? 0.08 : isRecording ? 0.05 + audioLevel * 0.14 : audioLevel * 0.06);

  if (headless) {
    return null;
  }

  if (drawerMode) {
    return (
      <div className="flex-1 flex flex-col select-none relative overflow-hidden font-sans h-full">
        {/* Compact Drawer Header */}
        <div className="h-12 px-4 border-b border-[#EBE5DC] dark:border-[#242424] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-bold text-[#18181B] dark:text-[#ECECEC] shrink-0">
              Voice
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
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
                  ? 'text-[#18181B] bg-[#EFE9DF] dark:text-[#ECECEC] dark:bg-[#2A2A2A]'
                  : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424]'
              }`}
            >
              {voiceSpeechEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onBackToChat}
              title="Close voice drawer"
              className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:text-[#ECECEC] dark:hover:bg-[#242424] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 flex flex-col items-center justify-between p-5 gap-4 overflow-y-auto no-scrollbar min-h-0">
          {/* Status Pill + Interactive Orb + Equalizer */}
          <div className="flex flex-col items-center justify-center my-auto gap-5 w-full">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] text-xs font-medium text-[#18181B] dark:text-[#ECECEC]">
              <span className={`w-2 h-2 rounded-full ${statusInfo.dot}`} />
              <span>{statusInfo.label}</span>
            </div>

            <div className="relative flex items-center justify-center w-40 h-40">
              {!micError && (isListening || isRecording || isSpeaking || isAwake) ? (
                <div
                  className={`absolute w-32 h-32 rounded-full border-2 pointer-events-none ${
                    isSpeaking || isAwake
                      ? 'border-[#2563EB]/55 kyro-ring-pulse-fast'
                      : isRecording
                        ? 'border-[#EF4444]/60 kyro-ring-pulse-fast'
                        : 'border-[#10B981]/45 kyro-ring-pulse'
                  }`}
                />
              ) : (
                <div className="absolute w-32 h-32 rounded-full border border-[#E5DFD5] dark:border-[#2A2A2A] pointer-events-none" />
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
                className="relative w-24 h-24 rounded-full flex items-center justify-center cursor-pointer transition-transform duration-100 focus:outline-none"
                style={{
                  transform: `scale(${orbScale})`,
                  background: isSpeaking
                    ? 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)'
                    : isRecording
                      ? 'linear-gradient(135deg, #DC2626 0%, #991B1B 100%)'
                      : isListening
                        ? 'linear-gradient(135deg, #27272A 0%, #18181B 100%)'
                        : '#3F3F46',
                }}
              >
                <div className="flex items-center gap-1 h-8">
                  {[0.5, 0.85, 1.15, 0.8, 0.45].map((factor, idx) => {
                    const isWorking = isTranscribing || isProcessing;
                    const active = !micError && (isSpeaking || isRecording || isListening || isWorking);
                    const baseHeight = isSpeaking
                      ? 18 + factor * 10
                      : isRecording
                        ? 14 + factor * 12 + audioLevel * 14
                        : isWorking
                          ? 12 + factor * 8
                          : isListening
                            ? 10 + factor * 8 + audioLevel * 16
                            : 4;
                    return (
                      <span
                        key={idx}
                        className="w-1.5 rounded-full bg-white transition-all duration-100"
                        style={{
                          height: `${Math.max(4, Math.min(30, baseHeight))}px`,
                          opacity: active ? 0.94 : 0.35,
                        }}
                      />
                    );
                  })}
                </div>
              </button>
            </div>

            <div className="w-full text-center space-y-1 px-2">
              {liveCaption && (
                <p className="text-xs text-[#18181B] dark:text-[#ECECEC] leading-relaxed line-clamp-3">
                  {liveCaption}
                </p>
              )}
              <p className="text-[11px] text-[#8E887F] dark:text-[#8A8A8A] leading-snug">
                {micError ||
                  statusNote ||
                  (!isListening
                    ? `Muted — click Unmute or say "${wakeWord}"`
                    : `Say "${wakeWord}" — replies appear live in Chat`)}
              </p>
            </div>
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            onClick={handlePrimaryAction}
            className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 ${
              isSpeaking
                ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] dark:bg-[#172554]/60 dark:text-[#60A5FA] dark:border-[#1E3A8A]'
                : isRecording && listenMode === 'ptt'
                  ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]'
                  : !isListening
                    ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] dark:bg-[#2A1414] dark:text-[#F87171] dark:border-[#522222]'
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
                <MicOff className="w-3.5 h-3.5" />
                <span>Mute Mic</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                <span>Unmute Mic</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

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
            selectedEngine={ttsProvider as TTSEngineId}
            onSelectEngine={(nextEngine) => {
              setTtsProvider(nextEngine);
              ttsProviderRef.current = nextEngine;
              turnLockedVoiceRef.current = null;
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, ttsProvider: nextEngine });
            }}
            onSelectVoice={(nextVoice) => {
              setSelectedVoice(nextVoice);
              selectedVoiceRef.current = nextVoice;
              turnLockedVoiceRef.current = null;
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, selectedVoice: nextVoice });
            }}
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
                <div className="flex items-center gap-1.5 h-10">
                  {[0.5, 0.85, 1.15, 0.8, 0.45].map((factor, idx) => {
                    const isWorking = isTranscribing || isProcessing;
                    const active = !micError && (isSpeaking || isRecording || isListening || isWorking);
                    const baseHeight = isSpeaking
                      ? 22 + factor * 12
                      : isRecording
                        ? 18 + factor * 14 + audioLevel * 18
                        : isWorking
                          ? 14 + factor * 11
                          : isListening
                            ? 12 + factor * 10 + audioLevel * 22
                            : 4;
                    return (
                      <span
                        key={idx}
                        className={`w-1.5 rounded-full transition-all duration-100 ${
                          isWorking ? 'bg-[#FEF3C7]' : 'bg-white'
                        } ${active ? 'kyro-wave-bar' : ''}`}
                        style={{
                          height: `${Math.max(4, Math.min(36, baseHeight))}px`,
                          opacity: active ? 0.94 : 0.35,
                          animationDelay: active ? `${idx * 0.14}s` : undefined,
                          animationDuration: isSpeaking || isRecording
                            ? '0.68s'
                            : isWorking
                              ? '0.88s'
                              : '1.25s',
                        }}
                      />
                    );
                  })}
                </div>
              </button>
            </div>

            {/* Dynamic Live Sound-Wave Equalizer */}
            <div className="w-52 space-y-2 text-center">
              <div className="h-7 flex items-center justify-center gap-1" aria-hidden="true">
                {[0.28, 0.4, 0.56, 0.72, 0.88, 0.98, 1, 0.92, 1, 0.96, 0.82, 0.68, 0.52, 0.38, 0.28].map(
                  (envelope, idx) => {
                    const isWorking = isTranscribing || isProcessing;
                    const waveActive =
                      !micError &&
                      (isSpeaking || isRecording || isListening || isWorking);
                    const isCalmMuted = !waveActive;
                    const barHeight = isCalmMuted
                      ? 3
                      : isSpeaking
                        ? Math.round(8 + envelope * 18)
                        : isRecording
                          ? Math.round(7 + envelope * 14 + audioLevel * 12 * envelope)
                          : isWorking
                            ? Math.round(6 + envelope * 12)
                            : Math.round(6 + envelope * 10 + audioLevel * 16 * envelope);
                    const barColor = isCalmMuted
                      ? 'bg-[#D6CEC2] dark:bg-[#3A3A3A]'
                      : isRecording
                        ? 'bg-[#EF4444]'
                        : isSpeaking || isAwake || isWorking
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
                : 'overflow-y-auto no-scrollbar space-y-6'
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
});

VoiceAssistantView.displayName = 'VoiceAssistantView';
