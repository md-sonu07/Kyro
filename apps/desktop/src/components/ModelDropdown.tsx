import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Check, Mic, Speech, Sparkles, Settings } from 'lucide-react';
import {
  DiscoveredModel,
  getAIProviders,
  getModelPacks,
  getOllamaModels,
  getTTSVoices,
  loadStoredSettings,
  ModelPackInfo,
  openSettingsSection,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
  TTSVoiceInfo,
} from '../services/api';
import { ProviderInfo } from '../types';
import { TTSEngineId, VoicePickerModal } from './VoicePickerModal';

export interface ModelOption {
  id: string;
  name: string;
}

const AVAILABLE_MODELS: ModelOption[] = [
  { id: 'gemini', name: 'Gemini' },
  { id: 'ollama', name: 'Ollama Local' },
  { id: 'openai', name: 'OpenAI' },
  { id: 'claude', name: 'Claude' },
  { id: 'groq', name: 'Groq' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'custom', name: 'Custom API' },
  { id: 'mock', name: 'Kyro Fast' },
];

const STT_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'tinyasr', label: 'TinyASR' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'groq', label: 'Groq' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'custom', label: 'Custom' },
];

const TTS_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'edge_tts', label: 'Edge-TTS' },
  { value: 'piper', label: 'Piper' },
  { value: 'mithi', label: 'Mithi' },
  { value: 'macos_say', label: 'macOS' },
  { value: 'custom', label: 'Custom' },
];

const DEFAULT_TTS_VOICES: TTSVoiceInfo[] = [
  {
    id: 'en-US-JennyNeural',
    name: 'Jenny (EN)',
    gender: 'Female',
    language: 'en-US',
    accent: 'US',
    description: 'Clear conversational voice',
    provider: 'edge_tts',
  },
  {
    id: 'en-US-GuyNeural',
    name: 'Guy (EN)',
    gender: 'Male',
    language: 'en-US',
    accent: 'US',
    description: 'Warm male voice',
    provider: 'edge_tts',
  },
  {
    id: 'hi-IN-MadhurNeural',
    name: 'Madhur (HI)',
    gender: 'Male',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Natural Hindi male voice',
    provider: 'edge_tts',
  },
  {
    id: 'hi-IN-SwaraNeural',
    name: 'Swara (HI)',
    gender: 'Female',
    language: 'hi-IN',
    accent: 'IN',
    description: 'Clear Hindi female voice',
    provider: 'edge_tts',
  },
  {
    id: 'en-US-AvaMultilingualNeural',
    name: 'Ava (HI + EN)',
    gender: 'Female',
    language: 'multilingual',
    accent: 'Multi',
    description: 'Bilingual Hindi/English voice',
    provider: 'edge_tts',
  },
];

function shortVoiceName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || name;
}

function voiceShortMeta(v: TTSVoiceInfo): string {
  if (v.provider === 'piper' || v.provider === 'mithi' || v.provider === 'macos_say') return 'Offline';
  const lang = (v.language || '').toLowerCase();
  if (lang.includes('multi')) return 'HI+EN';
  if (lang.startsWith('hi')) return 'HI';
  return 'EN';
}

interface ModelDropdownProps {
  selectedProvider: string;
  onSelectProvider: (id: string) => void;
  size?: 'sm' | 'md';
  direction?: 'up' | 'down' | 'auto';
  variant?: 'pill' | 'ghost';
}

function sortDiscoveredModels(list: DiscoveredModel[]): DiscoveredModel[] {
  const rank: Record<string, number> = { local: 0, free: 0, paid: 1 };
  return [...list].sort(
    (a, b) => (rank[a.tier] ?? 1) - (rank[b.tier] ?? 1) || a.id.localeCompare(b.id)
  );
}

function shortModelLabel(modelId: string): string {
  const trimmed = modelId.trim();
  const parts = trimmed.split('/');
  return parts[parts.length - 1] || trimmed;
}

export const ModelDropdown: React.FC<ModelDropdownProps> = ({
  selectedProvider,
  onSelectProvider,
  size = 'md',
  direction = 'auto',
  variant = 'pill',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [openSubMenu, setOpenSubMenu] = useState<string | null>(null);
  const [sttProvider, setSttProvider] = useState<string>(
    () => loadStoredSettings()?.sttProvider || 'auto'
  );
  const [activeSttModelPack, setActiveSttModelPack] = useState<string>(
    () => loadStoredSettings()?.activeSttModelPack || 'auto'
  );
  const [ttsProvider, setTtsProvider] = useState<string>(
    () => loadStoredSettings()?.ttsProvider || 'auto'
  );
  const [selectedVoice, setSelectedVoice] = useState<string>(
    () => loadStoredSettings()?.selectedVoice || 'en-US-JennyNeural'
  );
  const [ttsVoices, setTtsVoices] = useState<TTSVoiceInfo[]>(DEFAULT_TTS_VOICES);
  const [installedSttPacks, setInstalledSttPacks] = useState<ModelPackInfo[]>([]);
  const [availableEngines, setAvailableEngines] = useState({
    tinyasr: false,
    piper: false,
    mithi: false,
    ffmpeg: false,
  });
  const [isVoicePickerOpen, setIsVoicePickerOpen] = useState(false);
  const [backendProviders, setBackendProviders] = useState<ProviderInfo[]>([]);
  const [ollamaAvailable, setOllamaAvailable] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaLoading, setOllamaLoading] = useState(false);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const refreshAvailability = useCallback(async () => {
    const storedOllamaUrl = loadStoredSettings()?.providers?.ollama?.baseUrl || undefined;
    setOllamaLoading(true);
    try {
      const [providersRes, ollamaRes, voicesRes, packsRes] = await Promise.allSettled([
        getAIProviders(),
        getOllamaModels(storedOllamaUrl),
        getTTSVoices(),
        getModelPacks(),
      ]);
      if (providersRes.status === 'fulfilled' && Array.isArray(providersRes.value)) {
        setBackendProviders(providersRes.value);
      }
      if (ollamaRes.status === 'fulfilled' && ollamaRes.value) {
        setOllamaAvailable(Boolean(ollamaRes.value.available));
        setOllamaModels(Array.isArray(ollamaRes.value.models) ? ollamaRes.value.models : []);
      }
      if (voicesRes.status === 'fulfilled' && Array.isArray(voicesRes.value) && voicesRes.value.length > 0) {
        setTtsVoices(voicesRes.value);
      }
      if (packsRes.status === 'fulfilled' && packsRes.value) {
        if (Array.isArray(packsRes.value.models)) {
          setInstalledSttPacks(
            packsRes.value.models.filter((m) => m.category === 'stt' && m.installed)
          );
        }
        if (packsRes.value.engines) {
          setAvailableEngines({
            tinyasr: Boolean(packsRes.value.engines.tinyasr),
            piper: Boolean(packsRes.value.engines.piper),
            mithi: Boolean(packsRes.value.engines.mithi),
            ffmpeg: Boolean(packsRes.value.engines.ffmpeg),
          });
        }
      }
    } finally {
      setOllamaLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);

  useEffect(() => {
    if (isOpen) {
      void refreshAvailability();
    }
  }, [isOpen, refreshAvailability]);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      if (s?.sttProvider) setSttProvider(s.sttProvider);
      if (typeof s?.activeSttModelPack === 'string') {
        setActiveSttModelPack(s.activeSttModelPack || 'auto');
      }
      if (s?.ttsProvider) setTtsProvider(s.ttsProvider);
      if (s?.selectedVoice) setSelectedVoice(s.selectedVoice);
      setSettingsVersion((v) => v + 1);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setOpenSubMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const storedSettings = useMemo(() => {
    void settingsVersion;
    return loadStoredSettings() || {};
  }, [settingsVersion]);

  const providerModelsMap = useMemo(() => {
    const out: Record<string, DiscoveredModel[]> = {};
    for (const m of AVAILABLE_MODELS) {
      if (m.id === 'mock') continue;
      const cfg = storedSettings?.providers?.[m.id];
      const fetched: DiscoveredModel[] = Array.isArray(cfg?.fetchedModels) ? cfg.fetchedModels : [];
      const fetchedById = new Map(fetched.map((item) => [item.id, item]));
      const enabledIds: string[] = Array.isArray(cfg?.enabledModels) ? cfg.enabledModels : [];

      if (enabledIds.length > 0) {
        const list: DiscoveredModel[] = enabledIds.map((id) => {
          const found = fetchedById.get(id);
          if (found) return found;
          const isLocal = m.id === 'ollama';
          return {
            id,
            name: id,
            tier: isLocal ? 'local' : id.toLowerCase().includes(':free') ? 'free' : 'paid',
            free: isLocal || id.toLowerCase().includes(':free'),
          };
        });
        out[m.id] = sortDiscoveredModels(list);
      } else if (m.id === 'ollama' && ollamaModels.length > 0) {
        out[m.id] = ollamaModels.map((id) => ({
          id,
          name: id,
          tier: 'local',
          free: true,
        }));
      } else if (fetched.length > 0) {
        out[m.id] = sortDiscoveredModels(fetched).slice(0, 40);
      } else {
        out[m.id] = [];
      }
    }
    return out;
  }, [storedSettings, ollamaModels]);

  const activeModels = useMemo(() => {
    const providerMap = new Map(backendProviders.map((p) => [p.name, p]));

    const usable = AVAILABLE_MODELS.filter((m) => {
      if (m.id === 'mock') return false;
      const bp = providerMap.get(m.id);
      const cfg = storedSettings?.providers?.[m.id];
      const hasEnabled = Array.isArray(cfg?.enabledModels) && cfg.enabledModels.length > 0;
      const hasKey = Boolean(cfg?.apiKey?.trim());
      if (m.id === 'ollama') {
        return ollamaAvailable || Boolean(bp?.available) || ollamaModels.length > 0 || Boolean(cfg?.connected);
      }
      return Boolean(cfg?.connected) || Boolean(bp?.available) || hasKey || (hasEnabled && (hasKey || Boolean(bp?.available)));
    });

    // Include Kyro Fast (mock) only if no real provider is active
    if (usable.length === 0) {
      const mockOption = AVAILABLE_MODELS.find((m) => m.id === 'mock');
      if (mockOption) usable.push(mockOption);
    }

    // Never hide the currently selected provider if it's already active in the UI
    if (!usable.some((m) => m.id === selectedProvider)) {
      const currentOption = AVAILABLE_MODELS.find((m) => m.id === selectedProvider);
      if (currentOption) usable.push(currentOption);
    }

    return usable;
  }, [backendProviders, storedSettings, ollamaAvailable, ollamaModels.length, selectedProvider]);

  const getProviderLabel = (opt: ModelOption) => {
    if (opt.id === 'custom') {
      const customName = storedSettings?.providers?.custom?.name;
      if (typeof customName === 'string' && customName.trim()) return customName.trim();
    }
    return opt.name;
  };

  const currentModel =
    AVAILABLE_MODELS.find((m) => m.id === selectedProvider) ||
    activeModels[0] ||
    AVAILABLE_MODELS[0];
  const currentActiveModelId: string = storedSettings?.providers?.[selectedProvider]?.model || '';
  const triggerLabel =
    selectedProvider !== 'mock' && currentActiveModelId
      ? `${getProviderLabel(currentModel)} · ${shortModelLabel(currentActiveModelId)}`
      : getProviderLabel(currentModel);

  const activeSttOptions = useMemo(() => {
    const providerMap = new Map(backendProviders.map((p) => [p.name, p]));
    const filtered = STT_OPTIONS.filter((opt) => {
      if (opt.value === 'auto') return true;
      if (opt.value === 'tinyasr') {
        return availableEngines.tinyasr || installedSttPacks.length > 0;
      }
      if (opt.value === 'custom') {
        return Boolean(storedSettings?.customSttUrl?.trim());
      }
      const cfg = storedSettings?.providers?.[opt.value];
      const bp = providerMap.get(opt.value);
      return Boolean(cfg?.apiKey?.trim()) || Boolean(bp?.available) || Boolean(cfg?.connected);
    });
    if (!filtered.some((opt) => opt.value === sttProvider)) {
      const current = STT_OPTIONS.find((opt) => opt.value === sttProvider);
      if (current) filtered.push(current);
    }
    return filtered;
  }, [backendProviders, storedSettings, availableEngines.tinyasr, installedSttPacks.length, sttProvider]);

  const activeTtsOptions = useMemo(() => {
    const hasEdge = ttsVoices.some((v) => (v.provider || 'edge_tts') === 'edge_tts');
    const hasPiper = ttsVoices.some((v) => v.provider === 'piper');
    const hasMithi = ttsVoices.some((v) => v.provider === 'mithi');
    const hasMac = ttsVoices.some((v) => v.provider === 'macos_say');
    const filtered = TTS_OPTIONS.filter((opt) => {
      if (opt.value === 'auto') return true;
      if (opt.value === 'edge_tts') return hasEdge;
      if (opt.value === 'piper') return availableEngines.piper && hasPiper;
      if (opt.value === 'mithi') return availableEngines.mithi && hasMithi;
      if (opt.value === 'macos_say') return hasMac;
      if (opt.value === 'custom') return Boolean(storedSettings?.customTtsUrl?.trim());
      return true;
    });
    if (!filtered.some((opt) => opt.value === ttsProvider)) {
      const current = TTS_OPTIONS.find((opt) => opt.value === ttsProvider);
      if (current) filtered.push(current);
    }
    return filtered;
  }, [ttsVoices, availableEngines.piper, availableEngines.mithi, storedSettings, ttsProvider]);

  const currentStt =
    STT_OPTIONS.find((opt) => opt.value === sttProvider) || STT_OPTIONS[0];
  const currentTts =
    TTS_OPTIONS.find((opt) => opt.value === ttsProvider) || TTS_OPTIONS[0];

  const filteredVoices = useMemo(() => {
    if (ttsProvider === 'auto') return ttsVoices;
    if (ttsProvider === 'custom') return [];
    return ttsVoices.filter((v) => (v.provider || 'edge_tts') === ttsProvider);
  }, [ttsVoices, ttsProvider]);

  const activeVoiceObj = useMemo(
    () =>
      filteredVoices.find((v) => v.id === selectedVoice) ||
      ttsVoices.find((v) => v.id === selectedVoice) ||
      null,
    [filteredVoices, ttsVoices, selectedVoice]
  );

  const ttsTriggerLabel =
    ttsProvider === 'custom'
      ? 'Custom'
      : activeVoiceObj
        ? `${currentTts.label} · ${shortVoiceName(activeVoiceObj.name)}`
        : currentTts.label;

  const handleSelectProvider = (providerId: string) => {
    const current = loadStoredSettings() || {};
    saveStoredSettings({
      ...current,
      activeProvider: providerId,
    });
    setSettingsVersion((v) => v + 1);
    onSelectProvider(providerId);
    setOpenSubMenu(null);
    setIsOpen(false);
  };

  const handleSelectProviderModel = (providerId: string, modelId: string) => {
    const current = loadStoredSettings() || {};
    const existingCfg = current.providers?.[providerId] || {
      baseUrl: providerId === 'ollama' ? 'http://localhost:11434' : '',
      apiKey: '',
      temperature: 0.7,
      maxTokens: 4096,
    };
    saveStoredSettings({
      ...current,
      activeProvider: providerId,
      providers: {
        ...(current.providers || {}),
        [providerId]: {
          ...existingCfg,
          model: modelId,
        },
      },
    });
    setSettingsVersion((v) => v + 1);
    onSelectProvider(providerId);
    setOpenSubMenu(null);
    setIsOpen(false);
  };

  const handleSttChange = (next: string) => {
    setSttProvider(next);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, sttProvider: next });
    if (!(installedSttPacks.length > 0 && (next === 'auto' || next === 'tinyasr'))) {
      setOpenSubMenu(null);
    }
  };

  const handleSttPackChange = (packId: string) => {
    setActiveSttModelPack(packId);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, activeSttModelPack: packId });
    setOpenSubMenu(null);
  };

  const handleTtsChange = (next: string) => {
    setTtsProvider(next);
    const current = loadStoredSettings() || {};
    if (next !== 'auto' && next !== 'custom') {
      const matching = ttsVoices.filter((v) => (v.provider || 'edge_tts') === next);
      const stillValid = matching.some((v) => v.id === selectedVoice);
      if (!stillValid && matching.length > 0) {
        const nextVoice = matching[0].id;
        setSelectedVoice(nextVoice);
        saveStoredSettings({ ...current, ttsProvider: next, selectedVoice: nextVoice });
        return;
      }
    }
    saveStoredSettings({ ...current, ttsProvider: next });
  };

  const handleVoiceChange = (voiceId: string) => {
    setSelectedVoice(voiceId);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, selectedVoice: voiceId });
    setOpenSubMenu(null);
    setIsOpen(false);
  };

  const isUp = direction === 'up' || (direction === 'auto' && size === 'md');

  const renderTierBadge = (tier: DiscoveredModel['tier']) => {
    if (tier === 'free') {
      return (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] dark:bg-[#13261F] dark:text-[#34D399] shrink-0">
          Free
        </span>
      );
    }
    if (tier === 'local') {
      return (
        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172554]/70 dark:text-[#93C5FD] shrink-0">
          Local
        </span>
      );
    }
    return (
      <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[#F4F4F5] text-[#71717A] dark:bg-[#2A2A2A] dark:text-[#A1A1AA] shrink-0">
        Paid
      </span>
    );
  };

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen((v) => {
            if (v) setOpenSubMenu(null);
            return !v;
          });
        }}
        className={`flex items-center gap-1.5 transition-colors cursor-pointer select-none ${
          variant === 'ghost'
            ? `rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 ${
                isOpen ? 'bg-[#F4EFEA] text-[#18181B]' : ''
              }`
            : `rounded-full bg-[#FFFFFF] hover:bg-[#FAF7F2] border border-[#EAE4DB] ${
                size === 'sm'
                  ? 'px-3 py-1.5 text-xs font-semibold'
                  : 'px-3.5 py-1.5 text-xs font-semibold'
              } ${isOpen ? 'ring-2 ring-[#D97706]/20 border-[#D97706]' : ''}`
        }`}
      >
        <span
          className={`truncate max-w-[175px] ${
            variant === 'ghost' ? 'font-medium' : 'text-[#18181B] font-semibold'
          }`}
        >
          {triggerLabel}
        </span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-[#18181B]' : ''
          }`}
        />
      </button>

      {/* Clean Single-Line Popover + Side Flyout Submenus (Any Multi-Model Provider / STT / TTS) */}
      {isOpen && (
        <div
          className={`absolute right-0 ${
            isUp ? 'bottom-full mb-2' : 'mt-2'
          } w-64 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-50 p-1.5 font-sans`}
        >
          {/* No overflow-y-auto here so right-full side flyouts are never clipped */}
          <div className="space-y-0.5">
            {activeModels.map((model) => {
              const isSelected = model.id === selectedProvider;
              const subModels = providerModelsMap[model.id] || [];
              const hasSubMenu =
                model.id !== 'mock' && (model.id === 'ollama' || subModels.length > 1);
              const configuredModel = storedSettings?.providers?.[model.id]?.model || '';
              const label = getProviderLabel(model);

              if (hasSubMenu) {
                const subOpen = openSubMenu === model.id;
                return (
                  <div key={model.id} className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenSubMenu((prev) => (prev === model.id ? null : model.id))
                      }
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected || subOpen
                          ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                          : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                      }`}
                    >
                      <span className="truncate shrink-0">{label}</span>
                      <span className="inline-flex items-center gap-1 min-w-0 text-[11px] font-normal text-[#8E887F]">
                        {configuredModel && (
                          <span className="truncate max-w-[92px]">
                            {shortModelLabel(configuredModel)}
                          </span>
                        )}
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      </span>
                    </button>

                    {subOpen && (
                      <div
                        className={`absolute right-full mr-1.5 ${
                          isUp ? 'bottom-0' : 'top-0'
                        } w-64 max-h-72 overflow-y-auto no-scrollbar rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-[60] p-1.5 space-y-0.5`}
                      >
                        {model.id === 'ollama' && ollamaLoading && subModels.length === 0 && (
                          <div className="px-2.5 py-1.5 text-[11px] text-[#8E887F]">
                            Loading models...
                          </div>
                        )}
                        {subModels.length === 0 && !(model.id === 'ollama' && ollamaLoading) && (
                          <button
                            type="button"
                            onClick={() => handleSelectProvider(model.id)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] text-[#8E887F] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                          >
                            No models found — use default
                          </button>
                        )}
                        {subModels.map((sm) => {
                          const active =
                            selectedProvider === model.id && configuredModel === sm.id;
                          return (
                            <button
                              key={sm.id}
                              type="button"
                              onClick={() => handleSelectProviderModel(model.id, sm.id)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                                  : sm.free
                                    ? 'bg-[#ECFDF5]/45 dark:bg-[#13261F]/35 text-[#18181B] dark:text-[#ECECEC] hover:bg-[#ECFDF5]/80 dark:hover:bg-[#13261F]/65'
                                    : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                              }`}
                            >
                              <span className="truncate flex-1 min-w-0" title={sm.id}>
                                {shortModelLabel(sm.id)}
                              </span>
                              <span className="inline-flex items-center gap-1 shrink-0">
                                {renderTierBadge(sm.tier)}
                                {active && (
                                  <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => handleSelectProvider(model.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                      : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0 ml-2" />}
                </button>
              );
            })}
          </div>

          <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] space-y-0.5">
            {/* Custom STT Submenu Trigger + Separate Side Flyout Popup */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenSubMenu((prev) => (prev === 'stt' ? null : 'stt'))}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] rounded-lg transition-colors cursor-pointer ${
                  openSubMenu === 'stt'
                    ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC]'
                    : 'hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-[#8E887F] font-medium shrink-0">
                  <Mic className="w-3.5 h-3.5 shrink-0" />
                  <span>STT</span>
                </span>
                <span className="inline-flex items-center gap-1 min-w-0 font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span className="truncate max-w-[120px]">{currentStt.label}</span>
                  <ChevronRight className="w-3 h-3 text-[#8E887F] shrink-0" />
                </span>
              </button>
              {openSubMenu === 'stt' && (
                <div
                  className={`absolute right-full mr-1.5 ${
                    isUp ? 'bottom-0' : 'top-0'
                  } w-52 max-h-72 overflow-y-auto no-scrollbar rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-[60] p-1.5 space-y-0.5`}
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
                    STT Engine
                  </div>
                  {activeSttOptions.map((opt) => {
                    const active = opt.value === sttProvider;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleSttChange(opt.value)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                            : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                      </button>
                    );
                  })}

                  {installedSttPacks.length > 0 &&
                    (sttProvider === 'auto' || sttProvider === 'tinyasr') && (
                      <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] space-y-0.5">
                        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
                          Local Pack
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSttPackChange('auto')}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            activeSttModelPack === 'auto'
                              ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                              : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                          }`}
                        >
                          <span className="truncate">Auto (Language match)</span>
                          {activeSttModelPack === 'auto' && (
                            <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                          )}
                        </button>
                        {installedSttPacks.map((pack) => {
                          const active = activeSttModelPack === pack.id;
                          return (
                            <button
                              key={pack.id}
                              type="button"
                              onClick={() => handleSttPackChange(pack.id)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                                  : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                              }`}
                            >
                              <span className="truncate">{pack.name}</span>
                              {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                  <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A]">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenSubMenu(null);
                        setIsOpen(false);
                        openSettingsSection('stt');
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                      <span className="truncate">STT Settings...</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Custom TTS Submenu Trigger + Separate Side Flyout Popup */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenSubMenu((prev) => (prev === 'tts' ? null : 'tts'))}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] rounded-lg transition-colors cursor-pointer ${
                  openSubMenu === 'tts'
                    ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC]'
                    : 'hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-[#8E887F] font-medium shrink-0">
                  <Speech className="w-3.5 h-3.5 shrink-0" />
                  <span>TTS</span>
                </span>
                <span className="inline-flex items-center gap-1 min-w-0 font-medium text-[#18181B] dark:text-[#ECECEC]">
                  <span className="truncate max-w-[120px]">{ttsTriggerLabel}</span>
                  <ChevronRight className="w-3 h-3 text-[#8E887F] shrink-0" />
                </span>
              </button>
              {openSubMenu === 'tts' && (
                <div
                  className={`absolute right-full mr-1.5 ${
                    isUp ? 'bottom-0' : 'top-0'
                  } w-60 max-h-80 overflow-y-auto no-scrollbar rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-[60] p-1.5 space-y-0.5`}
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
                    TTS Engine
                  </div>
                  {activeTtsOptions.map((opt) => {
                    const active = opt.value === ttsProvider;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleTtsChange(opt.value)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                            : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                      </button>
                    );
                  })}

                  <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] space-y-0.5">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
                      Voice
                    </div>
                    {ttsProvider === 'custom' ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[#8E887F]">
                        Uses Custom TTS voice in Settings
                      </div>
                    ) : filteredVoices.length === 0 ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[#8E887F]">
                        No voices installed for this engine
                      </div>
                    ) : (
                      filteredVoices.map((v) => {
                        const active = v.id === selectedVoice;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => handleVoiceChange(v.id)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                                : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                            }`}
                          >
                            <span className="truncate flex-1 min-w-0">
                              {shortVoiceName(v.name)}
                            </span>
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <span className="text-[10px] font-normal text-[#8E887F]">
                                {voiceShortMeta(v)}
                              </span>
                              {active && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        setOpenSubMenu(null);
                        setIsVoicePickerOpen(true);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                      <span className="truncate">Browse & preview voices...</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenSubMenu(null);
                        setIsOpen(false);
                        openSettingsSection('voice');
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                      <span className="truncate">TTS Settings...</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {isVoicePickerOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <VoicePickerModal
            isOpen={isVoicePickerOpen}
            onClose={() => setIsVoicePickerOpen(false)}
            voices={ttsVoices}
            selectedVoiceId={selectedVoice}
            selectedEngine={ttsProvider as TTSEngineId}
            onSelectEngine={(nextEngine) => {
              setTtsProvider(nextEngine);
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, ttsProvider: nextEngine });
            }}
            onSelectVoice={(nextVoice) => {
              setSelectedVoice(nextVoice);
              const current = loadStoredSettings() || {};
              saveStoredSettings({ ...current, selectedVoice: nextVoice });
            }}
            onOpenLocalModels={() => {
              setIsVoicePickerOpen(false);
              openSettingsSection('downloads');
            }}
            onOpenSettings={() => {
              setIsVoicePickerOpen(false);
              openSettingsSection('voice');
            }}
          />,
          document.body
        )}
    </div>
  );
};
