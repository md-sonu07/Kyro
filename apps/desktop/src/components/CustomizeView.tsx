import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Activity,
  BotMessageSquare,
  Check,
  Code2,
  Cpu,
  Database,
  Download,
  Gauge,
  Globe,
  HardDrive,
  Keyboard,
  Lock,
  Mic,
  Monitor,
  MousePointer2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  User,
  Volume2,
  Wifi,
} from 'lucide-react';
import { Button, Input, Dropdown, Checkbox } from './ui';
import { LocalModelsTab } from './LocalModelsTab';
import { ActivityLogsTab } from './ActivityLogsTab';
import { ShortcutsTab } from './ShortcutsTab';
import { LLMProvidersTab, ProviderConfig, ProviderKey } from './LLMProvidersTab';
import {
  checkBackendHealth,
  clearActivityLogs,
  clearStoredChatHistory,
  DEFAULT_API_BASE_URL,
  discoverAIEndpoints,
  DiscoveredEndpoint,
  DiscoveryResponse,
  fetchProviderModels,
  getModelPacks,
  getSystemInfo,
  getTTSVoices,
  getVoiceStatus,
  loadStoredSettings,
  ModelPackInfo,
  OPEN_SETTINGS_SECTION_EVENT,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
  synthesizeSpeechWithMeta,
  testLLMProvider,
  TTSVoiceInfo,
  LLMTestResult,
} from '../services/api';
import { VoicePickerModal } from './VoicePickerModal';
import {
  CursorPresetId,
  moveComputerCursor,
} from '../services/computer';
import { applyTheme, ThemeMode } from '../services/theme';
import { BackendHealthResponse, SystemInfoResponse, VoiceStatusResponse } from '../types';

interface KyroSettings {
  userName: string;
  themeMode: ThemeMode;
  activeProvider: string;
  systemPrompt: string;
  wakeWord: string;
  autoListen: boolean;
  notchHudEnabled: boolean;
  silenceTimeoutMs: number;
  speechLanguage: string;
  sttProvider: 'auto' | 'tinyasr' | 'gemini' | 'groq' | 'openai' | 'custom';
  activeSttModelPack: string;
  customSttUrl: string;
  customSttKey: string;
  customSttModel: string;
  ttsProvider: 'auto' | 'edge_tts' | 'piper' | 'mithi' | 'macos_say' | 'custom';
  selectedVoice: string;
  speechSpeed: number;
  speechPitch: number;
  autoSpeak: boolean;
  customTtsUrl: string;
  customTtsKey: string;
  customTtsVoiceId: string;
  customJsonParams: string;
  apiBaseUrl: string;
  streamResponses: boolean;
  requestTimeoutSec: number;
  logAutoRefreshSec: number;
  maxActivityLogs: number;
  verboseLogging: boolean;
  cursorStyle: CursorPresetId;
  customCursorUrl: string;
  cursorHotspotX: number;
  cursorHotspotY: number;
  providers: {
    ollama: ProviderConfig;
    openai: ProviderConfig;
    claude: ProviderConfig;
    gemini: ProviderConfig;
    groq: ProviderConfig;
    deepseek: ProviderConfig;
    custom: ProviderConfig & { name: string };
  };
}

const DEFAULT_SETTINGS: KyroSettings = {
  userName: 'Danish',
  themeMode: 'light',
  activeProvider: 'gemini',
  systemPrompt:
    'You are Kyro, an autonomous, fast, intelligent AI desktop assistant. Answer concisely and helpfully.',
  wakeWord: 'Hey Kyro',
  autoListen: true,
  notchHudEnabled: true,
  silenceTimeoutMs: 550,
  speechLanguage: 'en-US',
  sttProvider: 'auto',
  activeSttModelPack: 'auto',
  customSttUrl: '',
  customSttKey: '',
  customSttModel: 'whisper-1',
  ttsProvider: 'auto',
  selectedVoice: 'en-US-JennyNeural',
  speechSpeed: 1.05,
  speechPitch: 1.0,
  autoSpeak: true,
  customTtsUrl: '',
  customTtsKey: '',
  customTtsVoiceId: '',
  customJsonParams: JSON.stringify(
    {
      headers: {
        'X-Kyro-Client': 'desktop-macos',
      },
    },
    null,
    2
  ),
  apiBaseUrl: DEFAULT_API_BASE_URL,
  streamResponses: true,
  requestTimeoutSec: 30,
  logAutoRefreshSec: 3,
  maxActivityLogs: 150,
  verboseLogging: false,
  cursorStyle: 'sky-arrow',
  customCursorUrl: '',
  cursorHotspotX: 0,
  cursorHotspotY: 0,
  providers: {
    ollama: {
      baseUrl: 'http://localhost:11434',
      apiKey: '',
      model: 'qwen3:8b',
      temperature: 0.7,
      maxTokens: 4096,
    },
    openai: {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
      temperature: 0.7,
      maxTokens: 4096,
    },
    claude: {
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      model: 'claude-3-5-sonnet-latest',
      temperature: 0.7,
      maxTokens: 4096,
    },
    gemini: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      model: 'gemini-flash-latest',
      temperature: 0.7,
      maxTokens: 4096,
    },
    groq: {
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: '',
      model: 'llama-3.3-70b-versatile',
      temperature: 0.7,
      maxTokens: 4096,
    },
    deepseek: {
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      temperature: 0.7,
      maxTokens: 4096,
    },
    custom: {
      name: 'LMStudio / vLLM',
      baseUrl: 'http://localhost:1234/v1',
      apiKey: '',
      model: 'local-model',
      temperature: 0.7,
      maxTokens: 4096,
    },
  },
};

function mergeSettings(raw: Partial<KyroSettings> | null): KyroSettings {
  if (!raw) return DEFAULT_SETTINGS;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    providers: {
      ollama: { ...DEFAULT_SETTINGS.providers.ollama, ...(raw.providers?.ollama || {}) },
      openai: { ...DEFAULT_SETTINGS.providers.openai, ...(raw.providers?.openai || {}) },
      claude: { ...DEFAULT_SETTINGS.providers.claude, ...(raw.providers?.claude || {}) },
      gemini: { ...DEFAULT_SETTINGS.providers.gemini, ...(raw.providers?.gemini || {}) },
      groq: { ...DEFAULT_SETTINGS.providers.groq, ...(raw.providers?.groq || {}) },
      deepseek: { ...DEFAULT_SETTINGS.providers.deepseek, ...(raw.providers?.deepseek || {}) },
      custom: { ...DEFAULT_SETTINGS.providers.custom, ...(raw.providers?.custom || {}) },
    },
  };
}

type SettingsPageId =
  | 'general'
  | 'models'
  | 'downloads'
  | 'voice'
  | 'stt'
  | 'shortcuts'
  | 'logs'
  | 'system'
  | 'advanced';

interface NavItem {
  id: SettingsPageId;
  label: string;
  icon: React.ElementType;
  keywords: string;
}

const SETTINGS_NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'General',
    items: [
      { id: 'general', label: 'Profile & Persona', icon: User, keywords: 'profile name persona prompt notch hud popup overlay' },
    ],
  },
  {
    title: 'AI & Models',
    items: [
      { id: 'models', label: 'LLM Providers', icon: Sparkles, keywords: 'llm ollama gemini openai claude groq deepseek custom' },
      { id: 'downloads', label: 'Local Models', icon: HardDrive, keywords: 'download delete tinyasr piper vad preview switch custom import' },
    ],
  },
  {
    title: 'Voice & Audio',
    items: [
      { id: 'voice', label: 'Voice & TTS', icon: Volume2, keywords: 'voice tts edge piper macos speed pitch' },
      { id: 'stt', label: 'Speech & STT', icon: Mic, keywords: 'speech stt whisper tinyasr wake word language notch hud popup overlay' },
      { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard, keywords: 'shortcuts hotkeys keybindings mute speaker recording assistant computer' },
    ],
  },
  {
    title: 'System',
    items: [
      { id: 'logs', label: 'Activity Logs', icon: Activity, keywords: 'logs history requests errors latency' },
      { id: 'system', label: 'System & Safety', icon: Shield, keywords: 'system runtime security cors health cursor arrow pointer' },
      { id: 'advanced', label: 'Advanced', icon: Code2, keywords: 'json headers reset defaults timeout streaming url' },
    ],
  },
];

const ALL_NAV_ITEMS = SETTINGS_NAV_GROUPS.flatMap((g) => g.items);

const PERSONA_PRESETS: Array<{ value: string; label: string; prompt: string }> = [
  {
    value: 'default',
    label: 'Kyro Default',
    prompt:
      'You are Kyro, an autonomous, fast, intelligent AI desktop assistant. Answer concisely and helpfully.',
  },
  {
    value: 'concise',
    label: 'Concise Assistant',
    prompt: 'Be brief, direct, and action-oriented. Avoid filler words and answer in short sentences.',
  },
  {
    value: 'developer',
    label: 'Developer Mode',
    prompt:
      'You are Kyro, a pragmatic software engineering assistant. Give accurate code, exact CLI commands, and clear trade-offs.',
  },
  {
    value: 'hinglish',
    label: 'Hindi / Hinglish',
    prompt:
      'You are Kyro, a friendly macOS personal assistant. Reply naturally in clear, concise Hindi/Hinglish unless asked otherwise.',
  },
];

const LOG_REFRESH_OPTIONS = [
  { value: '0', label: 'Manual only' },
  { value: '2', label: 'Every 2s' },
  { value: '3', label: 'Every 3s' },
  { value: '5', label: 'Every 5s' },
  { value: '10', label: 'Every 10s' },
];

const MAX_LOG_OPTIONS = [
  { value: '50', label: '50 entries' },
  { value: '150', label: '150 entries' },
  { value: '300', label: '300 entries' },
  { value: '500', label: '500 entries' },
];

interface CustomizeViewProps {
  initialPage?: SettingsPageId | null;
}

export const CustomizeView: React.FC<CustomizeViewProps> = ({ initialPage }) => {
  const [activePage, setActivePage] = useState<SettingsPageId>(initialPage || 'general');
  const [navQuery, setNavQuery] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  const [settings, setSettings] = useState<KyroSettings>(() =>
    mergeSettings(loadStoredSettings() as Partial<KyroSettings> | null)
  );
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState<string>(() =>
    JSON.stringify(mergeSettings(loadStoredSettings() as Partial<KyroSettings> | null))
  );
  const [toast, setToast] = useState<{ msg: string; type: 'ok' | 'err' } | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [llmTests, setLlmTests] = useState<Record<string, LLMTestResult>>({});
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null);
  const [connectErrors, setConnectErrors] = useState<Record<string, string>>({});
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const settingsRef = useRef<KyroSettings>(settings);
  const autoFetchTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    return () => {
      Object.values(autoFetchTimersRef.current).forEach((t) => clearTimeout(t));
    };
  }, []);

  const [availableVoices, setAvailableVoices] = useState<TTSVoiceInfo[]>([]);
  const [installedSttPacks, setInstalledSttPacks] = useState<ModelPackInfo[]>([]);
  const [testSpeechText, setTestSpeechText] = useState('Hello! Kyro neural voice engine is ready.');
  const [isPlayingTestVoice, setIsPlayingTestVoice] = useState(false);
  const [isVoicePickerOpen, setIsVoicePickerOpen] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewTokenRef = useRef(0);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [sysInfo, setSysInfo] = useState<SystemInfoResponse | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatusResponse | null>(null);
  const [healthInfo, setHealthInfo] = useState<BackendHealthResponse | null>(null);
  const [checkingSystem, setCheckingSystem] = useState(false);

  const [pingingApi, setPingingApi] = useState(false);
  const [pingResult, setPingResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const isDirty = JSON.stringify(settings) !== lastSavedSnapshot;

  const savedProviders = useMemo(() => {
    try {
      const parsed = JSON.parse(lastSavedSnapshot) as Partial<KyroSettings>;
      return mergeSettings(parsed).providers;
    } catch {
      return DEFAULT_SETTINGS.providers;
    }
  }, [lastSavedSnapshot]);

  const showToast = (msg: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2600);
  };

  const commitSettings = (next: KyroSettings, message = 'Settings saved') => {
    setSettings(next);
    saveStoredSettings(next);
    setLastSavedSnapshot(JSON.stringify(next));
    showToast(message, 'ok');
  };

  const refreshVoicesAndPacks = () => {
    getTTSVoices().then((v) => v.length > 0 && setAvailableVoices(v)).catch(() => {});
    getModelPacks()
      .then((res) => setInstalledSttPacks(res.models.filter((m) => m.category === 'stt' && m.installed)))
      .catch(() => {});
  };

  const refreshSystemDiagnostics = async () => {
    setCheckingSystem(true);
    try {
      const [sys, voice, health] = await Promise.allSettled([
        getSystemInfo(),
        getVoiceStatus(),
        checkBackendHealth(),
      ]);
      if (sys.status === 'fulfilled') setSysInfo(sys.value);
      if (voice.status === 'fulfilled') setVoiceStatus(voice.value);
      setHealthInfo(health.status === 'fulfilled' ? health.value : null);
    } finally {
      setCheckingSystem(false);
    }
  };

  useEffect(() => {
    refreshVoicesAndPacks();
  }, []);

  useEffect(() => {
    const syncExternalSettings = () => {
      const stored = loadStoredSettings();
      if (!stored) return;
      setSettings((prev) => {
        const nextTheme: ThemeMode =
          stored.themeMode === 'light' || stored.themeMode === 'dark' || stored.themeMode === 'system'
            ? stored.themeMode
            : prev.themeMode;
        if (nextTheme === prev.themeMode && stored.sttProvider === prev.sttProvider && stored.ttsProvider === prev.ttsProvider) {
          return prev;
        }
        return {
          ...prev,
          themeMode: nextTheme,
          sttProvider: stored.sttProvider || prev.sttProvider,
          ttsProvider: stored.ttsProvider || prev.ttsProvider,
        };
      });
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, syncExternalSettings);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, syncExternalSettings);
  }, []);

  useEffect(() => {
    if (initialPage) setActivePage(initialPage);
  }, [initialPage]);

  useEffect(() => {
    const onOpenSection = (e: Event) => {
      const page = (e as CustomEvent<{ page?: SettingsPageId }>)?.detail?.page;
      if (page) setActivePage(page);
    };
    window.addEventListener(OPEN_SETTINGS_SECTION_EVENT, onOpenSection);
    return () => window.removeEventListener(OPEN_SETTINGS_SECTION_EVENT, onOpenSection);
  }, []);

  useEffect(() => {
    if (activePage !== 'system') return;
    refreshSystemDiagnostics();
  }, [activePage]);

  const handleSave = () => {
    try {
      if (settings.customJsonParams.trim()) {
        JSON.parse(settings.customJsonParams);
      }
      setJsonError(null);
    } catch (e: any) {
      setJsonError(`JSON error: ${e.message}`);
      setActivePage('advanced');
      showToast('Invalid JSON in Advanced settings', 'err');
      return;
    }
    commitSettings(settings, 'Saved');
  };

  const handleResetDefaults = () => {
    if (window.confirm('Reset all Kyro settings to defaults?')) {
      commitSettings(DEFAULT_SETTINGS, 'Reset to defaults');
      setPingResult(null);
    }
  };

  const handleClearLogs = async () => {
    if (!window.confirm('Clear all activity logs on backend?')) return;
    try {
      await clearActivityLogs();
      showToast('Activity logs cleared', 'ok');
    } catch (e: any) {
      showToast(e.message || 'Failed to clear logs', 'err');
    }
  };

  const handleClearChats = () => {
    if (!window.confirm('Delete all saved chat sessions from this device?')) return;
    clearStoredChatHistory();
    showToast('Chat history cleared', 'ok');
  };

  const handlePingApi = async () => {
    setPingingApi(true);
    setPingResult(null);
    const start = performance.now();
    try {
      const res = await checkBackendHealth(settings.apiBaseUrl);
      const ms = Math.round(performance.now() - start);
      setPingResult({ ok: true, msg: `Connected · ${ms}ms · v${res.version}` });
    } catch (e: any) {
      setPingResult({ ok: false, msg: e.message || 'Unable to reach backend' });
    } finally {
      setPingingApi(false);
    }
  };

  const getCustomHeaders = (): Record<string, string> | undefined => {
    try {
      const parsed = JSON.parse(settingsRef.current.customJsonParams || '{}');
      if (parsed.headers && typeof parsed.headers === 'object') {
        return parsed.headers;
      }
    } catch {}
    return undefined;
  };

  const handleDiscoverEndpoints = async () => {
    setDiscovering(true);
    try {
      const res = await discoverAIEndpoints();
      setDiscovery(res);
    } finally {
      setDiscovering(false);
    }
  };

  useEffect(() => {
    if (activePage !== 'models') return;
    void handleDiscoverEndpoints();
  }, [activePage]);

  const handleConnectProvider = async (
    key: ProviderKey,
    overrides?: { apiKey?: string; baseUrl?: string; name?: string },
    silent = false
  ) => {
    setConnectingProvider(key);
    setConnectErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const currentCfg = settingsRef.current.providers[key];
    const effectiveKey = overrides?.apiKey !== undefined ? overrides.apiKey : currentCfg.apiKey;
    const effectiveUrl = overrides?.baseUrl !== undefined ? overrides.baseUrl : currentCfg.baseUrl;

    try {
      const res = await fetchProviderModels({
        provider: key,
        api_key: effectiveKey?.trim() || undefined,
        base_url:
          key === 'ollama' || key === 'custom' || overrides?.baseUrl || effectiveUrl?.trim()
            ? effectiveUrl?.trim() || undefined
            : undefined,
        custom_headers: getCustomHeaders(),
      });

      if (!res.ok) {
        setConnectErrors((prev) => ({ ...prev, [key]: res.error || 'Failed to fetch models' }));
        setSettings((prev) => ({
          ...prev,
          providers: {
            ...prev.providers,
            [key]: {
              ...prev.providers[key],
              ...(overrides?.baseUrl !== undefined ? { baseUrl: overrides.baseUrl } : {}),
              ...(overrides?.apiKey !== undefined ? { apiKey: overrides.apiKey } : {}),
              ...(key === 'custom' && overrides?.name ? { name: overrides.name } : {}),
              connected: false,
            },
          },
        }));
        if (!silent) showToast(res.error || `Failed to connect ${key}`, 'err');
        return;
      }

      if (key === 'ollama') {
        setOllamaModels(res.models.map((m) => m.id));
      }

      const prevCfg = settingsRef.current.providers[key];
      const existingEnabled = Array.isArray(prevCfg.enabledModels) ? prevCfg.enabledModels : [];
      const fetchedIds = new Set(res.models.map((m) => m.id));
      let nextEnabled = existingEnabled.filter((id) => fetchedIds.has(id));
      if (nextEnabled.length === 0 && res.models.length > 0) {
        const freeModels = res.models.filter((m) => m.free).slice(0, 3).map((m) => m.id);
        const seed = new Set<string>(freeModels.length > 0 ? freeModels : [res.models[0].id]);
        if (prevCfg.model && fetchedIds.has(prevCfg.model)) seed.add(prevCfg.model);
        nextEnabled = Array.from(seed);
      }

      const nextDefaultModel =
        prevCfg.model && fetchedIds.has(prevCfg.model)
          ? prevCfg.model
          : nextEnabled[0] || res.models[0]?.id || prevCfg.model;

      const updated: KyroSettings = {
        ...settingsRef.current,
        providers: {
          ...settingsRef.current.providers,
          [key]: {
            ...prevCfg,
            ...(overrides?.baseUrl !== undefined ? { baseUrl: overrides.baseUrl } : {}),
            ...(overrides?.apiKey !== undefined ? { apiKey: overrides.apiKey } : {}),
            ...(key === 'custom' && overrides?.name ? { name: overrides.name } : {}),
            model: nextDefaultModel,
            fetchedModels: res.models,
            enabledModels: nextEnabled,
            connected: true,
          },
        },
      };
      commitSettings(
        updated,
        silent
          ? `Found ${res.models.length} models (${res.free_count} free)`
          : `Connected · ${res.models.length} models (${res.free_count} free)`
      );
    } finally {
      setConnectingProvider((curr) => (curr === key ? null : curr));
    }
  };

  const scheduleAutoFetch = (key: ProviderKey, patch: Partial<ProviderConfig & { name?: string }>) => {
    const existing = autoFetchTimersRef.current[key];
    if (existing) clearTimeout(existing);

    const nextKey = patch.apiKey !== undefined ? patch.apiKey : settingsRef.current.providers[key].apiKey;
    const nextUrl = patch.baseUrl !== undefined ? patch.baseUrl : settingsRef.current.providers[key].baseUrl;

    const shouldFetch =
      (patch.apiKey !== undefined && nextKey.trim().length >= 10) ||
      (patch.baseUrl !== undefined &&
        /^https?:\/\/.+/.test(nextUrl.trim()) &&
        (key === 'ollama' || key === 'custom' || nextKey.trim().length >= 10));

    if (!shouldFetch) return;
    autoFetchTimersRef.current[key] = setTimeout(() => {
      void handleConnectProvider(key, { apiKey: nextKey, baseUrl: nextUrl }, true);
    }, 700);
  };

  const updateProvider = (key: ProviderKey, patch: Partial<ProviderConfig & { name?: string }>) => {
    setSettings((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [key]: { ...prev.providers[key], ...patch },
      },
    }));
    if (patch.apiKey !== undefined || patch.baseUrl !== undefined) {
      scheduleAutoFetch(key, patch);
    }
  };

  const handleToggleEnabledModel = (key: ProviderKey, modelId: string) => {
    setSettings((prev) => {
      const cfg = prev.providers[key];
      const current = Array.isArray(cfg.enabledModels) ? cfg.enabledModels : [];
      const exists = current.includes(modelId);
      const nextEnabled = exists ? current.filter((id) => id !== modelId) : [...current, modelId];
      const nextModel =
        !exists && (!cfg.model || current.length === 0)
          ? modelId
          : exists && cfg.model === modelId
            ? nextEnabled[0] || cfg.model
            : cfg.model;
      return {
        ...prev,
        providers: {
          ...prev.providers,
          [key]: {
            ...cfg,
            enabledModels: nextEnabled,
            model: nextModel,
          },
        },
      };
    });
  };

  const handleRevertProvider = (key: ProviderKey) => {
    setSettings((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [key]: { ...savedProviders[key] },
      },
    }));
    showToast('Reverted unsaved changes', 'ok');
  };

  const handleSaveProviderSettings = (providerLabel: string) => {
    commitSettings(settings, `Saved ${providerLabel} settings`);
  };

  const handleUseDiscoveredEndpoint = (ep: DiscoveredEndpoint): ProviderKey => {
    const targetKey = (
      ['ollama', 'openai', 'claude', 'gemini', 'groq', 'deepseek', 'custom'].includes(ep.provider)
        ? ep.provider
        : 'custom'
    ) as ProviderKey;

    if (ep.local && ep.models.length > 0) {
      const enabledIds = ep.models.slice(0, 6).map((m) => m.id);
      const next: KyroSettings = {
        ...settingsRef.current,
        activeProvider: targetKey,
        providers: {
          ...settingsRef.current.providers,
          [targetKey]: {
            ...settingsRef.current.providers[targetKey],
            ...(targetKey === 'custom' ? { name: ep.name } : {}),
            baseUrl: ep.base_url,
            model: enabledIds[0],
            fetchedModels: ep.models,
            enabledModels: enabledIds,
            connected: true,
          },
        },
      };
      commitSettings(next, `Connected ${ep.name} (${ep.models.length} local models)`);
      if (targetKey === 'ollama') setOllamaModels(ep.models.map((m) => m.id));
      return targetKey;
    }

    const patch: Partial<ProviderConfig & { name?: string }> = { baseUrl: ep.base_url };
    if (targetKey === 'custom') {
      patch.name = ep.name;
    }
    updateProvider(targetKey, patch);

    const hasKey = Boolean(settingsRef.current.providers[targetKey].apiKey?.trim());
    if (ep.local || ep.available || hasKey) {
      void handleConnectProvider(targetKey, { baseUrl: ep.base_url, name: ep.name });
    } else {
      showToast(`Configured ${ep.name} — paste API key to auto-fetch models`, 'ok');
    }
    return targetKey;
  };

  const handleDismissConnectError = (key: ProviderKey) => {
    setConnectErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleDismissTestResult = (key: ProviderKey) => {
    setLlmTests((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleTestLLM = async (key: ProviderKey) => {
    setTestingProvider(key);
    const cfg = settings.providers[key];
    let customHeaders: Record<string, string> | undefined;
    try {
      const parsed = JSON.parse(settings.customJsonParams || '{}');
      if (parsed.headers && typeof parsed.headers === 'object') {
        customHeaders = parsed.headers;
      }
    } catch {}
    try {
      const res = await testLLMProvider({
        provider: key,
        model: cfg.model || undefined,
        api_key: cfg.apiKey || undefined,
        base_url: key === 'ollama' || key === 'custom' ? cfg.baseUrl || undefined : undefined,
        temperature: cfg.temperature,
        max_tokens: 32,
        custom_headers: customHeaders,
      });
      setLlmTests((prev) => ({ ...prev, [key]: res }));
      if (key === 'ollama' && res.available_models?.length) {
        setOllamaModels(res.available_models);
      }
    } finally {
      setTestingProvider(null);
    }
  };

  const handlePlayVoiceTest = async () => {
    // Stop any previous preview audio / request cleanly so previews never overlap
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (window.speechSynthesis) window.speechSynthesis.cancel();

    if (isPlayingTestVoice) {
      setIsPlayingTestVoice(false);
      return;
    }

    const token = ++previewTokenRef.current;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setIsPlayingTestVoice(true);
    try {
      const res = await synthesizeSpeechWithMeta(
        testSpeechText,
        settings.selectedVoice,
        settings.ttsProvider,
        controller.signal
      );
      if (previewTokenRef.current !== token) return;

      if (res.fallbackFrom) {
        showToast(
          `Fallback: ${res.fallbackFrom} → ${res.provider}${res.voice ? ` (${res.voice})` : ''}`,
          'err'
        );
      }

      if (res.blob && res.blob.size > 0) {
        const audioUrl = URL.createObjectURL(res.blob);
        const audio = new Audio(audioUrl);
        audio.playbackRate = settings.speechSpeed;
        previewAudioRef.current = audio;
        previewUrlRef.current = audioUrl;
        audio.onended = () => {
          if (previewTokenRef.current === token) {
            setIsPlayingTestVoice(false);
            URL.revokeObjectURL(audioUrl);
            previewAudioRef.current = null;
            previewUrlRef.current = null;
          }
        };
        audio.onerror = () => {
          if (previewTokenRef.current === token) {
            setIsPlayingTestVoice(false);
            URL.revokeObjectURL(audioUrl);
            previewAudioRef.current = null;
            previewUrlRef.current = null;
          }
        };
        await audio.play();
      } else if (window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(testSpeechText);
        u.rate = settings.speechSpeed;
        u.pitch = settings.speechPitch;
        u.onend = () => {
          if (previewTokenRef.current === token) setIsPlayingTestVoice(false);
        };
        u.onerror = () => {
          if (previewTokenRef.current === token) setIsPlayingTestVoice(false);
        };
        window.speechSynthesis.speak(u);
      } else {
        setIsPlayingTestVoice(false);
      }
    } catch {
      if (previewTokenRef.current === token) setIsPlayingTestVoice(false);
    }
  };

  const handleExportConfig = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(settings, null, 2));
    const a = document.createElement('a');
    a.href = dataStr;
    a.download = `kyro-settings-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleImportConfig = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target?.result as string);
        commitSettings(mergeSettings(parsed), 'Settings imported');
      } catch {
        showToast('Invalid JSON file', 'err');
      }
    };
    reader.readAsText(file);
  };

  const formatJson = () => {
    try {
      const parsed = JSON.parse(settings.customJsonParams);
      setSettings((prev) => ({ ...prev, customJsonParams: JSON.stringify(parsed, null, 2) }));
      setJsonError(null);
    } catch (e: any) {
      setJsonError(e.message);
    }
  };

  const ttsProviderOptions = [
    { value: 'auto', label: 'Auto (Custom → Piper → Edge → macOS)' },
    { value: 'edge_tts', label: 'Edge-TTS (Free Online, HI/EN)' },
    { value: 'piper', label: 'Piper (Local Offline)' },
    { value: 'mithi', label: 'Mithi (Local Offline, 11 Indic + EN)' },
    { value: 'macos_say', label: 'macOS Built-in (Offline)' },
    { value: 'custom', label: 'Custom TTS URL' },
  ];

  const sttProviderOptions = [
    { value: 'auto', label: 'Auto (Custom → TinyASR → Cloud)' },
    { value: 'tinyasr', label: 'TinyASR (Local Offline)' },
    { value: 'gemini', label: 'Google Gemini Audio' },
    { value: 'groq', label: 'Groq Whisper' },
    { value: 'openai', label: 'OpenAI Whisper' },
    { value: 'custom', label: 'Custom STT URL' },
  ];

  const sttPackOptions = [
    { value: 'auto', label: 'Auto by language' },
    ...installedSttPacks.map((p) => ({ value: p.id, label: `${p.name} (${p.size_mb} MB)` })),
  ];

  const filteredVoicesForEngine = (engine: KyroSettings['ttsProvider']) => {
    if (engine === 'auto') return availableVoices;
    if (engine === 'custom') return [];
    return availableVoices.filter((v) => (v.provider || 'edge_tts') === engine);
  };

  const engineVoices = filteredVoicesForEngine(settings.ttsProvider);

  const voiceOptions = engineVoices.map((v) => ({
    value: v.id,
    label: v.name,
    badge:
      v.provider === 'piper'
        ? 'Local'
        : v.provider === 'mithi'
          ? 'Mithi'
          : v.provider === 'macos_say'
            ? 'macOS'
            : v.accent,
  }));

  const handleTtsEngineChange = (nextEngine: KyroSettings['ttsProvider']) => {
    setSettings((prev) => {
      const matching = filteredVoicesForEngine(nextEngine);
      const currentStillValid = matching.some((v) => v.id === prev.selectedVoice);
      const nextVoice =
        nextEngine === 'custom'
          ? prev.selectedVoice
          : currentStillValid || matching.length === 0
            ? prev.selectedVoice
            : matching[0].id;
      const isHindiVoice =
        nextVoice.startsWith('hi-IN') || nextVoice.startsWith('hi_IN') || nextVoice === 'Lekha';
      if (isHindiVoice && !testSpeechText.includes('कायरो')) {
        setTestSpeechText('नमस्ते! मैं कायरो हूँ, आपका पर्सनल एआई असिस्टेंट।');
      } else if (!isHindiVoice && testSpeechText.includes('कायरो')) {
        setTestSpeechText('Hello! Kyro neural voice engine is ready.');
      }
      return { ...prev, ttsProvider: nextEngine, selectedVoice: nextVoice };
    });
  };

  const handleVoiceChange = (nextVoice: string) => {
    const isHindiVoice =
      nextVoice.startsWith('hi-IN') || nextVoice.startsWith('hi_IN') || nextVoice === 'Lekha';
    if (isHindiVoice && !testSpeechText.includes('कायरो')) {
      setTestSpeechText('नमस्ते! मैं कायरो हूँ, आपका पर्सनल एआई असिस्टेंट।');
    } else if (!isHindiVoice && testSpeechText.includes('कायरो')) {
      setTestSpeechText('Hello! Kyro neural voice engine is ready.');
    }
    setSettings((prev) => ({ ...prev, selectedVoice: nextVoice }));
  };

  const ttsEngineBadge =
    settings.ttsProvider === 'edge_tts'
      ? { text: 'Online · 0 MB', cls: 'bg-[#EFF6FF] text-[#2563EB] border-[#DBEAFE]' }
      : settings.ttsProvider === 'piper'
        ? { text: 'Offline · Local', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' }
        : settings.ttsProvider === 'mithi'
          ? { text: 'Offline · 11 Langs', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' }
        : settings.ttsProvider === 'macos_say'
          ? { text: 'Offline · macOS', cls: 'bg-[#FAF6F0] text-[#B45309] border-[#FDE68A]' }
          : settings.ttsProvider === 'custom'
            ? { text: 'Custom API', cls: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]' }
            : { text: 'Smart Auto', cls: 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]' };

  const sttEngineBadge =
    settings.sttProvider === 'tinyasr'
      ? { text: 'Offline · Local', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' }
      : settings.sttProvider === 'custom'
        ? { text: 'Custom API', cls: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]' }
        : settings.sttProvider === 'auto'
          ? { text: 'Smart Auto', cls: 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]' }
          : { text: 'Cloud', cls: 'bg-[#EFF6FF] text-[#2563EB] border-[#DBEAFE]' };

  const languageOptions = [
    { value: 'en-US', label: 'English (US)' },
    { value: 'en-IN', label: 'English (India)' },
    { value: 'hi-IN', label: 'Hindi (India)' },
    { value: 'en-GB', label: 'English (UK)' },
    { value: 'es-ES', label: 'Spanish' },
    { value: 'fr-FR', label: 'French' },
    { value: 'de-DE', label: 'German' },
    { value: 'ja-JP', label: 'Japanese' },
  ];

  const matchedPersonaPreset =
    PERSONA_PRESETS.find((p) => p.prompt === settings.systemPrompt.trim())?.value || 'default';
  const userInitial = settings.userName.trim().charAt(0).toUpperCase() || 'K';

  const activeMeta = ALL_NAV_ITEMS.find((i) => i.id === activePage) || ALL_NAV_ITEMS[0];
  const ActiveIcon = activeMeta.icon;
  const q = navQuery.trim().toLowerCase();
  const filteredGroups = SETTINGS_NAV_GROUPS.map((group) => ({
    ...group,
    items: q
      ? group.items.filter(
          (item) => item.label.toLowerCase().includes(q) || item.keywords.includes(q)
        )
      : group.items,
  })).filter((g) => g.items.length > 0);

  return (
    <div className="flex flex-1 w-full h-full overflow-hidden select-none font-sans relative">
      <input
        ref={importInputRef}
        type="file"
        accept=".json"
        onChange={handleImportConfig}
        className="hidden"
      />

      {/* Non-blocking Toast */}
      {toast && (
        <div
          className={`fixed top-16 right-6 z-50 px-3.5 py-2 rounded-xl text-xs font-semibold shadow-lg border ${
            toast.type === 'err'
              ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
              : 'bg-[#18181B] text-white border-[#27272A] dark:bg-[#ECECEC] dark:text-[#171717] dark:border-[#D4D4D4]'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Scrollable Settings Sidebar */}
      <aside className="w-60 shrink-0 border-r border-[#EBE5DC] bg-[#FAF7F2]/95 flex flex-col h-full overflow-hidden">
        {/* Fixed h-14 header matches right page navbar divider pixel-for-pixel */}
        <div className="h-14 px-3 border-b border-[#EBE5DC] flex items-center shrink-0">
          <Input
            size="sm"
            value={navQuery}
            onChange={(e) => setNavQuery(e.target.value)}
            clearable
            onClear={() => setNavQuery('')}
            icon={<Search className="w-3.5 h-3.5" />}
            placeholder="Search settings..."
          />
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {filteredGroups.map((group) => (
            <div key={group.title} className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActivePage(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer border shadow-none ${
                      isActive
                        ? 'bg-[#FFFFFF] text-[#18181B] border-[#E8E1D6] font-semibold'
                        : 'text-[#52525B] border-transparent hover:bg-[#F0EBE3]/80 hover:border-[#E8E1D6]/70 hover:text-[#18181B] font-medium'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                        isActive ? 'bg-[#FEF3C7] text-[#B45309]' : 'bg-[#EFE9DF]/70 text-[#71717A]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="text-xs truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[#EBE5DC] bg-[#FAF7F2] shrink-0 space-y-2">
          <div className="flex items-center justify-between px-1 text-[10px] font-mono text-[#71717A]">
            <span className="flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isDirty ? 'bg-[#D97706] animate-pulse' : 'bg-[#10B981]'
                }`}
              />
              {isDirty ? 'Unsaved changes' : 'All saved'}
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={handleSave}
            className="w-full"
            icon={<Save className="w-3.5 h-3.5" />}
          >
            Save Changes
          </Button>
        </div>
      </aside>

      {/* Full-Width Scrollable Main Settings Pane */}
      <section className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <header className="h-14 px-6 border-b border-[#EBE5DC] bg-[#FFFFFF]/70 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#FEF3C7]/80 border border-[#FDE68A] text-[#B45309] flex items-center justify-center shrink-0">
              <ActiveIcon className="w-3.5 h-3.5" />
            </span>
            <h1 className="text-sm font-bold text-[#18181B] truncate">{activeMeta.label}</h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant="secondary"
              size="xs"
              title="Export JSON"
              onClick={handleExportConfig}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              Export
            </Button>
            <Button
              variant="secondary"
              size="xs"
              title="Import JSON"
              onClick={() => importInputRef.current?.click()}
              icon={<Upload className="w-3.5 h-3.5" />}
            >
              Import
            </Button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="w-full space-y-4 pb-10">
            {/* Profile & Persona — Single Column */}
            {activePage === 'general' && (
              <div className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#FAF6F0] border border-[#EBE3D7] text-[#B45309] flex items-center justify-center shrink-0">
                        <User className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Profile</span>
                    </div>
                    <div
                      className="w-9 h-9 rounded-full bg-[#18181B] dark:bg-[#2F2F2F] text-[#FEF3C7] dark:text-[#FBBF24] flex items-center justify-center text-xs font-bold shrink-0"
                      title={settings.userName || 'Kyro User'}
                    >
                      {userInitial}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label="Display Name"
                      icon={<User className="w-3.5 h-3.5" />}
                      value={settings.userName}
                      onChange={(e) => setSettings({ ...settings, userName: e.target.value })}
                      placeholder="Your name"
                    />
                    <Dropdown
                      label="Appearance"
                      value={settings.themeMode}
                      onChange={(val) => {
                        const mode = val as ThemeMode;
                        applyTheme(mode);
                        commitSettings({ ...settings, themeMode: mode }, `Theme: ${mode}`);
                      }}
                      options={[
                        { value: 'light', label: 'Light' },
                        { value: 'dark', label: 'Dark' },
                        { value: 'system', label: 'System' },
                      ]}
                    />
                  </div>
                  <div className="pt-3 border-t border-[#F4EFEA] flex items-center justify-between gap-4">
                    <Checkbox
                      checked={settings.notchHudEnabled !== false}
                      onChange={(checked) =>
                        commitSettings(
                          { ...settings, notchHudEnabled: checked },
                          checked ? 'Notch HUD enabled' : 'Notch HUD disabled'
                        )
                      }
                      label="Floating Notch HUD (when app is hidden)"
                      variant="switch"
                    />
                    <span
                      className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                        settings.notchHudEnabled !== false
                          ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                          : 'bg-[#FAF7F2] text-[#71717A] border-[#EAE4DB]'
                      }`}
                    >
                      {settings.notchHudEnabled !== false ? 'Enabled' : 'Off'}
                    </span>
                  </div>
                </div>

                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#DBEAFE] text-[#2563EB] flex items-center justify-center shrink-0">
                        <BotMessageSquare className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">System Persona</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-[10px] font-mono text-[#8E887F]">
                        {settings.systemPrompt.length} chars
                      </span>
                      <div className="w-44">
                        <Dropdown
                          size="sm"
                          value={matchedPersonaPreset}
                          onChange={(val) => {
                            const found = PERSONA_PRESETS.find((p) => p.value === val);
                            if (found) setSettings({ ...settings, systemPrompt: found.prompt });
                          }}
                          options={PERSONA_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                        />
                      </div>
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={settings.systemPrompt}
                    onChange={(e) => setSettings({ ...settings, systemPrompt: e.target.value })}
                    placeholder="Describe how Kyro should behave..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#EAE4DB] text-xs text-[#18181B] leading-relaxed focus:outline-none focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#D97706]/20 resize-y"
                  />
                </div>
              </div>
            )}

            {/* LLM Providers — Clean Monochrome Dropdown & Checklist UI */}
            {activePage === 'models' && (
              <LLMProvidersTab
                activeProvider={settings.activeProvider}
                providers={settings.providers}
                savedProviders={savedProviders}
                ollamaModels={ollamaModels}
                discovery={discovery}
                discovering={discovering}
                connectingProvider={connectingProvider}
                connectErrors={connectErrors}
                testingProvider={testingProvider}
                llmTests={llmTests}
                onDiscover={() => void handleDiscoverEndpoints()}
                onConnectProvider={(key) => void handleConnectProvider(key)}
                onTestProvider={(key) => void handleTestLLM(key)}
                onSetDefaultProvider={(key, label) =>
                  commitSettings({ ...settings, activeProvider: key }, `Default: ${label}`)
                }
                onUpdateProvider={updateProvider}
                onToggleEnabledModel={handleToggleEnabledModel}
                onUseDiscoveredEndpoint={handleUseDiscoveredEndpoint}
                onSaveChanges={handleSaveProviderSettings}
                onRevertProvider={handleRevertProvider}
                onDismissConnectError={handleDismissConnectError}
                onDismissTestResult={handleDismissTestResult}
              />
            )}

            {/* Local Models */}
            {activePage === 'downloads' && (
              <LocalModelsTab
                activeSttPack={settings.activeSttModelPack}
                activeTtsVoice={settings.selectedVoice}
                activeTtsProvider={settings.ttsProvider}
                onSelectSttPack={(packId) =>
                  commitSettings(
                    { ...settings, sttProvider: 'tinyasr', activeSttModelPack: packId },
                    `Active STT: ${packId}`
                  )
                }
                onSelectTtsVoice={(modelRef, engine = 'piper') =>
                  commitSettings(
                    {
                      ...settings,
                      ttsProvider: engine,
                      selectedVoice: engine === 'mithi' ? `${modelRef}:charvi` : modelRef,
                    },
                    `Active TTS: ${modelRef}`
                  )
                }
                onModelsChanged={refreshVoicesAndPacks}
              />
            )}

            {/* Voice & TTS — Single Column Layout */}
            {activePage === 'voice' && (
              <div className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-5">
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#FEF3C7]/80 border border-[#FDE68A] text-[#B45309] flex items-center justify-center shrink-0">
                        <Volume2 className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Synthesis Engine</span>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${ttsEngineBadge.cls}`}
                    >
                      {ttsEngineBadge.text}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                    <Dropdown
                      size="sm"
                      label="TTS Engine"
                      value={settings.ttsProvider}
                      onChange={(val) =>
                        handleTtsEngineChange(val as KyroSettings['ttsProvider'])
                      }
                      options={ttsProviderOptions}
                    />
                    {settings.ttsProvider === 'custom' ? (
                      <Input
                        size="sm"
                        label="Custom Voice ID"
                        value={settings.customTtsVoiceId}
                        onChange={(e) =>
                          setSettings({ ...settings, customTtsVoiceId: e.target.value })
                        }
                        placeholder="alloy / voice_id"
                      />
                    ) : voiceOptions.length > 0 ? (
                      <div className="space-y-1.5">
                        <Dropdown
                          size="sm"
                          label={`Voice (${voiceOptions.length})`}
                          value={settings.selectedVoice}
                          onChange={handleVoiceChange}
                          options={voiceOptions}
                        />
                        <button
                          type="button"
                          onClick={() => setIsVoicePickerOpen(true)}
                          className="text-[11px] font-semibold text-[#D97706] hover:text-[#B45309] cursor-pointer"
                        >
                          Browse voices & preview with avatars →
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-[#3F3F46] block">Voice</label>
                        <button
                          type="button"
                          onClick={() => setActivePage('downloads')}
                          className="w-full py-1.5 px-3 rounded-lg bg-[#FEF3C7]/60 hover:bg-[#FEF3C7] border border-[#FDE68A] text-xs font-semibold text-[#B45309] text-left cursor-pointer transition-colors"
                        >
                          Download Piper voices →
                        </button>
                      </div>
                    )}
                  </div>

                  {settings.ttsProvider === 'piper' && voiceOptions.length === 0 && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#EBE3D7] flex items-center justify-between gap-3 text-xs text-[#52525B]">
                      <span>No offline Piper voices installed yet.</span>
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => setActivePage('downloads')}
                      >
                        Open Local Models
                      </Button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EFE9DF] space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#3F3F46]">
                        <span>Speed</span>
                        <span className="font-mono text-[11px] font-bold text-[#B45309] bg-[#FEF3C7] px-2 py-0.5 rounded-md">
                          {settings.speechSpeed.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.75"
                        max="1.75"
                        step="0.05"
                        value={settings.speechSpeed}
                        onChange={(e) =>
                          setSettings({ ...settings, speechSpeed: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[#D97706] cursor-pointer"
                      />
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EFE9DF] space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-[#3F3F46]">
                        <span>Pitch</span>
                        <span className="font-mono text-[11px] font-bold text-[#B45309] bg-[#FEF3C7] px-2 py-0.5 rounded-md">
                          {settings.speechPitch.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.8"
                        max="1.2"
                        step="0.05"
                        value={settings.speechPitch}
                        onChange={(e) =>
                          setSettings({ ...settings, speechPitch: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[#D97706] cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#F4EFEA]">
                    <Checkbox
                      checked={settings.autoSpeak}
                      onChange={(checked) => setSettings({ ...settings, autoSpeak: checked })}
                      label="Auto-speak replies"
                      variant="switch"
                    />
                  </div>
                </div>

                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-3.5">
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#059669] flex items-center justify-center shrink-0">
                        <Play className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Voice Preview</span>
                    </div>
                    <span className="text-[10px] font-mono text-[#71717A] truncate max-w-[220px]">
                      {settings.ttsProvider === 'custom'
                        ? settings.customTtsVoiceId || 'custom'
                        : settings.selectedVoice}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                    <div className="flex-1">
                      <textarea
                        rows={2}
                        value={testSpeechText}
                        onChange={(e) => setTestSpeechText(e.target.value)}
                        placeholder="Enter sample text to preview..."
                        className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#EAE4DB] text-xs text-[#18181B] focus:outline-none focus:bg-[#FFFFFF] focus:ring-2 focus:ring-[#D97706]/20 resize-none"
                      />
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      className="shrink-0 sm:mb-0.5"
                      loading={isPlayingTestVoice}
                      onClick={handlePlayVoiceTest}
                      icon={<Volume2 className="w-3.5 h-3.5" />}
                    >
                      Play Sample
                    </Button>
                  </div>
                </div>

                <div
                  className={`bg-[#FFFFFF] border rounded-2xl p-6 shadow-card space-y-4 transition-colors ${
                    settings.ttsProvider === 'custom'
                      ? 'border-[#7C3AED]/40 ring-1 ring-[#7C3AED]/10'
                      : 'border-[#EAE4DB]'
                  }`}
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#F5F3FF] border border-[#DDD6FE] text-[#6D28D9] flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Custom TTS Endpoint</span>
                    </div>
                    {settings.ttsProvider === 'custom' ? (
                      <span className="text-[10px] font-bold bg-[#F5F3FF] text-[#6D28D9] border border-[#DDD6FE] px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Check className="w-3 h-3" /> Active
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => handleTtsEngineChange('custom')}
                      >
                        Use Custom
                      </Button>
                    )}
                  </div>
                  <Input
                    size="sm"
                    label="Endpoint URL"
                    value={settings.customTtsUrl}
                    onChange={(e) => setSettings({ ...settings, customTtsUrl: e.target.value })}
                    placeholder="https://.../audio/speech"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      size="sm"
                      label="API Key"
                      isPassword
                      value={settings.customTtsKey}
                      onChange={(e) => setSettings({ ...settings, customTtsKey: e.target.value })}
                    />
                    <Input
                      size="sm"
                      label="Voice ID"
                      value={settings.customTtsVoiceId}
                      onChange={(e) =>
                        setSettings({ ...settings, customTtsVoiceId: e.target.value })
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Speech & STT — Single Column Layout */}
            {activePage === 'stt' && (
              <div className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-5">
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#FEF3C7]/80 border border-[#FDE68A] text-[#B45309] flex items-center justify-center shrink-0">
                        <Mic className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">
                        Recognition & Wake Word
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${sttEngineBadge.cls}`}
                    >
                      {sttEngineBadge.text}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Dropdown
                      size="sm"
                      label="STT Engine"
                      value={settings.sttProvider}
                      onChange={(val) =>
                        setSettings({ ...settings, sttProvider: val as KyroSettings['sttProvider'] })
                      }
                      options={sttProviderOptions}
                    />
                    <Dropdown
                      size="sm"
                      label="Active Local Pack"
                      value={settings.activeSttModelPack}
                      onChange={(val) => setSettings({ ...settings, activeSttModelPack: val })}
                      options={sttPackOptions}
                    />
                    <Dropdown
                      size="sm"
                      label="Language"
                      value={settings.speechLanguage}
                      onChange={(val) => setSettings({ ...settings, speechLanguage: val })}
                      options={languageOptions}
                    />
                    <Input
                      size="sm"
                      label="Wake Word"
                      value={settings.wakeWord}
                      onChange={(e) => setSettings({ ...settings, wakeWord: e.target.value })}
                    />
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#EFE9DF] space-y-2">
                    <div className="flex justify-between text-xs font-semibold text-[#3F3F46]">
                      <span>Silence Timeout</span>
                      <span className="font-mono text-[11px] font-bold text-[#B45309] bg-[#FEF3C7] px-2 py-0.5 rounded-md">
                        {settings.silenceTimeoutMs}ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min="350"
                      max="2000"
                      step="50"
                      value={settings.silenceTimeoutMs}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          silenceTimeoutMs: parseInt(e.target.value, 10),
                        })
                      }
                      className="w-full accent-[#D97706] cursor-pointer"
                    />
                  </div>

                  <div className="pt-3 border-t border-[#F4EFEA] flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-5">
                      <Checkbox
                        checked={settings.autoListen}
                        onChange={(checked) => setSettings({ ...settings, autoListen: checked })}
                        label="Continuous listening"
                        variant="switch"
                      />
                      <Checkbox
                        checked={settings.notchHudEnabled !== false}
                        onChange={(checked) =>
                          commitSettings(
                            { ...settings, notchHudEnabled: checked },
                            checked ? 'Notch HUD enabled' : 'Notch HUD disabled'
                          )
                        }
                        label="Floating Notch HUD"
                        variant="switch"
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => setActivePage('shortcuts')}
                      icon={<Keyboard className="w-3 h-3" />}
                    >
                      Shortcuts
                    </Button>
                  </div>
                </div>

                <div
                  className={`bg-[#FFFFFF] border rounded-2xl p-6 shadow-card space-y-4 transition-colors ${
                    settings.sttProvider === 'custom'
                      ? 'border-[#7C3AED]/40 ring-1 ring-[#7C3AED]/10'
                      : 'border-[#EAE4DB]'
                  }`}
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#F5F3FF] border border-[#DDD6FE] text-[#6D28D9] flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Custom STT Endpoint</span>
                    </div>
                    {settings.sttProvider === 'custom' ? (
                      <span className="text-[10px] font-bold bg-[#F5F3FF] text-[#6D28D9] border border-[#DDD6FE] px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Check className="w-3 h-3" /> Active
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => setSettings({ ...settings, sttProvider: 'custom' })}
                      >
                        Use Custom
                      </Button>
                    )}
                  </div>
                  <Input
                    size="sm"
                    label="Base URL"
                    value={settings.customSttUrl}
                    onChange={(e) => setSettings({ ...settings, customSttUrl: e.target.value })}
                    placeholder="http://localhost:9000/v1"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      size="sm"
                      label="API Key"
                      isPassword
                      value={settings.customSttKey}
                      onChange={(e) => setSettings({ ...settings, customSttKey: e.target.value })}
                    />
                    <Input
                      size="sm"
                      label="Model"
                      value={settings.customSttModel}
                      onChange={(e) => setSettings({ ...settings, customSttModel: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Keyboard & Custom Shortcuts */}
            {activePage === 'shortcuts' && <ShortcutsTab />}

            {/* Activity Logs */}
            {activePage === 'logs' && <ActivityLogsTab />}

            {/* System & Safety */}
            {activePage === 'system' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      label: 'Platform',
                      value: sysInfo?.platform || '—',
                      icon: Monitor,
                      badge: 'bg-[#EFF6FF] text-[#2563EB] border-[#DBEAFE]',
                    },
                    {
                      label: 'Arch',
                      value: sysInfo?.architecture || '—',
                      icon: Cpu,
                      badge: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]',
                    },
                    {
                      label: 'Python',
                      value: sysInfo?.python_version || '—',
                      icon: Terminal,
                      badge: 'bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]',
                    },
                    {
                      label: 'CPU',
                      value: sysInfo ? `${sysInfo.cpu_count} cores` : '—',
                      icon: Gauge,
                      badge: 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]',
                    },
                  ].map((s) => {
                    const StatIcon = s.icon;
                    return (
                      <div
                        key={s.label}
                        className="p-4 rounded-2xl bg-[#FFFFFF] border border-[#EAE4DB] shadow-card flex items-start gap-3"
                      >
                        <span
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${s.badge}`}
                        >
                          <StatIcon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-[#8E887F]">
                            {s.label}
                          </div>
                          <div className="text-sm font-mono font-bold text-[#18181B] mt-0.5 truncate">
                            {s.value}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl shadow-card overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F4EFEA] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#E0F2FE] border border-[#BAE6FD] text-[#0284C7] flex items-center justify-center shrink-0">
                        <MousePointer2 className="w-4 h-4" />
                      </span>
                      <div>
                        <span className="text-xs font-bold text-[#18181B] block">
                          Computer-Control Cursor
                        </span>
                        <span className="text-[11px] text-[#71717A] block">
                          Choose a moving arrow style or upload your own with exact click-tip alignment.
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        void moveComputerCursor(
                          Math.round((window.screen.width || 1440) * 0.55),
                          Math.round((window.screen.height || 900) * 0.45),
                          'Previewing cursor',
                          false
                        );
                        showToast('Previewing cursor overlay', 'ok');
                      }}
                      icon={<Play className="w-3 h-3" />}
                    >
                      Test Cursor
                    </Button>
                  </div>

                  <div className="p-5 space-y-5">
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                      <div className="lg:col-span-2 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {(
                            [
                              { id: 'sky-arrow', label: 'Sky Blue', sub: 'Skydive', swatch: '#0EA5E9' },
                              { id: 'obsidian-amber', label: 'Obsidian', sub: 'Amber rim', swatch: '#18181B', ring: '#F59E0B' },
                              { id: 'classic-light', label: 'Classic', sub: 'Light pointer', swatch: '#FFFFFF', ring: '#18181B' },
                              { id: 'neon-emerald', label: 'Emerald', sub: 'High contrast', swatch: '#10B981' },
                              { id: 'custom', label: 'Custom', sub: 'PNG / SVG', swatch: '#A1A1AA' },
                            ] as Array<{
                              id: CursorPresetId;
                              label: string;
                              sub: string;
                              swatch: string;
                              ring?: string;
                            }>
                          ).map((preset) => {
                            const selected = settings.cursorStyle === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() =>
                                  setSettings((prev) => ({
                                    ...prev,
                                    cursorStyle: preset.id,
                                    ...(preset.id !== 'custom'
                                      ? { cursorHotspotX: 0, cursorHotspotY: 0 }
                                      : {}),
                                  }))
                                }
                                className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-[#0284C7] bg-[#F0F9FF] text-[#0C4A6E]'
                                    : 'border-[#EAE4DB] bg-[#FAF7F2]/60 hover:bg-[#F4EFEA] text-[#18181B]'
                                }`}
                              >
                                <span
                                  className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center border"
                                  style={{
                                    backgroundColor: preset.swatch,
                                    borderColor: preset.ring || 'rgba(0,0,0,0.12)',
                                  }}
                                >
                                  {selected && (
                                    <Check
                                      className="w-3 h-3"
                                      style={{
                                        color:
                                          preset.id === 'classic-light' ? '#18181B' : '#FFFFFF',
                                      }}
                                    />
                                  )}
                                </span>
                                <span className="min-w-0">
                                  <span className="text-xs font-semibold block truncate">
                                    {preset.label}
                                  </span>
                                  <span className="text-[10px] text-[#71717A] block truncate">
                                    {preset.sub}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {settings.cursorStyle === 'custom' && (
                          <div className="space-y-3 p-4 rounded-xl border border-[#EAE4DB] bg-[#FAF7F2]/60">
                            <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                              <div className="flex-1">
                                <Input
                                  size="sm"
                                  label="Custom Cursor Image URL (or upload)"
                                  value={
                                    settings.customCursorUrl.startsWith('data:')
                                      ? ''
                                      : settings.customCursorUrl
                                  }
                                  onChange={(e) =>
                                    setSettings({ ...settings, customCursorUrl: e.target.value })
                                  }
                                  placeholder={
                                    settings.customCursorUrl.startsWith('data:')
                                      ? 'Uploaded image ready — paste URL to replace'
                                      : 'https://example.com/cursor.png'
                                  }
                                />
                              </div>
                              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 h-8 rounded-lg border border-[#EAE4DB] bg-[#FFFFFF] hover:bg-[#F4EFEA] text-xs font-medium text-[#18181B] cursor-pointer shrink-0 transition-colors">
                                <Upload className="w-3.5 h-3.5" />
                                <span>Upload</span>
                                <input
                                  type="file"
                                  accept="image/png,image/svg+xml,image/webp,image/gif"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    if (file.size > 512 * 1024) {
                                      showToast('Cursor image must be under 512 KB', 'err');
                                      return;
                                    }
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result === 'string') {
                                        setSettings((prev) => ({
                                          ...prev,
                                          cursorStyle: 'custom',
                                          customCursorUrl: reader.result as string,
                                        }));
                                        showToast('Custom cursor image loaded', 'ok');
                                      }
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              {settings.customCursorUrl && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setSettings({ ...settings, customCursorUrl: '' })
                                  }
                                  icon={<Trash2 className="w-3.5 h-3.5" />}
                                >
                                  Clear
                                </Button>
                              )}
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <Input
                                size="sm"
                                label="Hotspot X (px)"
                                type="number"
                                min={0}
                                max={48}
                                value={settings.cursorHotspotX}
                                onChange={(e) =>
                                  setSettings({
                                    ...settings,
                                    cursorHotspotX: Math.min(
                                      48,
                                      Math.max(0, parseInt(e.target.value, 10) || 0)
                                    ),
                                  })
                                }
                              />
                              <Input
                                size="sm"
                                label="Hotspot Y (px)"
                                type="number"
                                min={0}
                                max={48}
                                value={settings.cursorHotspotY}
                                onChange={(e) =>
                                  setSettings({
                                    ...settings,
                                    cursorHotspotY: Math.min(
                                      48,
                                      Math.max(0, parseInt(e.target.value, 10) || 0)
                                    ),
                                  })
                                }
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Live Hotspot Alignment Preview */}
                      <div className="rounded-xl border border-[#EAE4DB] bg-[#FAF7F2] p-4 flex flex-col items-center justify-center min-h-[140px] relative overflow-hidden">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[#8E887F] absolute top-2.5 left-3">
                          Hotspot Preview ({settings.cursorStyle === 'custom' ? `${settings.cursorHotspotX}, ${settings.cursorHotspotY}` : '0, 0'})
                        </span>

                        <div className="relative w-16 h-16 flex items-center justify-center mt-2">
                          {/* Exact click target crosshair at preview origin */}
                          <div
                            className="relative"
                            style={{ width: 36, height: 36 }}
                          >
                            {settings.cursorStyle === 'custom' && settings.customCursorUrl ? (
                              <img
                                src={settings.customCursorUrl}
                                alt="Custom cursor preview"
                                className="w-9 h-9 object-contain"
                                style={{
                                  transform: `translate(${-settings.cursorHotspotX}px, ${-settings.cursorHotspotY}px)`,
                                }}
                              />
                            ) : (
                              <svg viewBox="0 0 32 32" className="w-9 h-9 block" fill="none">
                                <defs>
                                  <linearGradient id="prevSkyGrad" x1="1" y1="1" x2="24" y2="26" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#38BDF8" />
                                    <stop offset="100%" stopColor="#0284C7" />
                                  </linearGradient>
                                  <linearGradient id="prevAmberGrad" x1="1" y1="1" x2="24" y2="26" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#27272A" />
                                    <stop offset="100%" stopColor="#09090B" />
                                  </linearGradient>
                                  <linearGradient id="prevEmeraldGrad" x1="1" y1="1" x2="24" y2="26" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#34D399" />
                                    <stop offset="100%" stopColor="#059669" />
                                  </linearGradient>
                                </defs>
                                <path
                                  d="M0.8 0.8L23.5 11.4C24.8 12.0 24.6 13.9 23.2 14.3L14.4 16.5L10.6 24.9C10.0 26.2 8.1 26.0 7.7 24.6L0.8 0.8Z"
                                  fill={
                                    settings.cursorStyle === 'obsidian-amber'
                                      ? 'url(#prevAmberGrad)'
                                      : settings.cursorStyle === 'classic-light'
                                        ? '#FFFFFF'
                                        : settings.cursorStyle === 'neon-emerald'
                                          ? 'url(#prevEmeraldGrad)'
                                          : 'url(#prevSkyGrad)'
                                  }
                                  stroke={
                                    settings.cursorStyle === 'obsidian-amber'
                                      ? '#F59E0B'
                                      : settings.cursorStyle === 'classic-light'
                                        ? '#18181B'
                                        : '#FFFFFF'
                                  }
                                  strokeWidth="2"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            )}
                            {/* Exact click hotspot marker */}
                            <span
                              className="w-2.5 h-2.5 rounded-full bg-[#EF4444] border border-white absolute pointer-events-none"
                              style={{ top: -4, left: -4 }}
                              title="Exact click point"
                            />
                          </div>
                        </div>

                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0F172A] text-[#F8FAFC] text-[10px] font-semibold border border-[#38BDF8]/50 whitespace-nowrap mt-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />
                          <span>Clicking target</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl shadow-card overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F4EFEA] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#059669] flex items-center justify-center shrink-0">
                        <Shield className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">
                        Security & Runtime Status
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 ${
                          healthInfo
                            ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                            : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            healthInfo ? 'bg-[#10B981]' : 'bg-[#EF4444]'
                          }`}
                        />
                        {healthInfo ? `Online · v${healthInfo.version}` : 'Offline'}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        loading={checkingSystem}
                        onClick={refreshSystemDiagnostics}
                        icon={<RefreshCw className="w-3 h-3" />}
                      >
                        Refresh
                      </Button>
                    </div>
                  </div>

                  <div className="divide-y divide-[#F4EFEA] text-xs">
                    {[
                      {
                        label: 'Backend Server',
                        value: healthInfo ? `Uptime ${Math.round(healthInfo.uptime)}s` : 'Unreachable',
                        icon: Server,
                        ok: Boolean(healthInfo),
                      },
                      { label: 'CORS Policy', value: 'Localhost only', icon: Lock, ok: true },
                      { label: 'Log Redaction', value: 'API keys masked', icon: Shield, ok: true },
                      { label: 'IPC Allowlist', value: 'Enabled', icon: Terminal, ok: true },
                      {
                        label: 'Voice Engines',
                        value: voiceStatus
                          ? `${voiceStatus.stt_engine} / ${voiceStatus.tts_engine}`
                          : '—',
                        icon: Volume2,
                        ok: Boolean(voiceStatus),
                      },
                      {
                        label: 'Storage',
                        value: 'Local JSONL + localStorage',
                        icon: Database,
                        ok: true,
                      },
                    ].map((row) => {
                      const RowIcon = row.icon;
                      return (
                        <div key={row.label} className="px-5 py-3.5 flex items-center justify-between gap-4">
                          <div className="flex items-center gap-2.5 text-[#52525B] font-medium">
                            <RowIcon className="w-3.5 h-3.5 text-[#8E887F]" />
                            <span>{row.label}</span>
                          </div>
                          <span
                            className={`text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${
                              row.ok
                                ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                                : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                            }`}
                          >
                            {row.value}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Advanced — Enriched Configurable Settings */}
            {activePage === 'advanced' && (
              <div className="space-y-4">
                {/* Connection & Streaming */}
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-4">
                  <div className="flex items-center gap-2.5 pb-3 border-b border-[#F4EFEA]">
                    <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] border border-[#DBEAFE] text-[#2563EB] flex items-center justify-center shrink-0">
                      <Server className="w-4 h-4" />
                    </span>
                    <span className="text-xs font-bold text-[#18181B]">Connection & Streaming</span>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                    <div className="flex-1">
                      <Input
                        size="sm"
                        label="Backend API URL"
                        value={settings.apiBaseUrl}
                        onChange={(e) => setSettings({ ...settings, apiBaseUrl: e.target.value })}
                        placeholder={DEFAULT_API_BASE_URL}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={pingingApi}
                      onClick={handlePingApi}
                      icon={<Wifi className="w-3.5 h-3.5" />}
                      className="shrink-0"
                    >
                      Ping
                    </Button>
                  </div>

                  {pingResult && (
                    <div
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-mono ${
                        pingResult.ok
                          ? 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
                          : 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
                      }`}
                    >
                      {pingResult.ok ? `✓ ${pingResult.msg}` : `✗ ${pingResult.msg}`}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 items-center">
                    <Input
                      size="sm"
                      label="Request Timeout (sec)"
                      type="number"
                      min={5}
                      max={120}
                      value={settings.requestTimeoutSec}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          requestTimeoutSec: Math.min(120, Math.max(5, parseInt(e.target.value, 10) || 30)),
                        })
                      }
                    />
                    <div className="sm:pt-5">
                      <Checkbox
                        checked={settings.streamResponses}
                        onChange={(checked) => setSettings({ ...settings, streamResponses: checked })}
                        label="Stream AI responses"
                        variant="switch"
                      />
                    </div>
                  </div>
                </div>

                {/* Logs & Diagnostics */}
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-4">
                  <div className="flex items-center gap-2.5 pb-3 border-b border-[#F4EFEA]">
                    <span className="w-8 h-8 rounded-lg bg-[#FEF3C7]/80 border border-[#FDE68A] text-[#B45309] flex items-center justify-center shrink-0">
                      <SlidersHorizontal className="w-4 h-4" />
                    </span>
                    <span className="text-xs font-bold text-[#18181B]">Logs & Diagnostics</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Dropdown
                      size="sm"
                      label="Activity Log Refresh"
                      value={String(settings.logAutoRefreshSec)}
                      onChange={(val) =>
                        setSettings({ ...settings, logAutoRefreshSec: parseInt(val, 10) || 0 })
                      }
                      options={LOG_REFRESH_OPTIONS}
                    />
                    <Dropdown
                      size="sm"
                      label="Max Log Entries"
                      value={String(settings.maxActivityLogs)}
                      onChange={(val) =>
                        setSettings({ ...settings, maxActivityLogs: parseInt(val, 10) || 150 })
                      }
                      options={MAX_LOG_OPTIONS}
                    />
                  </div>

                  <div className="pt-2 border-t border-[#F4EFEA]">
                    <Checkbox
                      checked={settings.verboseLogging}
                      onChange={(checked) => setSettings({ ...settings, verboseLogging: checked })}
                      label="Verbose console diagnostics"
                      variant="switch"
                    />
                  </div>
                </div>

                {/* Custom JSON Headers */}
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-6 shadow-card space-y-3">
                  <div className="flex items-center justify-between pb-2.5 border-b border-[#F4EFEA]">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#F4F4F5] border border-[#E4E4E7] text-[#3F3F46] flex items-center justify-center shrink-0">
                        <Code2 className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-[#18181B]">Custom JSON Headers</span>
                    </div>
                    <Button variant="secondary" size="xs" onClick={formatJson}>
                      Format
                    </Button>
                  </div>
                  {jsonError && (
                    <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#DC2626] font-mono">
                      {jsonError}
                    </div>
                  )}
                  <textarea
                    rows={7}
                    value={settings.customJsonParams}
                    onChange={(e) => {
                      setSettings({ ...settings, customJsonParams: e.target.value });
                      setJsonError(null);
                    }}
                    className="w-full px-4 py-3 rounded-xl bg-[#18181B] border border-[#3F3F46] text-xs font-mono text-[#F4EFEA] focus:outline-none resize-y"
                  />
                </div>

                {/* Data & Reset */}
                <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl shadow-card overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F4EFEA] flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center shrink-0">
                      <Database className="w-4 h-4" />
                    </span>
                    <span className="text-xs font-bold text-[#18181B]">Data & Reset</span>
                  </div>
                  <div className="divide-y divide-[#F4EFEA] text-xs">
                    <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <span className="text-[#52525B] font-medium">Clear activity logs</span>
                      <Button
                        variant="secondary"
                        size="xs"
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        onClick={handleClearLogs}
                      >
                        Clear Logs
                      </Button>
                    </div>
                    <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <span className="text-[#52525B] font-medium">Clear saved chat history</span>
                      <Button
                        variant="secondary"
                        size="xs"
                        icon={<Trash2 className="w-3.5 h-3.5" />}
                        onClick={handleClearChats}
                      >
                        Clear Chats
                      </Button>
                    </div>
                    <div className="px-5 py-3.5 flex items-center justify-between gap-3 bg-[#FEF2F2]/50">
                      <span className="text-[#991B1B] font-semibold">
                        Reset all settings to defaults
                      </span>
                      <Button
                        variant="danger"
                        size="xs"
                        icon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={handleResetDefaults}
                      >
                        Reset
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <VoicePickerModal
        isOpen={isVoicePickerOpen}
        onClose={() => setIsVoicePickerOpen(false)}
        voices={availableVoices}
        selectedVoiceId={settings.selectedVoice}
        selectedEngine={settings.ttsProvider}
        onSelectEngine={(eng) => handleTtsEngineChange(eng)}
        onSelectVoice={(voiceId) => handleVoiceChange(voiceId)}
        onOpenLocalModels={() => {
          setIsVoicePickerOpen(false);
          setActivePage('downloads');
        }}
      />
    </div>
  );
};

export default CustomizeView;
