import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Play,
  Square,
  Loader2,
  Check,
  AlertTriangle,
} from 'lucide-react';
import { TTSVoiceInfo, synthesizeSpeechWithMeta, loadStoredSettings } from '../services/api';

interface VoicePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  voices: TTSVoiceInfo[];
  selectedVoiceId: string;
  onSelectVoice: (voiceId: string) => void;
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
  const offline = voice.provider === 'macos_say' || voice.provider === 'piper' ? ' · Offline' : '';
  return `${langLabel}${gender}${offline}`;
}

// Short self-introductions synthesize fast (~0.8-1.5s) and feel natural when browsing
function getPreviewSample(voice: TTSVoiceInfo): string {
  const shortName = getVoiceDisplayName(voice.name);
  const lang = (voice.language || '').toLowerCase();
  if (lang.startsWith('hi') && !lang.includes('multi')) {
    if (shortName.toLowerCase().includes('madhur')) return 'नमस्ते, मैं मधुर हूँ।';
    if (shortName.toLowerCase().includes('swara')) return 'नमस्ते, मैं स्वरा हूँ।';
    if (shortName.toLowerCase().includes('lekha')) return 'नमस्ते, मैं लेखा हूँ।';
    return 'नमस्ते, मैं कायरो हूँ।';
  }
  // Short Latin intro keeps Multilingual voices (Andrew/Ava) snappy instead of stalling on Devanagari
  return `Hi, I am ${shortName}.`;
}

function getCacheKey(voice: TTSVoiceInfo): string {
  return `${voice.id}::${voice.provider || 'auto'}`;
}

function fetchPreviewCached(voice: TTSVoiceInfo): Promise<CachedPreview | null> {
  const key = getCacheKey(voice);
  const cached = previewCache.get(key);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightCache.get(key);
  if (existing) return existing;

  const providerHint = voice.provider || loadStoredSettings()?.ttsProvider || 'auto';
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
        previewCache.set(key, entry);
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
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const requestTokenRef = useRef(0);
  const mountedRef = useRef(true);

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

      const key = getCacheKey(voice);
      if (!previewCache.has(key)) {
        setIsLoading(true);
      }

      const entry = await fetchPreviewCached(voice);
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
    [stopPreview]
  );

  // Track mount state
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPreview();
    };
  }, [stopPreview]);

  // Center on the selected voice when opening
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const idx = voices.findIndex((v) => v.id === selectedVoiceId);
      setActiveIndex(idx >= 0 ? idx : 0);
      setPreviewNotice(null);
    }
    if (!isOpen && wasOpenRef.current) {
      stopPreview();
      setPreviewNotice(null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, voices, selectedVoiceId, stopPreview]);

  // Auto-play active voice demo & silently pre-fetch previous/next voices for instant flipping
  const currentVoice = voices[activeIndex] || voices[0];
  useEffect(() => {
    if (!isOpen || !currentVoice) return;
    void playVoiceDemo(currentVoice);

    if (voices.length > 1) {
      const nextVoice = voices[(activeIndex + 1) % voices.length];
      const prevVoice = voices[(activeIndex - 1 + voices.length) % voices.length];
      if (nextVoice) void fetchPreviewCached(nextVoice);
      if (prevVoice && prevVoice.id !== nextVoice?.id) void fetchPreviewCached(prevVoice);
    }
  }, [isOpen, activeIndex, currentVoice, voices, playVoiceDemo]);

  const goToIndex = useCallback(
    (next: number) => {
      if (voices.length === 0) return;
      stopPreview();
      setPreviewNotice(null);
      const wrapped = ((next % voices.length) + voices.length) % voices.length;
      setActiveIndex(wrapped);
    },
    [voices.length, stopPreview]
  );

  // Keyboard navigation: Escape to close, Left/Right arrows to browse
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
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
  }, [isOpen, activeIndex, goToIndex, onClose, stopPreview]);

  if (!isOpen || !currentVoice) return null;

  const palette = getVoicePalette(currentVoice.id);
  const displayName = getVoiceDisplayName(currentVoice.name);
  const initials = getVoiceInitials(currentVoice.name);
  const isAlreadySelected = currentVoice.id === selectedVoiceId;

  const handleManualToggle = () => {
    if (isPreviewing || isLoading) {
      stopPreview();
    } else {
      void playVoiceDemo(currentVoice);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 font-sans"
      onClick={() => {
        stopPreview();
        onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[#FFFFFF] dark:bg-[#1C1C1C] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-2xl p-6 flex flex-col items-center relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="w-full flex items-center justify-between mb-4">
          <span className="text-xs font-semibold tracking-wide text-[#71717A] dark:text-[#A3A3A3]">
            Choose a voice
          </span>
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            title="Close"
            className="p-1.5 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Carousel Stage: Prev Arrow | Animated Voice Orb | Next Arrow */}
        <div className="w-full flex items-center justify-between my-2 px-1">
          <button
            type="button"
            onClick={() => goToIndex(activeIndex - 1)}
            disabled={voices.length <= 1}
            title="Previous voice"
            className="w-9 h-9 rounded-full flex items-center justify-center bg-[#FAF7F2] hover:bg-[#EFE9DF] dark:bg-[#262626] dark:hover:bg-[#333333] border border-[#EAE4DB] dark:border-[#333333] text-[#18181B] dark:text-[#ECECEC] transition-colors cursor-pointer disabled:opacity-30 shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {/* Animated Colored Voice Visual */}
          <div className="relative flex items-center justify-center w-44 h-44 select-none">
            <div
              className={`absolute w-36 h-36 rounded-full border-2 pointer-events-none ${palette.ring} ${
                isPreviewing ? 'kyro-ring-pulse-fast' : 'kyro-ring-pulse'
              }`}
            />
            {isPreviewing && (
              <div
                className={`absolute w-36 h-36 rounded-full border pointer-events-none ${palette.ring} kyro-ring-pulse-fast`}
                style={{ animationDelay: '0.675s' }}
              />
            )}

            <button
              type="button"
              onClick={handleManualToggle}
              title={isPreviewing ? 'Stop preview' : `Replay ${displayName}`}
              className={`relative w-28 h-28 rounded-full bg-gradient-to-br ${palette.bg} flex flex-col items-center justify-center text-white cursor-pointer transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] focus:outline-none`}
            >
              {isLoading ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : isPreviewing ? (
                <div className="flex items-center gap-1.5 h-9">
                  {[0.5, 0.9, 1.15, 0.85, 0.45].map((f, idx) => (
                    <span
                      key={idx}
                      className="w-1.5 rounded-full bg-white kyro-wave-bar"
                      style={{
                        height: `${Math.round(14 + f * 18)}px`,
                        animationDelay: `${idx * 0.12}s`,
                        animationDuration: '0.6s',
                      }}
                    />
                  ))}
                </div>
              ) : (
                <span className="text-2xl font-bold tracking-tight drop-shadow-sm">
                  {initials}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => goToIndex(activeIndex + 1)}
            disabled={voices.length <= 1}
            title="Next voice"
            className="w-9 h-9 rounded-full flex items-center justify-center bg-[#FAF7F2] hover:bg-[#EFE9DF] dark:bg-[#262626] dark:hover:bg-[#333333] border border-[#EAE4DB] dark:border-[#333333] text-[#18181B] dark:text-[#ECECEC] transition-colors cursor-pointer disabled:opacity-30 shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Voice Name, Meta & Description */}
        <div className="text-center mt-1 px-4 space-y-1.5">
          <h3 className="text-xl font-bold text-[#18181B] dark:text-[#ECECEC]">
            {displayName}
          </h3>
          <div className="text-[11px] font-medium text-[#D97706]">
            {getVoiceMetaLabel(currentVoice)}
          </div>
          <p className="text-xs text-[#71717A] dark:text-[#A3A3A3] min-h-[32px] leading-relaxed max-w-xs mx-auto">
            {currentVoice.description || 'Natural conversational voice for Cairo.'}
          </p>
        </div>

        {/* Replay / Stop Pill Button */}
        <button
          type="button"
          onClick={handleManualToggle}
          className={`mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
            isPreviewing
              ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-[#3A2E14] dark:text-[#FBBF24] dark:border-[#5C451C]'
              : 'bg-[#FAF7F2] hover:bg-[#EFE9DF] text-[#3F3F46] border-[#EAE4DB] dark:bg-[#262626] dark:hover:bg-[#333333] dark:text-[#ECECEC] dark:border-[#333333]'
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
          <div className="mt-3 w-full px-3 py-2 rounded-xl bg-[#FFFBEB] dark:bg-[#2A2418] border border-[#FDE68A] dark:border-[#4A3B1E] text-[11px] text-[#B45309] dark:text-[#FBBF24] flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{previewNotice}</span>
          </div>
        )}

        {/* Pagination Dots */}
        <div className="flex items-center justify-center gap-1.5 my-5 flex-wrap max-w-[260px]">
          {voices.map((v, idx) => {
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
                    : 'w-1.5 bg-[#D6CEC2] hover:bg-[#A1A1AA] dark:bg-[#3F3F46] dark:hover:bg-[#71717A]'
                }`}
              />
            );
          })}
        </div>

        {/* Primary Action Button */}
        <button
          type="button"
          onClick={() => {
            onSelectVoice(currentVoice.id);
            stopPreview();
            onClose();
          }}
          className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] transition-colors cursor-pointer"
        >
          {isAlreadySelected ? (
            <>
              <Check className="w-4 h-4 text-[#F59E0B] dark:text-[#D97706]" />
              <span>Using {displayName}</span>
            </>
          ) : (
            <span>Use {displayName}</span>
          )}
        </button>
      </div>
    </div>
  );
};
