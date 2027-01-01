import {
  BackendHealthResponse,
  SystemInfoResponse,
  VoiceStatusResponse,
  CommandResult,
  ProviderInfo,
} from '../types';

export type { ProviderInfo };

export const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8000/api';
export const SETTINGS_STORAGE_KEY = 'kyro_custom_settings';
export const SETTINGS_UPDATED_EVENT = 'kyro-settings-updated';
export const OPEN_SETTINGS_SECTION_EVENT = 'kyro:open-settings-section';
export type SettingsSectionTarget =
  | 'general'
  | 'models'
  | 'downloads'
  | 'voice'
  | 'stt'
  | 'shortcuts'
  | 'logs'
  | 'system'
  | 'advanced';

export function openSettingsSection(page: SettingsSectionTarget): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_SECTION_EVENT, { detail: { page } }));
  }
}
export const CHAT_DICTATION_STATE_EVENT = 'kyro:chat-dictation-state';

export function notifyChatDictationState(active: boolean): void {
  if (typeof window !== 'undefined') {
    (window as unknown as { __kyroChatDictationActive?: boolean }).__kyroChatDictationActive = active;
    window.dispatchEvent(new CustomEvent(CHAT_DICTATION_STATE_EVENT, { detail: { active } }));
  }
}
export const CHAT_SESSIONS_STORAGE_KEY = 'kyro_chat_sessions';
export const CHAT_SESSIONS_CLEARED_EVENT = 'kyro-sessions-cleared';
const LEGACY_SETTINGS_STORAGE_KEY = 'kyro_settings';

export function getApiBaseUrl(): string {
  const stored = loadStoredSettings()?.apiBaseUrl;
  if (typeof stored === 'string' && /^https?:\/\//i.test(stored.trim())) {
    return stored.trim().replace(/\/+$/, '');
  }
  return DEFAULT_API_BASE_URL;
}

function getRequestTimeoutMs(): number {
  const sec = Number(loadStoredSettings()?.requestTimeoutSec);
  return Number.isFinite(sec) && sec >= 5 && sec <= 120 ? sec * 1000 : 30000;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = getRequestTimeoutMs()
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function clearStoredChatHistory(): void {
  localStorage.removeItem(CHAT_SESSIONS_STORAGE_KEY);
  window.dispatchEvent(new Event(CHAT_SESSIONS_CLEARED_EVENT));
}

export function loadStoredSettings(): Record<string, any> | null {
  try {
    const raw =
      localStorage.getItem(SETTINGS_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveStoredSettings(settings: Record<string, any>): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT));
}

function buildChatRequestOverrides(provider?: string): Record<string, any> {
  const settings = loadStoredSettings();
  if (!settings) return {};

  const targetProvider = provider || settings.activeProvider;
  const provCfg = targetProvider ? settings.providers?.[targetProvider] : undefined;
  const out: Record<string, any> = {};

  if (settings.systemPrompt) out.system_prompt = settings.systemPrompt;
  if (provCfg) {
    if (provCfg.model) out.model = provCfg.model;
    if (provCfg.apiKey) out.api_key = provCfg.apiKey;
    if (provCfg.baseUrl && (targetProvider === 'ollama' || targetProvider === 'custom')) {
      out.base_url = provCfg.baseUrl;
    }
    if (typeof provCfg.temperature === 'number') out.temperature = provCfg.temperature;
    if (typeof provCfg.maxTokens === 'number') out.max_tokens = provCfg.maxTokens;
  }

  if (settings.customJsonParams) {
    try {
      const parsed = JSON.parse(settings.customJsonParams);
      if (parsed && typeof parsed.headers === 'object' && parsed.headers !== null) {
        out.custom_headers = parsed.headers;
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return out;
}

export async function checkBackendHealth(overrideBaseUrl?: string): Promise<BackendHealthResponse> {
  const base =
    typeof overrideBaseUrl === 'string' && /^https?:\/\//i.test(overrideBaseUrl.trim())
      ? overrideBaseUrl.trim().replace(/\/+$/, '')
      : getApiBaseUrl();
  const response = await fetchWithTimeout(`${base}/system/health`, {}, 6000);
  if (!response.ok) {
    throw new Error(`Health check failed with status: ${response.status}`);
  }
  return response.json();
}

export async function getSystemInfo(): Promise<SystemInfoResponse> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/system/info`);
  if (!response.ok) {
    throw new Error(`Failed to fetch system info: ${response.status}`);
  }
  return response.json();
}

export async function getVoiceStatus(): Promise<VoiceStatusResponse> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/voice/status`);
  if (!response.ok) {
    throw new Error(`Failed to fetch voice status: ${response.status}`);
  }
  return response.json();
}

export async function getAIProviders(): Promise<ProviderInfo[]> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/providers`);
  if (!response.ok) {
    throw new Error(`Failed to fetch AI providers: ${response.status}`);
  }
  const data = await response.json();
  return data.providers || [];
}

export async function executeCommand(
  text: string,
  provider?: string,
  skipAiGeneration = false,
  signal?: AbortSignal
): Promise<CommandResult> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/commands/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, provider, skip_ai_generation: skipAiGeneration }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Command execution failed: ${response.status}`);
  }
  return response.json();
}

export async function sendChatMessage(
  message: string,
  provider?: string,
  signal?: AbortSignal,
  options?: ChatStreamOptions
): Promise<{ reply: string; provider: string; conversation_id: string; status: string }> {
  const overrides = buildChatRequestOverrides(provider);
  const extra: Record<string, any> = {};
  if (options?.voiceMode !== undefined) extra.voice_mode = options.voiceMode;
  if (options?.numCtx !== undefined) extra.num_ctx = options.numCtx;
  if (options?.think !== undefined) extra.think = options.think;
  if (options?.keepAlive) extra.keep_alive = options.keepAlive;
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, provider, ...overrides, ...extra }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Chat request failed: ${response.status}`);
  }
  return response.json();
}

export async function warmupLocalLLM(provider = 'ollama'): Promise<boolean> {
  try {
    const stored = loadStoredSettings();
    const provCfg = stored?.providers?.[provider];
    const response = await fetchWithTimeout(
      `${getApiBaseUrl()}/chat/warmup`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model: provCfg?.model || undefined,
          base_url: provider === 'ollama' ? provCfg?.baseUrl || undefined : undefined,
          keep_alive: '15m',
        }),
      },
      5000
    );
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

export interface ChatStreamOptions {
  voiceMode?: boolean;
  numCtx?: number;
  think?: boolean;
  keepAlive?: string;
}

export interface StreamMeta {
  provider?: string;
  model?: string;
  requestedProvider?: string;
  fallback?: boolean;
  fallbackReason?: string;
}

export async function streamChatMessage(
  messages: Array<{ role: string; content: string }>,
  provider: string,
  onChunk: (chunk: string) => void,
  onDone: () => void,
  onError: (err: Error) => void,
  onMeta?: (meta: StreamMeta) => void,
  signal?: AbortSignal,
  options?: ChatStreamOptions
): Promise<void> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const stored = loadStoredSettings();
    if (stored?.streamResponses === false) {
      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
      const res = await sendChatMessage(lastUserMsg, provider, signal, options);
      if (signal?.aborted) {
        onDone();
        return;
      }
      if (res.reply) onChunk(res.reply);
      onDone();
      return;
    }

    const overrides = buildChatRequestOverrides(provider);
    const extra: Record<string, any> = {};
    if (options?.voiceMode !== undefined) extra.voice_mode = options.voiceMode;
    if (options?.numCtx !== undefined) extra.num_ctx = options.numCtx;
    if (options?.think !== undefined) extra.think = options.think;
    if (options?.keepAlive) extra.keep_alive = options.keepAlive;
    const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, provider, ...overrides, ...extra }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`Stream request failed: ${response.statusText}`);
    }

    reader = response.body?.getReader();
    if (!reader) {
      throw new Error('ReadableStream not supported in response body');
    }

    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let doneCalled = false;
    let metaReported = false;

    const finishOnce = () => {
      if (!doneCalled) {
        doneCalled = true;
        onDone();
      }
    };

    const processEvent = (block: string) => {
      const trimmed = block.trim();
      if (!trimmed.startsWith('data: ')) return;
      try {
        const data = JSON.parse(trimmed.slice(6));
        if (!metaReported && onMeta && (data.provider || data.meta?.fallback)) {
          metaReported = true;
          onMeta({
            provider: data.provider,
            model: data.model,
            requestedProvider: data.meta?.requested_provider,
            fallback: Boolean(data.meta?.fallback),
            fallbackReason: data.meta?.fallback_reason,
          });
        }
        if (data.error) {
          doneCalled = true;
          onError(new Error(data.error));
        } else if (data.content) {
          onChunk(data.content);
        }
        if (data.done) {
          finishOnce();
        }
      } catch {
        // continue parsing
      }
    };

    while (true) {
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch {}
        finishOnce();
        return;
      }
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const evt of events) {
        processEvent(evt);
      }
    }
    if (buffer.trim() && !signal?.aborted) {
      processEvent(buffer);
    }
    finishOnce();
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      try {
        await reader?.cancel();
      } catch {}
      onDone();
      return;
    }
    onError(err);
  }
}

export interface TTSVoiceInfo {
  id: string;
  name: string;
  gender: string;
  language: string;
  accent: string;
  description: string;
  provider?: string;
  installed?: boolean;
  isDefault?: boolean;
}

export async function getTTSVoices(): Promise<TTSVoiceInfo[]> {
  try {
    const response = await fetchWithTimeout(`${getApiBaseUrl()}/voice/voices`);
    if (!response.ok) return [];
    const data = await response.json();
    return data.voices || [];
  } catch {
    return [];
  }
}

export interface SynthesizeSpeechResult {
  blob: Blob | null;
  provider?: string;
  voice?: string;
  fallbackFrom?: string | null;
}

export async function synthesizeSpeechWithMeta(
  text: string,
  voice?: string,
  providerOverride?: string,
  signal?: AbortSignal
): Promise<SynthesizeSpeechResult> {
  try {
    const settings = loadStoredSettings();
    const provider = providerOverride || settings?.ttsProvider || 'auto';
    const response = await fetchWithTimeout(
      `${getApiBaseUrl()}/voice/tts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: voice || settings?.selectedVoice || 'en-US-JennyNeural',
          provider,
          custom_url: settings?.customTtsUrl || undefined,
          custom_api_key: settings?.customTtsKey || undefined,
          custom_voice_id: settings?.customTtsVoiceId || undefined,
        }),
        signal,
      },
      45000
    );
    if (!response.ok) return { blob: null };
    const blob = await response.blob();
    return {
      blob,
      provider: response.headers.get('X-TTS-Provider') || undefined,
      voice: response.headers.get('X-TTS-Voice') || undefined,
      fallbackFrom: response.headers.get('X-TTS-Fallback-From'),
    };
  } catch {
    return { blob: null };
  }
}

export async function synthesizeSpeechAudio(
  text: string,
  voice?: string,
  providerOverride?: string
): Promise<Blob | null> {
  const res = await synthesizeSpeechWithMeta(text, voice, providerOverride);
  return res.blob;
}

export interface TranscribeOptions {
  mode?: 'default' | 'live_multilingual';
  isPartial?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function transcribeAudio(
  audioBlob: Blob,
  providerOverride?: string,
  languageOverride?: string,
  options?: TranscribeOptions
): Promise<{
  text: string;
  message?: string;
  engine?: string;
  language?: string;
  latency_ms?: number;
}> {
  try {
    const parsed = loadStoredSettings();
    const groqKey = parsed?.providers?.groq?.apiKey || '';
    const openaiKey = parsed?.providers?.openai?.apiKey || '';
    const geminiKey = parsed?.providers?.gemini?.apiKey || '';
    const sttProvider = providerOverride || parsed?.sttProvider || 'auto';
    const sttLanguage = languageOverride || parsed?.speechLanguage || 'en-US';
    const activeSttModelPack = parsed?.activeSttModelPack || '';
    const customSttUrl = parsed?.customSttUrl || '';
    const customSttKey = parsed?.customSttKey || '';
    const customSttModel = parsed?.customSttModel || '';

    const headers: Record<string, string> = {
      'Content-Type': audioBlob.type || 'audio/webm',
      'X-STT-Provider': sttProvider,
      'X-STT-Language': sttLanguage,
    };
    if (options?.mode) {
      headers['X-STT-Mode'] = options.mode;
    }
    if (options?.isPartial) {
      headers['X-STT-Partial'] = '1';
    }
    if (activeSttModelPack && activeSttModelPack !== 'auto') {
      headers['X-STT-Model-Pack'] = activeSttModelPack;
    }
    if (geminiKey) headers['X-Gemini-Api-Key'] = geminiKey;
    if (groqKey) headers['X-Groq-Api-Key'] = groqKey;
    if (openaiKey) headers['X-OpenAI-Api-Key'] = openaiKey;
    if (customSttUrl) headers['X-Custom-STT-Url'] = customSttUrl;
    if (customSttKey) headers['X-Custom-STT-Key'] = customSttKey;
    if (customSttModel) headers['X-Custom-STT-Model'] = customSttModel;

    const timeoutMs = options?.timeoutMs ?? (options?.isPartial ? 7000 : 15000);
    const response = await fetchWithTimeout(
      `${getApiBaseUrl()}/voice/transcribe`,
      {
        method: 'POST',
        headers,
        body: audioBlob,
        signal: options?.signal,
      },
      timeoutMs
    );

    if (!response.ok) return { text: '' };
    const data = await response.json();
    return {
      text: data.text || '',
      message: data.message,
      engine: data.engine,
      language: data.language,
      latency_ms: data.latency_ms,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError' || options?.signal?.aborted) {
      return { text: '' };
    }
    console.warn('[Voice API] Audio transcription request error:', err);
    return { text: '' };
  }
}

export interface ModelPackInfo {
  id: string;
  name: string;
  category: 'stt' | 'tts' | 'vad';
  engine: 'tinyasr' | 'piper' | 'mithi' | 'custom';
  model_ref: string;
  language: string;
  size_bytes: number;
  size_mb: number;
  description: string;
  installed: boolean;
  downloading: boolean;
  progress: number;
  error?: string | null;
  engine_available: boolean;
  gender?: string | null;
  accent?: string | null;
  preview_url?: string | null;
  sample_input?: string | null;
  sample_output?: string | null;
  sample_latency?: string | null;
  is_custom?: boolean;
  local_path?: string | null;
}

export interface CreateCustomModelPayload {
  name: string;
  category: 'stt' | 'tts' | 'vad';
  engine: 'tinyasr' | 'piper' | 'mithi' | 'custom';
  language?: string;
  model_ref?: string;
  description?: string;
  local_path?: string;
  download_url?: string;
  config_url?: string;
  preview_url?: string;
}

export interface ModelTestResult {
  ok: boolean;
  pack_id?: string;
  engine?: string;
  expected?: string;
  transcript?: string;
  bytes?: number;
  media_type?: string;
  latency_ms?: number;
  error?: string;
}

export async function previewModelPackAudio(packId: string): Promise<Blob | null> {
  try {
    const response = await fetchWithTimeout(`${getApiBaseUrl()}/models/${encodeURIComponent(packId)}/preview`);
    if (!response.ok) return null;
    const ctype = response.headers.get('content-type') || '';
    if (!ctype.startsWith('audio/')) return null;
    return await response.blob();
  } catch {
    return null;
  }
}

export async function testModelPack(packId: string): Promise<ModelTestResult> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/models/${encodeURIComponent(packId)}/test`, {
    method: 'POST',
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    return { ok: false, error: detail.detail || `HTTP ${response.status}` };
  }
  return response.json();
}

export interface LLMTestResult {
  ok: boolean;
  provider: string;
  model?: string;
  latency_ms: number;
  reply?: string;
  error?: string;
  available_models?: string[];
}

export interface DiscoveredModel {
  id: string;
  name: string;
  tier: 'local' | 'free' | 'paid';
  free: boolean;
  context_length?: number;
}

export interface FetchProviderModelsResult {
  ok: boolean;
  provider: string;
  connected: boolean;
  models: DiscoveredModel[];
  free_count: number;
  paid_count: number;
  error?: string | null;
}

export interface DiscoveredEndpoint {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  available: boolean;
  free_tier: boolean;
  local: boolean;
  models: DiscoveredModel[];
  note: string;
  requires_key: boolean;
}

export interface DiscoveryResponse {
  local_services: DiscoveredEndpoint[];
  env_configured: Record<string, boolean>;
  suggestions: DiscoveredEndpoint[];
}

export async function fetchProviderModels(payload: {
  provider: string;
  api_key?: string;
  base_url?: string;
  custom_headers?: Record<string, string>;
}): Promise<FetchProviderModelsResult> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/models/fetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, 12000);
  if (!response.ok) {
    return {
      ok: false,
      provider: payload.provider,
      connected: false,
      models: [],
      free_count: 0,
      paid_count: 0,
      error: `HTTP ${response.status}`,
    };
  }
  return response.json();
}

export async function discoverAIEndpoints(): Promise<DiscoveryResponse> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/discover`, {}, 8000);
  if (!response.ok) {
    return { local_services: [], env_configured: {}, suggestions: [] };
  }
  return response.json();
}

export async function getOllamaModels(
  baseUrl?: string
): Promise<{ available: boolean; base_url: string; models: string[] }> {
  const qs = baseUrl ? `?base_url=${encodeURIComponent(baseUrl)}` : '';
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/ollama/models${qs}`);
  if (!response.ok) {
    return { available: false, base_url: baseUrl || '', models: [] };
  }
  return response.json();
}

export async function testLLMProvider(payload: {
  provider: string;
  model?: string;
  api_key?: string;
  base_url?: string;
  temperature?: number;
  max_tokens?: number;
  custom_headers?: Record<string, string>;
}): Promise<LLMTestResult> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/chat/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    return {
      ok: false,
      provider: payload.provider,
      latency_ms: 0,
      error: `HTTP ${response.status}`,
    };
  }
  return response.json();
}

export interface ModelsListResponse {
  models: ModelPackInfo[];
  installed_total_mb: number;
  engines: { tinyasr: boolean; piper: boolean; mithi?: boolean; ffmpeg: boolean };
}

export async function getModelPacks(): Promise<ModelsListResponse> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/models`);
  if (!response.ok) {
    throw new Error(`Failed to fetch model packs: ${response.status}`);
  }
  return response.json();
}

export async function addCustomModelPack(
  payload: CreateCustomModelPayload
): Promise<{ status: string; model: ModelPackInfo }> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/models/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.detail || `Failed to add custom model: ${response.status}`);
  }
  return response.json();
}

export async function downloadModelPack(packId: string): Promise<{ status: string; model: ModelPackInfo }> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/models/${encodeURIComponent(packId)}/download`, {
    method: 'POST',
  });
  if (!response.ok) {
    throw new Error(`Failed to download model pack: ${response.status}`);
  }
  return response.json();
}

export async function deleteModelPack(packId: string): Promise<{ status: string; id: string }> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/models/${encodeURIComponent(packId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(`Failed to delete model pack: ${response.status}`);
  }
  return response.json();
}

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  category: string;
  action: string;
  summary: string;
  provider?: string | null;
  status: 'ok' | 'error' | 'info';
  latency_ms?: number | null;
  details: Record<string, any>;
}

export async function getActivityLogs(params?: {
  category?: string;
  status?: string;
  q?: string;
  limit?: number;
}): Promise<{ logs: ActivityLogEntry[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  if (params?.status && params.status !== 'all') qs.set('status', params.status);
  if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/logs${suffix}`);
  if (!response.ok) {
    throw new Error(`Failed to fetch logs: ${response.status}`);
  }
  return response.json();
}

export async function clearActivityLogs(): Promise<void> {
  const response = await fetchWithTimeout(`${getApiBaseUrl()}/logs`, { method: 'DELETE' });
  if (!response.ok) {
    throw new Error(`Failed to clear logs: ${response.status}`);
  }
}
