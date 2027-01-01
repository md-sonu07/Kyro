import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  FlaskConical,
  Loader2,
  Plug,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { Button, Dropdown, DropdownOption, Input } from './ui';
import {
  DiscoveredEndpoint,
  DiscoveredModel,
  DiscoveryResponse,
  LLMTestResult,
} from '../services/api';

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  customHeaders?: string;
  enabledModels?: string[];
  fetchedModels?: DiscoveredModel[];
  connected?: boolean;
}

export interface ProvidersMap {
  ollama: ProviderConfig;
  openai: ProviderConfig;
  claude: ProviderConfig;
  gemini: ProviderConfig;
  groq: ProviderConfig;
  deepseek: ProviderConfig;
  custom: ProviderConfig & { name: string };
}

export type ProviderKey = keyof ProvidersMap;

interface ProviderMetaItem {
  key: ProviderKey;
  label: string;
  hasApiKey: boolean;
  defaultUrlHint?: string;
}

const PROVIDER_META: ProviderMetaItem[] = [
  { key: 'gemini', label: 'Google Gemini', hasApiKey: true },
  {
    key: 'ollama',
    label: 'Ollama',
    hasApiKey: false,
    defaultUrlHint: 'http://localhost:11434',
  },
  {
    key: 'openai',
    label: 'OpenAI',
    hasApiKey: true,
    defaultUrlHint: 'https://api.openai.com/v1',
  },
  { key: 'claude', label: 'Anthropic Claude', hasApiKey: true },
  { key: 'groq', label: 'Groq Cloud', hasApiKey: true },
  { key: 'deepseek', label: 'DeepSeek', hasApiKey: true },
  {
    key: 'custom',
    label: 'Custom Endpoint',
    hasApiKey: true,
    defaultUrlHint: 'https://openrouter.ai/api/v1',
  },
];

const VALID_PROVIDER_KEYS = new Set<string>(PROVIDER_META.map((m) => m.key));

function isProviderKey(value: string): value is ProviderKey {
  return VALID_PROVIDER_KEYS.has(value);
}

function formatContextLength(n?: number): string | null {
  if (!n || !Number.isFinite(n) || n <= 0) return null;
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1000) {
    return `${Math.round(n / 1000)}k`;
  }
  return String(n);
}

function normalizeProviderSnapshot(
  key: ProviderKey,
  cfg: ProviderConfig & { name?: string }
): string {
  const enabled = Array.isArray(cfg.enabledModels)
    ? Array.from(new Set(cfg.enabledModels)).sort()
    : [];
  return JSON.stringify({
    name: key === 'custom' ? (cfg.name || '').trim() : undefined,
    baseUrl: (cfg.baseUrl || '').trim(),
    apiKey: cfg.apiKey || '',
    model: (cfg.model || '').trim(),
    temperature: Number(cfg.temperature) || 0,
    maxTokens: Number(cfg.maxTokens) || 0,
    enabledModels: enabled,
  });
}

export interface LLMProvidersTabProps {
  activeProvider: string;
  providers: ProvidersMap;
  savedProviders: ProvidersMap;
  ollamaModels: string[];
  discovery: DiscoveryResponse | null;
  discovering: boolean;
  connectingProvider: string | null;
  connectErrors: Record<string, string>;
  testingProvider: string | null;
  llmTests: Record<string, LLMTestResult>;
  onDiscover: () => void;
  onConnectProvider: (key: ProviderKey) => void;
  onTestProvider: (key: ProviderKey) => void;
  onSetDefaultProvider: (key: ProviderKey, label: string) => void;
  onUpdateProvider: (key: ProviderKey, patch: Partial<ProviderConfig & { name?: string }>) => void;
  onToggleEnabledModel: (key: ProviderKey, modelId: string) => void;
  onUseDiscoveredEndpoint: (ep: DiscoveredEndpoint) => ProviderKey;
  onSaveChanges: (providerLabel: string) => void;
  onRevertProvider: (key: ProviderKey) => void;
  onDismissConnectError: (key: ProviderKey) => void;
  onDismissTestResult: (key: ProviderKey) => void;
}

export const LLMProvidersTab: React.FC<LLMProvidersTabProps> = ({
  activeProvider,
  providers,
  savedProviders,
  ollamaModels,
  discovery,
  discovering,
  connectingProvider,
  connectErrors,
  testingProvider,
  llmTests,
  onDiscover,
  onConnectProvider,
  onTestProvider,
  onSetDefaultProvider,
  onUpdateProvider,
  onToggleEnabledModel,
  onUseDiscoveredEndpoint,
  onSaveChanges,
  onRevertProvider,
  onDismissConnectError,
  onDismissTestResult,
}) => {
  const [selectedKey, setSelectedKey] = useState<ProviderKey>(() =>
    isProviderKey(activeProvider) ? activeProvider : 'gemini'
  );
  const [paramsOpen, setParamsOpen] = useState(false);
  const [modelQueryByProvider, setModelQueryByProvider] = useState<Record<string, string>>({});
  const [modelFilterByProvider, setModelFilterByProvider] = useState<
    Record<string, 'all' | 'free' | 'paid' | 'selected'>
  >({});
  const [justSaved, setJustSaved] = useState(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const getDisplayLabel = (key: ProviderKey): string => {
    if (key === 'custom') {
      const customName = providers.custom.name?.trim();
      if (customName) return customName;
    }
    return PROVIDER_META.find((m) => m.key === key)?.label || key;
  };

  const dirtyMap = useMemo(() => {
    const map: Record<ProviderKey, boolean> = {
      gemini: false,
      ollama: false,
      openai: false,
      claude: false,
      groq: false,
      deepseek: false,
      custom: false,
    };
    for (const meta of PROVIDER_META) {
      map[meta.key] =
        normalizeProviderSnapshot(meta.key, providers[meta.key]) !==
        normalizeProviderSnapshot(meta.key, savedProviders[meta.key]);
    }
    return map;
  }, [providers, savedProviders]);

  const hasUnsavedChanges = dirtyMap[selectedKey];

  useEffect(() => {
    if (hasUnsavedChanges) {
      setJustSaved(false);
    }
  }, [hasUnsavedChanges]);

  useEffect(() => {
    setJustSaved(false);
  }, [selectedKey]);

  const selectedMeta = PROVIDER_META.find((m) => m.key === selectedKey) || PROVIDER_META[0];
  const cfg = providers[selectedKey];
  const displayLabel = getDisplayLabel(selectedKey);
  const isDefault = activeProvider === selectedKey;
  const envReady = Boolean(discovery?.env_configured?.[selectedKey]);
  const connectErr = connectErrors[selectedKey];
  const testRes = llmTests[selectedKey];
  const isConnecting = connectingProvider === selectedKey;
  const isTesting = testingProvider === selectedKey;

  const fetched = Array.isArray(cfg.fetchedModels) ? cfg.fetchedModels : [];
  const enabled = Array.isArray(cfg.enabledModels) ? cfg.enabledModels : [];
  const enabledSet = useMemo(() => new Set(enabled), [enabled]);

  const freeCount = useMemo(() => fetched.filter((m) => m.free).length, [fetched]);
  const paidCount = fetched.length - freeCount;

  const query = (modelQueryByProvider[selectedKey] || '').trim().toLowerCase();
  const modelFilter = modelFilterByProvider[selectedKey] || 'all';

  const filteredModels = useMemo(() => {
    return fetched.filter((m) => {
      if (modelFilter === 'free' && !m.free) return false;
      if (modelFilter === 'paid' && m.free) return false;
      if (modelFilter === 'selected' && !enabledSet.has(m.id)) return false;
      if (!query) return true;
      return m.id.toLowerCase().includes(query) || m.name.toLowerCase().includes(query);
    });
  }, [fetched, modelFilter, enabledSet, query]);

  const freeModels = useMemo(() => filteredModels.filter((m) => m.free), [filteredModels]);
  const paidModels = useMemo(() => filteredModels.filter((m) => !m.free), [filteredModels]);

  const providerDropdownOptions: DropdownOption[] = useMemo(
    () =>
      PROVIDER_META.map((meta) => {
        const pCfg = providers[meta.key];
        const count = Array.isArray(pCfg.enabledModels) ? pCfg.enabledModels.length : 0;
        const rowEnvReady = Boolean(discovery?.env_configured?.[meta.key]);
        let badge: string | undefined;
        if (dirtyMap[meta.key]) {
          badge = 'Unsaved';
        } else if (activeProvider === meta.key) {
          badge = 'Default';
        } else if (pCfg.connected) {
          badge = count > 0 ? `Connected · ${count}` : 'Connected';
        } else if (rowEnvReady) {
          badge = '.env';
        } else if (meta.key === 'ollama') {
          badge = 'Local';
        }
        return {
          value: meta.key,
          label: getDisplayLabel(meta.key),
          badge,
        };
      }),
    [providers, discovery, dirtyMap, activeProvider]
  );

  const presetDropdownOptions: DropdownOption[] = useMemo(() => {
    const options: DropdownOption[] = [];
    for (const svc of discovery?.local_services || []) {
      if (!svc.available) continue;
      options.push({
        value: `local:${svc.id}`,
        label: svc.name,
        badge: `Local · ${svc.models.length}`,
        description: svc.base_url,
      });
    }
    for (const [pid, ready] of Object.entries(discovery?.env_configured || {})) {
      if (!ready || !isProviderKey(pid)) continue;
      options.push({
        value: `env:${pid}`,
        label: getDisplayLabel(pid),
        badge: '.env Ready',
        description: 'Key found in backend .env',
      });
    }
    for (const ep of discovery?.suggestions || []) {
      options.push({
        value: `suggest:${ep.id}`,
        label: ep.name,
        badge: ep.free_tier ? 'Free Tier' : 'Cloud',
        description: ep.note,
      });
    }
    return options;
  }, [discovery, providers]);

  const handlePresetSelect = (val: string) => {
    if (val.startsWith('local:')) {
      const id = val.slice('local:'.length);
      const svc = discovery?.local_services.find((s) => s.id === id);
      if (svc) {
        const target = onUseDiscoveredEndpoint(svc);
        setSelectedKey(target);
      }
      return;
    }
    if (val.startsWith('env:')) {
      const pk = val.slice('env:'.length);
      if (isProviderKey(pk)) {
        setSelectedKey(pk);
        onConnectProvider(pk);
      }
      return;
    }
    if (val.startsWith('suggest:')) {
      const id = val.slice('suggest:'.length);
      const ep = discovery?.suggestions.find((s) => s.id === id);
      if (ep) {
        const target = onUseDiscoveredEndpoint(ep);
        setSelectedKey(target);
      }
    }
  };

  const defaultModelOptions: DropdownOption[] = useMemo(() => {
    const fetchedById = new Map(fetched.map((m) => [m.id, m]));
    if (enabled.length > 0) {
      const ids = Array.from(new Set(cfg.model ? [cfg.model, ...enabled] : enabled));
      return ids.map((id) => {
        const meta = fetchedById.get(id);
        return {
          value: id,
          label: id,
          badge: meta ? (meta.tier === 'local' ? 'Local' : meta.tier === 'free' ? 'Free' : 'Paid') : undefined,
        };
      });
    }
    if (fetched.length > 0) {
      return fetched.slice(0, 60).map((m) => ({
        value: m.id,
        label: m.id,
        badge: m.tier === 'local' ? 'Local' : m.tier === 'free' ? 'Free' : 'Paid',
      }));
    }
    if (selectedKey === 'ollama' && ollamaModels.length > 0) {
      return ollamaModels.map((id) => ({ value: id, label: id, badge: 'Local' }));
    }
    return [];
  }, [enabled, fetched, cfg.model, selectedKey, ollamaModels]);

  const filterDropdownOptions: DropdownOption[] = useMemo(() => {
    const opts: DropdownOption[] = [{ value: 'all', label: `All models (${fetched.length})` }];
    if (freeCount > 0) opts.push({ value: 'free', label: `Free & Local (${freeCount})` });
    if (paidCount > 0) opts.push({ value: 'paid', label: `Paid (${paidCount})` });
    opts.push({ value: 'selected', label: `Selected only (${enabled.length})` });
    return opts;
  }, [fetched.length, freeCount, paidCount, enabled.length]);

  const handleSave = () => {
    onSaveChanges(displayLabel);
    setJustSaved(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setJustSaved(false), 3500);
  };

  const handleSelectFreeModels = () => {
    const freeIds = fetched.filter((m) => m.free).map((m) => m.id);
    if (freeIds.length === 0) return;
    onUpdateProvider(selectedKey, {
      enabledModels: freeIds,
      model: freeIds.includes(cfg.model) ? cfg.model : freeIds[0],
    });
  };

  const statusText = cfg.connected
    ? `${displayLabel} · Connected (${enabled.length} model${enabled.length === 1 ? '' : 's'})`
    : envReady
      ? `${displayLabel} · .env key detected`
      : `${displayLabel} · Not connected`;

  const renderModelRow = (m: DiscoveredModel) => {
    const isChecked = enabledSet.has(m.id);
    const isModelDefault = cfg.model === m.id;
    const ctxLabel = formatContextLength(m.context_length);
    const tierLabel = m.tier === 'local' ? 'Local' : m.tier === 'free' ? 'Free' : 'Paid';

    return (
      <div
        key={m.id}
        className={`px-5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
          isChecked
            ? 'bg-[#FAF7F2]/90 dark:bg-[#262626]/80 hover:bg-[#F4EFEA] dark:hover:bg-[#2A2A2A]'
            : 'bg-[#FFFFFF] dark:bg-[#212121] hover:bg-[#FAF7F2] dark:hover:bg-[#262626]'
        }`}
      >
        <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isChecked}
            onChange={() => onToggleEnabledModel(selectedKey, m.id)}
            className="sr-only peer"
          />
          <span
            aria-hidden="true"
            className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#18181B]/25 dark:peer-focus-visible:ring-[#ECECEC]/30 ${
              isChecked
                ? 'bg-[#18181B] border-[#18181B] text-white dark:bg-[#ECECEC] dark:border-[#ECECEC] dark:text-[#171717]'
                : 'bg-transparent border-[#D4CEC3] dark:border-[#4A4A4A]'
            }`}
          >
            {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
          </span>
          <span
            className={`truncate font-mono text-xs text-[#18181B] dark:text-[#ECECEC] ${
              isChecked ? 'font-semibold' : 'font-normal'
            }`}
            title={m.id}
          >
            {m.id}
          </span>
        </label>

        <div className="flex items-center gap-2 shrink-0">
          {ctxLabel && (
            <span className="text-[10.5px] font-mono text-[#8E887F] dark:text-[#6E6E6E]">
              {ctxLabel}
            </span>
          )}
          {m.free ? (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F4EFEA] text-[#18181B] border border-[#E0D9CE] dark:bg-[#2A2A2A] dark:text-[#ECECEC] dark:border-[#3A3A3A]">
              {tierLabel}
            </span>
          ) : (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded text-[#8E887F] dark:text-[#737373]">
              {tierLabel}
            </span>
          )}
          {isChecked &&
            (isModelDefault ? (
              <span className="bg-[#18181B] text-white dark:bg-[#ECECEC] dark:text-[#171717] text-[10px] font-semibold px-2 py-0.5 rounded-md">
                Default
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onUpdateProvider(selectedKey, { model: m.id })}
                className="text-[10.5px] font-medium text-[#71717A] hover:text-[#18181B] dark:text-[#8A8A8A] dark:hover:text-[#ECECEC] px-1.5 py-0.5 rounded hover:bg-[#EFE9DF] dark:hover:bg-[#333333] transition-colors cursor-pointer"
              >
                Make default
              </button>
            ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Card 1: Provider & Connection */}
      <div className="bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl shadow-card">
        {/* Top Selector Bar */}
        <div className="px-5 py-4 border-b border-[#F4EFEA] dark:border-[#262626]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
            <Dropdown
              size="sm"
              label="Provider"
              value={selectedKey}
              onChange={(val) => {
                if (isProviderKey(val)) setSelectedKey(val);
              }}
              options={providerDropdownOptions}
            />

            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <Dropdown
                  size="sm"
                  label="Quick Connect Preset"
                  value=""
                  onChange={handlePresetSelect}
                  options={presetDropdownOptions}
                  placeholder={
                    discovering
                      ? 'Scanning local & free presets...'
                      : 'Load local server or free-tier preset...'
                  }
                  disabled={presetDropdownOptions.length === 0}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={discovering}
                onClick={onDiscover}
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                title="Scan local servers and .env keys"
                className="shrink-0 h-[34px]"
              >
                Scan
              </Button>
            </div>
          </div>
        </div>

        {/* Status & Actions Row */}
        <div className="px-5 py-3 border-b border-[#F4EFEA] dark:border-[#262626] flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F2]/50 dark:bg-[#1A1A1A]/50">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                cfg.connected ? 'bg-[#10B981]' : 'bg-[#A1A1AA] dark:bg-[#52525B]'
              }`}
            />
            <span className="text-xs font-medium text-[#18181B] dark:text-[#ECECEC] truncate">
              {statusText}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isDefault ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#F4EFEA] dark:bg-[#2A2A2A] text-[#18181B] dark:text-[#ECECEC] border border-[#E0D9CE] dark:border-[#3A3A3A]">
                <Check className="w-3 h-3" />
                Default Provider
              </span>
            ) : (
              <Button
                variant="outline"
                size="xs"
                onClick={() => onSetDefaultProvider(selectedKey, displayLabel)}
              >
                Set as Default
              </Button>
            )}

            <Button
              variant="secondary"
              size="xs"
              loading={isTesting}
              onClick={() => onTestProvider(selectedKey)}
              icon={<FlaskConical className="w-3 h-3" />}
            >
              Test
            </Button>

            <Button
              variant="primary"
              size="xs"
              loading={isConnecting}
              onClick={() => onConnectProvider(selectedKey)}
              icon={
                cfg.connected ? (
                  <RefreshCw className="w-3 h-3" />
                ) : (
                  <Plug className="w-3 h-3" />
                )
              }
            >
              {cfg.connected ? 'Refresh Models' : 'Connect'}
            </Button>
          </div>
        </div>

        {/* Configuration Inputs */}
        <div className="px-5 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {selectedKey === 'custom' && (
              <>
                <Input
                  size="sm"
                  label="Endpoint Name"
                  value={providers.custom.name}
                  onChange={(e) => onUpdateProvider('custom', { name: e.target.value })}
                  placeholder="OpenRouter / LM Studio"
                />
                <Input
                  size="sm"
                  label="Base URL"
                  value={cfg.baseUrl}
                  onChange={(e) => onUpdateProvider('custom', { baseUrl: e.target.value })}
                  placeholder={selectedMeta.defaultUrlHint || 'https://openrouter.ai/api/v1'}
                />
                <Input
                  size="sm"
                  label="API Key"
                  isPassword
                  value={cfg.apiKey}
                  onChange={(e) => onUpdateProvider('custom', { apiKey: e.target.value })}
                  placeholder="Optional for local servers"
                />
              </>
            )}

            {selectedKey === 'ollama' && (
              <Input
                size="sm"
                label="Base URL"
                value={cfg.baseUrl}
                onChange={(e) => onUpdateProvider('ollama', { baseUrl: e.target.value })}
                placeholder={selectedMeta.defaultUrlHint || 'http://localhost:11434'}
              />
            )}

            {selectedKey !== 'custom' && selectedKey !== 'ollama' && (
              <Input
                size="sm"
                label="API Key"
                isPassword
                value={cfg.apiKey}
                onChange={(e) => onUpdateProvider(selectedKey, { apiKey: e.target.value })}
                placeholder={
                  envReady
                    ? 'Using backend .env key (optional override)'
                    : 'Paste API key to connect & fetch models'
                }
                helperText={envReady ? 'Key detected in backend .env' : undefined}
              />
            )}

            {defaultModelOptions.length > 0 ? (
              <Dropdown
                size="sm"
                label="Default Model"
                value={cfg.model}
                onChange={(val) => onUpdateProvider(selectedKey, { model: val })}
                options={defaultModelOptions}
              />
            ) : (
              <Input
                size="sm"
                label="Default Model"
                value={cfg.model}
                onChange={(e) => onUpdateProvider(selectedKey, { model: e.target.value })}
                placeholder={selectedKey === 'ollama' ? 'qwen3:8b' : 'model-id'}
              />
            )}

            {selectedKey === 'openai' && (
              <div className="sm:col-span-2">
                <Input
                  size="sm"
                  label="Base URL"
                  value={cfg.baseUrl}
                  onChange={(e) => onUpdateProvider('openai', { baseUrl: e.target.value })}
                  placeholder={selectedMeta.defaultUrlHint || 'https://api.openai.com/v1'}
                />
              </div>
            )}
          </div>

          {/* Collapsible Generation Parameters */}
          <div className="pt-3 border-t border-[#F4EFEA] dark:border-[#262626]">
            <button
              type="button"
              onClick={() => setParamsOpen((v) => !v)}
              aria-expanded={paramsOpen}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] dark:text-[#8A8A8A] dark:hover:text-[#ECECEC] transition-colors cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  paramsOpen ? 'rotate-180' : ''
                }`}
              />
              <span>
                Parameters · Temp {cfg.temperature} · {cfg.maxTokens} tokens
              </span>
            </button>

            {paramsOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
                <Input
                  size="sm"
                  label="Temperature"
                  type="number"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={cfg.temperature}
                  helperText="0 = deterministic, 1 = creative"
                  onChange={(e) =>
                    onUpdateProvider(selectedKey, {
                      temperature: parseFloat(e.target.value) || 0,
                    })
                  }
                />
                <Input
                  size="sm"
                  label="Max Tokens"
                  type="number"
                  min={64}
                  max={32768}
                  step={128}
                  value={cfg.maxTokens}
                  helperText="Max response length"
                  onChange={(e) =>
                    onUpdateProvider(selectedKey, {
                      maxTokens: parseInt(e.target.value, 10) || 1024,
                    })
                  }
                />
              </div>
            )}
          </div>

          {/* Minimal Inline Feedback Banners */}
          {isDefault &&
            selectedMeta.hasApiKey &&
            selectedKey !== 'custom' &&
            !cfg.apiKey.trim() &&
            !cfg.connected &&
            !envReady && (
              <div className="px-3.5 py-2 rounded-xl text-[11px] bg-[#FAF7F2] dark:bg-[#1A1A1A] text-[#52525B] dark:text-[#A3A3A3] border border-[#EAE4DB] dark:border-[#2E2E2E]">
                No API key set for the active default provider. Add one above or configure it in backend .env.
              </div>
            )}

          {connectErr && (
            <div className="px-3.5 py-2 rounded-xl text-[11px] font-mono text-[#DC2626] dark:text-[#F87171] border border-[#EAE4DB] dark:border-[#3A3A3A] bg-[#FAF7F2] dark:bg-[#1A1A1A] flex items-center justify-between gap-2">
              <span className="min-w-0 break-all">✗ {connectErr}</span>
              <button
                type="button"
                onClick={() => onDismissConnectError(selectedKey)}
                className="p-0.5 rounded text-[#71717A] hover:text-[#18181B] dark:text-[#8A8A8A] dark:hover:text-[#ECECEC] cursor-pointer shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {testRes && (
            <div
              className={`px-3.5 py-2 rounded-xl text-[11px] font-mono border border-[#EAE4DB] dark:border-[#2E2E2E] bg-[#FAF7F2] dark:bg-[#1A1A1A] flex items-center justify-between gap-2 ${
                testRes.ok
                  ? 'text-[#18181B] dark:text-[#ECECEC]'
                  : 'text-[#DC2626] dark:text-[#F87171]'
              }`}
            >
              <span className="min-w-0 break-all">
                {testRes.ok
                  ? `✓ ${testRes.latency_ms}ms · "${testRes.reply || 'OK'}"`
                  : `✗ ${testRes.error || 'Failed'}`}
              </span>
              <button
                type="button"
                onClick={() => onDismissTestResult(selectedKey)}
                className="p-0.5 rounded text-[#71717A] hover:text-[#18181B] dark:text-[#8A8A8A] dark:hover:text-[#ECECEC] cursor-pointer shrink-0"
                aria-label="Dismiss test result"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Card 2: Available Models Checklist & Explicit Save Footer */}
      <div className="bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl overflow-hidden shadow-card">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#F4EFEA] dark:border-[#262626] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-xs font-bold text-[#18181B] dark:text-[#ECECEC]">
              Available Models
            </h2>
            <span className="text-[11px] font-mono text-[#71717A] dark:text-[#8A8A8A]">
              {fetched.length > 0
                ? `${enabled.length} selected · ${fetched.length} total`
                : 'Not fetched yet'}
            </span>
          </div>

          {fetched.length > 0 && (
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-40">
                <Dropdown
                  size="sm"
                  value={modelFilter}
                  onChange={(val) =>
                    setModelFilterByProvider((prev) => ({
                      ...prev,
                      [selectedKey]: val as 'all' | 'free' | 'paid' | 'selected',
                    }))
                  }
                  options={filterDropdownOptions}
                />
              </div>

              {freeCount > 0 && (
                <button
                  type="button"
                  onClick={handleSelectFreeModels}
                  className="text-[11px] font-semibold text-[#52525B] hover:text-[#18181B] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] cursor-pointer transition-colors"
                >
                  Select Free
                </button>
              )}

              {enabled.length > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateProvider(selectedKey, { enabledModels: [] })}
                  className="text-[11px] font-medium text-[#71717A] hover:text-[#18181B] dark:text-[#8A8A8A] dark:hover:text-[#ECECEC] cursor-pointer transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        {/* Search Bar */}
        {fetched.length > 5 && (
          <div className="px-5 py-2.5 border-b border-[#F4EFEA] dark:border-[#262626] bg-[#FAF7F2]/40 dark:bg-[#1A1A1A]/40">
            <Input
              size="sm"
              clearable
              onClear={() =>
                setModelQueryByProvider((prev) => ({ ...prev, [selectedKey]: '' }))
              }
              icon={<Search className="w-3.5 h-3.5" />}
              value={modelQueryByProvider[selectedKey] || ''}
              onChange={(e) =>
                setModelQueryByProvider((prev) => ({
                  ...prev,
                  [selectedKey]: e.target.value,
                }))
              }
              placeholder="Filter models by name..."
            />
          </div>
        )}

        {/* Checklist Body */}
        {fetched.length > 0 ? (
          <div className="max-h-[320px] overflow-y-auto divide-y divide-[#F4EFEA] dark:divide-[#262626]">
            {freeModels.length > 0 && (
              <>
                <div className="sticky top-0 z-10 px-5 py-1.5 text-[10px] font-bold uppercase tracking-wider bg-[#FAF7F2] dark:bg-[#1A1A1A] text-[#71717A] dark:text-[#8A8A8A] border-b border-[#EAE4DB] dark:border-[#2E2E2E]">
                  {selectedKey === 'ollama' ? 'Local' : 'Free & Local'} · {freeModels.length}
                </div>
                {freeModels.map(renderModelRow)}
              </>
            )}

            {paidModels.length > 0 && (
              <>
                <div className="sticky top-0 z-10 px-5 py-1.5 text-[10px] font-bold uppercase tracking-wider bg-[#FAF7F2] dark:bg-[#1A1A1A] text-[#71717A] dark:text-[#8A8A8A] border-b border-[#EAE4DB] dark:border-[#2E2E2E]">
                  Paid · {paidModels.length}
                </div>
                {paidModels.map(renderModelRow)}
              </>
            )}

            {filteredModels.length === 0 && (
              <div className="px-5 py-8 text-center text-xs text-[#71717A] dark:text-[#8A8A8A]">
                No models match the current filter.
              </div>
            )}
          </div>
        ) : (
          <div className="px-6 py-8 text-center space-y-2.5">
            {isConnecting ? (
              <div className="inline-flex items-center gap-2 text-xs font-medium text-[#52525B] dark:text-[#A3A3A3]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Fetching models from {displayLabel}...</span>
              </div>
            ) : (
              <>
                <p className="text-xs text-[#52525B] dark:text-[#A3A3A3] max-w-md mx-auto">
                  {selectedKey === 'ollama'
                    ? 'Make sure Ollama is running, then connect to choose which local models appear in Chat.'
                    : envReady
                      ? 'Backend .env key is ready. Connect to fetch models and pick what stays in Chat.'
                      : 'Enter your API key or Base URL above, then click Connect & Fetch Models.'}
                </p>
                <div className="pt-1">
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => onConnectProvider(selectedKey)}
                    icon={<Plug className="w-3 h-3" />}
                  >
                    Connect & Fetch Models
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Explicit Save Status Footer */}
        <div className="px-5 py-3 border-t border-[#EAE4DB] dark:border-[#2E2E2E] bg-[#FAF7F2]/80 dark:bg-[#1A1A1A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs min-w-0">
            {hasUnsavedChanges ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#18181B] dark:bg-[#ECECEC] animate-pulse shrink-0" />
                <span className="font-semibold text-[#18181B] dark:text-[#ECECEC]">
                  Unsaved changes
                </span>
                <span className="text-[11px] text-[#71717A] dark:text-[#8A8A8A] truncate">
                  ({enabled.length} model{enabled.length === 1 ? '' : 's'} selected — click Save to apply)
                </span>
              </>
            ) : justSaved ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                <span className="font-semibold text-[#18181B] dark:text-[#ECECEC]">Saved</span>
                <span className="text-[11px] text-[#71717A] dark:text-[#8A8A8A] truncate">
                  ({enabled.length} model{enabled.length === 1 ? '' : 's'} active in Chat dropdown)
                </span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5 text-[#71717A] dark:text-[#8A8A8A] shrink-0" />
                <span className="font-medium text-[#52525B] dark:text-[#A3A3A3]">
                  All changes saved
                </span>
                {cfg.connected && (
                  <span className="text-[11px] text-[#71717A] dark:text-[#8A8A8A] truncate">
                    · {enabled.length} model{enabled.length === 1 ? '' : 's'} active in Chat
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasUnsavedChanges && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => onRevertProvider(selectedKey)}
              >
                Discard
              </Button>
            )}
            <Button
              variant="primary"
              size="xs"
              disabled={!hasUnsavedChanges}
              onClick={handleSave}
              icon={<Save className="w-3 h-3" />}
            >
              Save Changes
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LLMProvidersTab;
