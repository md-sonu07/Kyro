import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Play,
  Square,
  Loader2,
  Check,
  AlertTriangle,
  Speech,
  Settings,
} from 'lucide-react';
import {
  TTSVoiceInfo,
  synthesizeSpeechWithMeta,
  loadStoredSettings,
  openSettingsSection,
} from '../services/api';

export type TTSEngineId = 'auto' | 'edge_tts' | 'piper' | 'mithi' | 'macos_say' | 'custom';

interface VoicePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  voices: TTSVoiceInfo[];
  selectedVoiceId: string;
  onSelectVoice: (voiceId: string) => void;
  selectedEngine?: TTSEngineId;
  onSelectEngine?: (engine: TTSEngineId) => void;
  onOpenLocalModels?: () => void;
  onOpenSettings?: () => void;
}

interface CachedPreview {
  blob: Blob;
  provider?: string;
  voice?: string;
  fallbackFrom?: string | null;
}

// Module-level cache so revisiting or flipping to adjacent pre-fetched voices is instant (0ms)
const previewCache = new Map<string, CachedPreview>();
const inFlightCache = new Map<string, Promise<CachedPreview | null>>();

const ORB_PALETTES: Array<{ bg: string; ring: string; accent: string }> = [
  { bg: 'from-[#F59E0B] via-[#EA580C] to-[#B45309]', ring: 'border-[#F59E0B]/45', accent: '#F59E0B' },
  { bg: 'from-[#38BDF8] via-[#2563EB] to-[#1E40AF]', ring: 'border-[#38BDF8]/45', accent: '#38BDF8' },
  { bg: 'from-[#34D399] via-[#10B981] to-[#047857]', ring: 'border-[#34D399]/45', accent: '#10B981' },
  { bg: 'from-[#A78BFA] via-[#7C3AED] to-[#4C1D95]', ring: 'border-[#A78BFA]/45', accent: '#8B5CF6' },
  { bg: 'from-[#F472B6] via-[#EC4899] to-[#9D174D]', ring: 'border-[#F472B6]/45', accent: '#EC4899' },
  { bg: 'from-[#22D3EE] via-[#0891B2] to-[#155E75]', ring: 'border-[#22D3EE]/45', accent: '#06B6D4' },
  { bg: 'from-[#FB923C] via-[#F97316] to-[#9A3412]', ring: 'border-[#FB923C]/45', accent: '#F97316' },
  { bg: 'from-[#818CF8] via-[#6366F1] to-[#3730A3]', ring: 'border-[#818CF8]/45', accent: '#6366F1' },
];

export function getVoiceAvatarGradient(voiceId: string): string {
  let hash = 0;
  for (let i = 0; i < voiceId.length; i += 1) {
    hash = (hash * 31 + voiceId.charCodeAt(i)) >>> 0;
  }
  return ORB_PALETTES[hash % ORB_PALETTES.length].bg;
}

function getVoicePalette(voiceId: string) {
  let hash = 0;
  for (let i = 0; i < voiceId.length; i += 1) {
    hash = (hash * 31 + voiceId.charCodeAt(i)) >>> 0;
  }
  return ORB_PALETTES[hash % ORB_PALETTES.length];
}

export function getVoiceInitials(name: string): string {
  const clean = name.replace(/\([^)]*\)/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'AI';
}

function getVoiceDisplayName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || name;
}

function getVoiceMetaLabel(voice: TTSVoiceInfo): string {
  const lang = (voice.language || '').toLowerCase();
  const langLabel = lang.includes('multi')
    ? 'Hindi + English'
    : lang.startsWith('hi')
      ? 'Hindi'
      : lang.startsWith('en-gb')
        ? 'British English'
        : lang.startsWith('en-in')
          ? 'Indian English'
          : 'English';
  const gender = voice.gender ? ` · ${voice.gender}` : '';
  const offline =
    voice.provider === 'macos_say' || voice.provider === 'piper' || voice.provider === 'mithi'
      ? ' · Offline'
      : '';
  return `${langLabel}${gender}${offline}`;
}

// Short self-introductions synthesize fast (~0.8-1.5s) and feel natural when browsing
function getPreviewSample(voice: TTSVoiceInfo): string {
  const shortName = getVoiceDisplayName(voice.name);
  const lang = (voice.language || '').toLowerCase();
  if (voice.provider === 'mithi') {
    if (shortName.toLowerCase().includes('charvi')) return 'नमस्ते, मैं चार्वी हूँ।';
    if (shortName.toLowerCase().includes('satvik')) return 'नमस्ते, मैं सात्विक हूँ।';
    return 'नमस्ते, मैं कायरो हूँ।';
  }
  if (lang.startsWith('hi') && !lang.includes('multi')) {
    if (shortName.toLowerCase().includes('madhur')) return 'नमस्ते, मैं मधुर हूँ।';
    if (shortName.toLowerCase().includes('swara')) return 'नमस्ते, मैं स्वरा हूँ।';
    if (shortName.toLowerCase().includes('lekha')) return 'नमस्ते, मैं लेखा हूँ।';
    return 'नमस्ते, मैं कायरो हूँ।';
  }
  // Short Latin intro keeps Multilingual voices (Andrew/Ava) snappy instead of stalling on Devanagari
  return `Hi, I am ${shortName}.`;
}

function getCacheKey(voice: TTSVoiceInfo, providerHint: string): string {
  return `${voice.id}::${providerHint}`;
}

function fetchPreviewCached(
  voice: TTSVoiceInfo,
  providerOverride?: string
): Promise<CachedPreview | null> {
  const providerHint =
    providerOverride && providerOverride !== 'auto' && providerOverride !== 'custom'
      ? providerOverride
      : voice.provider || loadStoredSettings()?.ttsProvider || 'auto';
  const key = getCacheKey(voice, providerHint);
  const cached = previewCache.get(key);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightCache.get(key);
  if (existing) return existing;

  const sample = getPreviewSample(voice);

  const promise = synthesizeSpeechWithMeta(sample, voice.id, providerHint)
    .then((res) => {
      if (res.blob && res.blob.size > 0) {
        const entry: CachedPreview = {
          blob: res.blob,
          provider: res.provider,
          voice: res.voice,
          fallbackFrom: res.fallbackFrom,
        };
        if (!res.fallbackFrom) {
          previewCache.set(key, entry);
        }
        return entry;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inFlightCache.delete(key);
    });

  inFlightCache.set(key, promise);
  return promise;
}

export const VoicePickerModal: React.FC<VoicePickerModalProps> = ({
  isOpen,
  onClose,
  voices,
  selectedVoiceId,
  onSelectVoice,
  selectedEngine,
  onSelectEngine,
  onOpenLocalModels,
  onOpenSettings,
}) => {
  const [activeEngine, setActiveEngine] = useState<TTSEngineId>(() => {
    const raw = selectedEngine || (loadStoredSettings()?.ttsProvider as TTSEngineId) || 'auto';
    return raw === 'custom' ? 'edge_tts' : raw;
  });
  const [isEngineMenuOpen, setIsEngineMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const engineMenuRef = useRef<HTMLDivElement>(null);
  const requestTokenRef = useRef(0);
  const mountedRef = useRef(true);

  const engineCounts = useMemo(() => {
    const edge = voices.filter((v) => (v.provider || 'edge_tts') === 'edge_tts').length;
    const mac = voices.filter((v) => v.provider === 'macos_say').length;
    const piper = voices.filter((v) => v.provider === 'piper').length;
    const mithi = voices.filter((v) => v.provider === 'mithi').length;
    return { edge, mac, piper, mithi, all: voices.length };
  }, [voices]);

  const engineOptions = useMemo(() => {
    const all: Array<{ value: TTSEngineId; label: string; meta: string; count: number; ready: boolean }> = [
      {
        value: 'edge_tts',
        label: 'Edge-TTS',
        meta: 'Online',
        count: engineCounts.edge,
        ready: engineCounts.edge > 0,
      },
      {
        value: 'piper',
        label: 'Piper',
        meta: 'Offline',
        count: engineCounts.piper,
        ready: engineCounts.piper > 0,
      },
      {
        value: 'mithi',
        label: 'Mithi',
        meta: 'Offline',
        count: engineCounts.mithi,
        ready: engineCounts.mithi > 0,
      },
      {
        value: 'macos_say',
        label: 'macOS',
        meta: 'Offline',
        count: engineCounts.mac,
        ready: engineCounts.mac > 0,
      },
      {
        value: 'auto',
        label: 'All Engines',
        meta: 'Auto',
        count: engineCounts.all,
        ready: true,
      },
    ];
    return all.filter((opt) => opt.ready || opt.value === activeEngine);
  }, [engineCounts, activeEngine]);

  const activeEngineOption =
    engineOptions.find((o) => o.value === activeEngine) || engineOptions[0];

  const filteredVoices = useMemo(() => {
    if (activeEngine === 'auto') return voices;
    if (activeEngine === 'custom') return [];
    return voices.filter((v) => (v.provider || 'edge_tts') === activeEngine);
  }, [voices, activeEngine]);

  const activeProviderHint = useCallback(
    (voice: TTSVoiceInfo) =>
      activeEngine !== 'auto' && activeEngine !== 'custom'
        ? activeEngine
        : voice.provider || 'auto',
    [activeEngine]
  );

  const stopPreview = useCallback(() => {
    requestTokenRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setIsPreviewing(false);
    setIsLoading(false);
  }, []);

  const playVoiceDemo = useCallback(
    async (voice: TTSVoiceInfo) => {
      stopPreview();
      setPreviewNotice(null);
      const token = requestTokenRef.current;

      const providerHint = activeProviderHint(voice);
      const key = getCacheKey(voice, providerHint);
      if (!previewCache.has(key)) {
        setIsLoading(true);
      }

      const entry = await fetchPreviewCached(voice, providerHint);
      if (!mountedRef.current || requestTokenRef.current !== token) return;

      if (!entry) {
        setIsLoading(false);
        setPreviewNotice(`Could not preview ${getVoiceDisplayName(voice.name)}.`);
        return;
      }

      if (entry.fallbackFrom) {
        setPreviewNotice(
          `${entry.fallbackFrom} unavailable — played with ${entry.provider}${entry.voice ? ` (${entry.voice})` : ''}.`
        );
      }

      const url = URL.createObjectURL(entry.blob);
      const audio = new Audio(url);
      const speed = loadStoredSettings()?.speechSpeed;
      if (typeof speed === 'number') audio.playbackRate = speed;

      audioRef.current = audio;
      audioUrlRef.current = url;
      setIsLoading(false);
      setIsPreviewing(true);

      audio.onended = () => {
        if (requestTokenRef.current === token) stopPreview();
      };
      audio.onerror = () => {
        if (requestTokenRef.current === token) {
          stopPreview();
          setPreviewNotice(`Audio playback failed for ${getVoiceDisplayName(voice.name)}.`);
        }
      };

      try {
        await audio.play();
      } catch {
        if (requestTokenRef.current === token) stopPreview();
      }
    },
    [activeProviderHint, stopPreview]
  );

  // Track mount state
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPreview();
    };
  }, [stopPreview]);

  // Sync active engine & selected voice when opening
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const raw = selectedEngine || (loadStoredSettings()?.ttsProvider as TTSEngineId) || 'auto';
      const initialEngine: TTSEngineId = raw === 'custom' ? 'edge_tts' : raw;
      setActiveEngine(initialEngine);
      const initialList =
        initialEngine === 'auto'
          ? voices
          : voices.filter((v) => (v.provider || 'edge_tts') === initialEngine);
      const idx = initialList.findIndex((v) => v.id === selectedVoiceId);
      setActiveIndex(idx >= 0 ? idx : 0);
      setPreviewNotice(null);
    }
    if (!isOpen && wasOpenRef.current) {
      stopPreview();
      setPreviewNotice(null);
      setIsEngineMenuOpen(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, voices, selectedVoiceId, selectedEngine, stopPreview]);

  useEffect(() => {
    if (!isEngineMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (engineMenuRef.current && !engineMenuRef.current.contains(e.target as Node)) {
        setIsEngineMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isEngineMenuOpen]);

  // Auto-play active voice demo & debounce pre-fetching only the next voice to avoid request pileups
  const currentVoice = filteredVoices[activeIndex] || filteredVoices[0];
  useEffect(() => {
    if (!isOpen || !currentVoice) return;
    void playVoiceDemo(currentVoice);

    if (filteredVoices.length <= 1) return;
    const nextVoice = filteredVoices[(activeIndex + 1) % filteredVoices.length];
    if (!nextVoice) return;
    const prefetchTimer = setTimeout(() => {
      void fetchPreviewCached(nextVoice, activeProviderHint(nextVoice));
    }, 350);
    return () => clearTimeout(prefetchTimer);
  }, [isOpen, activeIndex, currentVoice, filteredVoices, activeProviderHint, playVoiceDemo]);

  const handleEngineSwitch = (nextEngine: TTSEngineId) => {
    stopPreview();
    setPreviewNotice(null);
    setActiveEngine(nextEngine);
    const nextList =
      nextEngine === 'auto'
        ? voices
        : nextEngine === 'custom'
          ? []
          : voices.filter((v) => (v.provider || 'edge_tts') === nextEngine);
    const matchIdx = nextList.findIndex((v) => v.id === selectedVoiceId);
    setActiveIndex(matchIdx >= 0 ? matchIdx : 0);
  };

  const goToIndex = useCallback(
    (next: number) => {
      if (filteredVoices.length === 0) return;
      stopPreview();
      setPreviewNotice(null);
      const wrapped = ((next % filteredVoices.length) + filteredVoices.length) % filteredVoices.length;
      setActiveIndex(wrapped);
    },
    [filteredVoices.length, stopPreview]
  );

  // Keyboard navigation: Escape closes engine menu first, then modal; Left/Right arrows browse
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isEngineMenuOpen) {
          e.preventDefault();
          setIsEngineMenuOpen(false);
          return;
        }
        stopPreview();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        goToIndex(activeIndex - 1);
      } else if (e.key === 'ArrowRight') {
        goToIndex(activeIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isEngineMenuOpen, activeIndex, goToIndex, onClose, stopPreview]);

  if (!isOpen) return null;

  const palette = currentVoice ? getVoicePalette(currentVoice.id) : ORB_PALETTES[0];
  const displayName = currentVoice ? getVoiceDisplayName(currentVoice.name) : '';
  const initials = currentVoice ? getVoiceInitials(currentVoice.name) : '';
  const isAlreadySelected =
    Boolean(currentVoice) &&
    currentVoice.id === selectedVoiceId &&
    (!selectedEngine || selectedEngine === activeEngine);

  const handleManualToggle = () => {
    if (!currentVoice) return;
    if (isPreviewing || isLoading) {
      stopPreview();
    } else {
      void playVoiceDemo(currentVoice);
    }
  };

  const handleOpenTtsSettings = () => {
    setIsEngineMenuOpen(false);
    stopPreview();
    onClose();
    if (onOpenSettings) {
      onOpenSettings();
    } else {
      openSettingsSection('voice');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 dark:bg-black/65 backdrop-blur-sm p-4 font-sans"
      onClick={() => {
        stopPreview();
        onClose();
      }}
    >
      <div
        className="w-full max-w-[384px] rounded-2xl bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2A2A2A] shadow-2xl p-5 flex flex-col items-center relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Row 1 — Balanced Header */}
        <div className="w-full flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[#18181B] dark:text-[#ECECEC]">
            Choose Voice
          </span>
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            title="Close"
            className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:text-[#ECECEC] dark:hover:bg-[#262626] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Row 2 — Centered, Perfectly Aligned Theme-Matched Engine Switcher */}
        <div className="relative mt-3 mb-2 flex justify-center" ref={engineMenuRef}>
          <button
            type="button"
            onClick={() => setIsEngineMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] hover:bg-[#F4EFEA] dark:hover:bg-[#262626] text-xs font-medium text-[#18181B] dark:text-[#ECECEC] transition-colors cursor-pointer ${
              isEngineMenuOpen ? 'bg-[#F4EFEA] dark:bg-[#262626]' : ''
            }`}
          >
            <Speech className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
            <span>{activeEngineOption?.label || 'Engine'}</span>
            {activeEngineOption && (
              <span className="text-[10px] font-mono text-[#8E887F]">
                {activeEngineOption.count}
              </span>
            )}
            <ChevronDown
              className={`w-3 h-3 text-[#8E887F] transition-transform duration-150 shrink-0 ${
                isEngineMenuOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
              }`}
            />
          </button>

          {isEngineMenuOpen && (
            <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 w-60 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-50 p-1.5 space-y-0.5 font-sans">
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
                TTS Engine
              </div>
              {engineOptions.map((opt) => {
                const isSelected = opt.value === activeEngine;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      handleEngineSwitch(opt.value);
                      setIsEngineMenuOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                        : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-normal text-[#8E887F]">
                        {opt.meta} · {opt.count}
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
                    </span>
                  </button>
                );
              })}

              <div className="mt-1 pt-1.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A]">
                <button
                  type="button"
                  onClick={handleOpenTtsSettings}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                  <span>TTS Settings...</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {!currentVoice ? (
          <div className="w-full py-10 px-4 text-center space-y-3">
            <p className="text-xs text-[#71717A] dark:text-[#A3A3A3] leading-relaxed">
              {activeEngine === 'piper'
                ? 'No offline Piper voices are installed yet. Switch engine above or download voices in Local Models.'
                : 'No voices available for this engine.'}
            </p>
            {activeEngine === 'piper' && onOpenLocalModels && (
              <button
                type="button"
                onClick={() => {
                  stopPreview();
                  onOpenLocalModels();
                }}
                className="inline-flex items-center justify-center px-4 py-2 rounded-xl text-xs font-semibold bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] transition-colors cursor-pointer"
              >
                Open Local Models
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Row 3 — Carousel Stage: Prev Arrow | Animated Voice Orb | Next Arrow */}
            <div className="w-full flex items-center justify-between my-1 px-1">
              <button
                type="button"
                onClick={() => goToIndex(activeIndex - 1)}
                disabled={filteredVoices.length <= 1}
                title="Previous voice"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-[#FFFFFF] hover:bg-[#F4EFEA] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] transition-colors cursor-pointer disabled:opacity-30 shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {/* Animated Colored Voice Visual */}
              <div className="relative flex items-center justify-center w-36 h-36 select-none">
                <div
                  className={`absolute w-32 h-32 rounded-full border-2 pointer-events-none ${palette.ring} ${
                    isPreviewing ? 'kyro-ring-pulse-fast' : 'kyro-ring-pulse'
                  }`}
                />
                {isPreviewing && (
                  <div
                    className={`absolute w-32 h-32 rounded-full border pointer-events-none ${palette.ring} kyro-ring-pulse-fast`}
                    style={{ animationDelay: '0.675s' }}
                  />
                )}

                <button
                  type="button"
                  onClick={handleManualToggle}
                  title={isPreviewing ? 'Stop preview' : `Replay ${displayName}`}
                  className={`relative w-24 h-24 rounded-full bg-gradient-to-br ${palette.bg} flex flex-col items-center justify-center text-white cursor-pointer transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] focus:outline-none`}
                >
                  {isLoading ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : isPreviewing ? (
                    <div className="flex items-center gap-1 h-8">
                      {[0.5, 0.9, 1.15, 0.85, 0.45].map((f, idx) => (
                        <span
                          key={idx}
                          className="w-1.5 rounded-full bg-white kyro-wave-bar"
                          style={{
                            height: `${Math.round(12 + f * 16)}px`,
                            animationDelay: `${idx * 0.12}s`,
                            animationDuration: '0.6s',
                          }}
                        />
                      ))}
                    </div>
                  ) : (
                    <span className="text-xl font-bold tracking-tight drop-shadow-sm">
                      {initials}
                    </span>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => goToIndex(activeIndex + 1)}
                disabled={filteredVoices.length <= 1}
                title="Next voice"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-[#FFFFFF] hover:bg-[#F4EFEA] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] transition-colors cursor-pointer disabled:opacity-30 shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Voice Name, Meta & Description */}
            <div className="text-center mt-1 px-3 space-y-1">
              <h3 className="text-lg font-bold text-[#18181B] dark:text-[#ECECEC]">
                {displayName}
              </h3>
              <div className="text-[11px] font-medium text-[#8E887F]">
                {getVoiceMetaLabel(currentVoice)}
              </div>
              <p className="text-xs text-[#71717A] dark:text-[#A3A3A3] min-h-[30px] leading-relaxed max-w-xs mx-auto">
                {currentVoice.description || 'Natural conversational voice for Kyro.'}
              </p>
            </div>

            {/* Replay / Stop Pill Button */}
            <button
              type="button"
              onClick={handleManualToggle}
              className={`mt-2.5 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                isPreviewing
                  ? 'bg-[#FFFFFF] text-[#18181B] border-[#D6CEC2] dark:bg-[#2A2A2A] dark:text-[#ECECEC] dark:border-[#3E3E3E]'
                  : 'bg-[#FFFFFF] hover:bg-[#F4EFEA] text-[#3F3F46] border-[#EAE4DB] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] dark:text-[#ECECEC] dark:border-[#2E2E2E]'
              }`}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Loading...</span>
                </>
              ) : isPreviewing ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  <span>Replay demo</span>
                </>
              )}
            </button>

            {/* Fallback / Error Notice */}
            {previewNotice && (
              <div className="mt-3 w-full px-3 py-2 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[11px] text-[#B45309] dark:text-[#FBBF24] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{previewNotice}</span>
              </div>
            )}

            {/* Pagination Dots */}
            <div className="flex items-center justify-center gap-1.5 my-4 flex-wrap max-w-[260px]">
              {filteredVoices.map((v, idx) => {
                const active = idx === activeIndex;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => goToIndex(idx)}
                    title={getVoiceDisplayName(v.name)}
                    aria-label={`Select ${getVoiceDisplayName(v.name)}`}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      active
                        ? 'w-5 bg-[#18181B] dark:bg-[#ECECEC]'
                        : 'w-1.5 bg-[#D6CEC2] hover:bg-[#A1A1AA] dark:bg-[#3A3A3A] dark:hover:bg-[#6E6E6E]'
                    }`}
                  />
                );
              })}
            </div>

            {/* Primary Action Button */}
            <button
              type="button"
              onClick={() => {
                onSelectEngine?.(activeEngine);
                onSelectVoice(currentVoice.id);
                stopPreview();
                onClose();
              }}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] transition-colors cursor-pointer"
            >
              {isAlreadySelected ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#F59E0B] dark:text-[#D97706]" />
                  <span>Using {displayName}</span>
                </>
              ) : (
                <span>Use {displayName}</span>
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
