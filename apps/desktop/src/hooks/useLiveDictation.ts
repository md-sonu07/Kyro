import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyChatDictationState, transcribeAudio } from '../services/api';
import { encodeMonoWav } from '../utils/audioWav';

interface UseLiveDictationOptions {
  getCurrentText: () => string;
  onTextChange: (nextText: string) => void;
  onFocusInput?: () => void;
}

interface StopDictationOptions {
  discard?: boolean;
}

const LIVE_TICK_MS = 500;
const RMS_POLL_MS = 40;
const SPEECH_RMS_THRESHOLD = 0.009;
const SPEECH_HOLD_MS = 260;
const SILENCE_COMMIT_MS = 1350;
const MIN_SEGMENT_COMMIT_MS = 3200;
const MAX_SEGMENT_AGE_MS = 14000;
const MIN_BLOB_BYTES = 500;

function joinTextParts(...parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
}

function chooseMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
    return 'audio/webm;codecs=opus';
  }
  if (MediaRecorder.isTypeSupported('audio/webm')) {
    return 'audio/webm';
  }
  return '';
}

export function useLiveDictation({
  getCurrentText,
  onTextChange,
  onFocusInput,
}: UseLiveDictationOptions) {
  const [isListening, setIsListening] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const audioLevelRef = useRef(0);
  const isSpeechDetectedRef = useRef(false);

  const mountedRef = useRef(true);
  const isListeningRef = useRef(false);
  const dictationLockHeldRef = useRef(false);
  const sessionTokenRef = useRef(0);
  const segmentIdRef = useRef(0);

  const baseTextRef = useRef('');
  const committedSegmentsRef = useRef<string[]>([]);
  const livePartialRef = useRef('');

  const streamRef = useRef<MediaStream | null>(null);
  const mimeTypeRef = useRef('audio/webm');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const segmentChunksRef = useRef<BlobPart[]>([]);
  const usePcmRef = useRef(false);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(48000);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const segmentStartedAtRef = useRef(0);
  const segmentHasSpeechRef = useRef(false);
  const hasNewSpeechSinceLastPartialRef = useRef(false);
  const lastSpeechAtRef = useRef(0);
  const rotatingRef = useRef(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rmsDataRef = useRef<Uint8Array | null>(null);
  const rmsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const liveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const partialInFlightRef = useRef(false);
  const partialAbortRef = useRef<AbortController | null>(null);

  const getCurrentTextRef = useRef(getCurrentText);
  const onTextChangeRef = useRef(onTextChange);
  const onFocusInputRef = useRef(onFocusInput);

  useEffect(() => {
    getCurrentTextRef.current = getCurrentText;
    onTextChangeRef.current = onTextChange;
    onFocusInputRef.current = onFocusInput;
  }, [getCurrentText, onTextChange, onFocusInput]);

  const setDictationLock = useCallback((active: boolean) => {
    if (dictationLockHeldRef.current === active) return;
    dictationLockHeldRef.current = active;
    notifyChatDictationState(active);
  }, []);

  const composeText = useCallback((): string => {
    return joinTextParts(
      baseTextRef.current,
      ...committedSegmentsRef.current,
      livePartialRef.current
    );
  }, []);

  const clearTimers = useCallback(() => {
    if (rmsTimerRef.current) {
      clearInterval(rmsTimerRef.current);
      rmsTimerRef.current = null;
    }
    if (liveTimerRef.current) {
      clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
  }, []);

  const closeAudioAnalysis = useCallback(() => {
    if (scriptNodeRef.current) {
      try {
        scriptNodeRef.current.disconnect();
      } catch {}
      scriptNodeRef.current.onaudioprocess = null;
      scriptNodeRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {}
      silentGainRef.current = null;
    }
    usePcmRef.current = false;
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      analyserRef.current = null;
      rmsDataRef.current = null;
      ctx.close().catch(() => {});
    }
    audioLevelRef.current = 0;
    isSpeechDetectedRef.current = false;
  }, []);

  const stopStreamTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      streamRef.current = null;
    }
  }, []);

  const stopRecorderAndGetBlob = useCallback(async (recorder: MediaRecorder | null, chunksRef: BlobPart[]): Promise<Blob> => {
    const mimeType = mimeTypeRef.current || 'audio/webm';
    if (!recorder || recorder.state === 'inactive') {
      return new Blob(chunksRef, { type: mimeType });
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const prevOnStop = recorder.onstop;
      recorder.onstop = (ev) => {
        if (typeof prevOnStop === 'function') {
          try {
            prevOnStop.call(recorder, ev);
          } catch {}
        }
        done();
      };
      const timer = setTimeout(done, 600);
      try {
        recorder.stop();
      } catch {
        clearTimeout(timer);
        done();
      }
    });
    return new Blob(chunksRef, { type: mimeType });
  }, []);

  const startNewRecorderOnStream = useCallback((stream: MediaStream) => {
    const chosen = mimeTypeRef.current;
    const options: MediaRecorderOptions = chosen ? { mimeType: chosen } : {};
    const recorder = new MediaRecorder(stream, options);
    const localChunks: BlobPart[] = [];
    segmentChunksRef.current = localChunks;
    segmentStartedAtRef.current = Date.now();
    segmentHasSpeechRef.current = false;
    hasNewSpeechSinceLastPartialRef.current = false;
    livePartialRef.current = '';
    segmentIdRef.current += 1;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        localChunks.push(e.data);
      }
    };

    recorder.start(250);
    recorderRef.current = recorder;
    return { recorder, localChunks };
  }, []);

  const runFinalSegmentPass = useCallback(
    async (
      blob: Blob,
      sessionToken: number,
      slotIndex: number,
      fallbackText: string
    ) => {
      if (blob.size < MIN_BLOB_BYTES) return;
      try {
        const res = await transcribeAudio(blob, undefined, 'auto', {
          mode: 'live_multilingual',
          isPartial: false,
          timeoutMs: 12000,
        });
        if (!mountedRef.current || sessionTokenRef.current !== sessionToken) return;
        const clean = (res.text || '').trim();
        if (clean) {
          committedSegmentsRef.current[slotIndex] = clean;
          onTextChangeRef.current(composeText());
        } else if (fallbackText) {
          committedSegmentsRef.current[slotIndex] = fallbackText;
          onTextChangeRef.current(composeText());
        }
      } catch {
        // Keep existing partial text in slot so already-typed words are never erased
      }
    },
    [composeText]
  );

  const rotateSegment = useCallback(async (sessionToken: number) => {
    if (rotatingRef.current || !isListeningRef.current || !streamRef.current) return;
    if (sessionTokenRef.current !== sessionToken) return;

    rotatingRef.current = true;
    const partialFallback = livePartialRef.current.trim();
    const slotIndex = committedSegmentsRef.current.length;
    committedSegmentsRef.current.push(partialFallback);

    partialAbortRef.current?.abort();
    partialAbortRef.current = null;
    partialInFlightRef.current = false;

    try {
      if (usePcmRef.current) {
        const closedPcm = pcmChunksRef.current;
        pcmChunksRef.current = [];
        segmentStartedAtRef.current = Date.now();
        segmentHasSpeechRef.current = false;
        hasNewSpeechSinceLastPartialRef.current = false;
        livePartialRef.current = '';
        segmentIdRef.current += 1;
        const closedBlob =
          closedPcm.length > 0 ? encodeMonoWav(closedPcm, sampleRateRef.current) : new Blob([], { type: 'audio/wav' });
        void runFinalSegmentPass(closedBlob, sessionToken, slotIndex, partialFallback);
        return;
      }

      const oldRecorder = recorderRef.current;
      const oldChunks = segmentChunksRef.current;
      const closedBlob = await stopRecorderAndGetBlob(oldRecorder, oldChunks);
      if (
        isListeningRef.current &&
        sessionTokenRef.current === sessionToken &&
        streamRef.current
      ) {
        startNewRecorderOnStream(streamRef.current);
      }
      void runFinalSegmentPass(closedBlob, sessionToken, slotIndex, partialFallback);
    } finally {
      rotatingRef.current = false;
    }
  }, [runFinalSegmentPass, startNewRecorderOnStream, stopRecorderAndGetBlob]);

  const stopListening = useCallback(
    async ({ discard = false }: StopDictationOptions = {}) => {
      const wasListening = isListeningRef.current;
      if (!wasListening) {
        if (discard) {
          sessionTokenRef.current += 1;
        }
        return;
      }

      const activeToken = sessionTokenRef.current;
      isListeningRef.current = false;
      if (mountedRef.current) setIsListening(false);

      const usingPcm = usePcmRef.current;
      const finalPcmChunks = usingPcm ? pcmChunksRef.current : [];
      pcmChunksRef.current = [];
      const activeSampleRate = sampleRateRef.current;

      clearTimers();
      closeAudioAnalysis();

      partialAbortRef.current?.abort();
      partialAbortRef.current = null;
      partialInFlightRef.current = false;

      const activeRecorder = recorderRef.current;
      const activeChunks = segmentChunksRef.current;
      const hadSpeechInSegment = segmentHasSpeechRef.current;
      const fallbackPartial = livePartialRef.current.trim();
      recorderRef.current = null;
      audioLevelRef.current = 0;
      isSpeechDetectedRef.current = false;

      if (discard) {
        sessionTokenRef.current += 1;
        try {
          if (activeRecorder && activeRecorder.state !== 'inactive') {
            activeRecorder.stop();
          }
        } catch {}
        stopStreamTracks();
        setDictationLock(false);
        if (mountedRef.current) {
          setIsFinalizing(false);
          setMicError(null);
        }
        return;
      }

      const finalBlob = usingPcm
        ? finalPcmChunks.length > 0
          ? encodeMonoWav(finalPcmChunks, activeSampleRate)
          : new Blob([], { type: 'audio/wav' })
        : await stopRecorderAndGetBlob(activeRecorder, activeChunks);
      stopStreamTracks();
      setDictationLock(false);

      if (!mountedRef.current || sessionTokenRef.current !== activeToken) return;

      if (hadSpeechInSegment && finalBlob.size >= MIN_BLOB_BYTES) {
        if (mountedRef.current) setIsFinalizing(true);
        try {
          const res = await transcribeAudio(finalBlob, undefined, 'auto', {
            mode: 'live_multilingual',
            isPartial: false,
            timeoutMs: 12000,
          });
          if (!mountedRef.current || sessionTokenRef.current !== activeToken) return;
          const clean = (res.text || '').trim();
          if (clean) {
            livePartialRef.current = clean;
            onTextChangeRef.current(composeText());
          } else if (fallbackPartial) {
            livePartialRef.current = fallbackPartial;
            onTextChangeRef.current(composeText());
          }
        } catch {
          if (fallbackPartial && mountedRef.current && sessionTokenRef.current === activeToken) {
            livePartialRef.current = fallbackPartial;
            onTextChangeRef.current(composeText());
          }
        } finally {
          if (mountedRef.current && sessionTokenRef.current === activeToken) {
            setIsFinalizing(false);
          }
        }
      }

      if (!mountedRef.current || sessionTokenRef.current !== activeToken) return;

      onFocusInputRef.current?.();
    },
    [clearTimers, closeAudioAnalysis, composeText, setDictationLock, stopRecorderAndGetBlob, stopStreamTracks]
  );

  const startListening = useCallback(async () => {
    if (isListeningRef.current || isFinalizing) return;
    setMicError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone not available.');
      return;
    }

    setDictationLock(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        setDictationLock(false);
        return;
      }

      const token = sessionTokenRef.current + 1;
      sessionTokenRef.current = token;
      baseTextRef.current = getCurrentTextRef.current().trim();
      committedSegmentsRef.current = [];
      livePartialRef.current = '';
      audioLevelRef.current = 0;
      isSpeechDetectedRef.current = false;
      rotatingRef.current = false;
      partialInFlightRef.current = false;
      lastSpeechAtRef.current = 0;

      mimeTypeRef.current = chooseMimeType();
      streamRef.current = stream;

      // Audio energy analyzer + direct 16kHz PCM capture (bypasses MediaRecorder + backend ffmpeg)
      let pcmActive = false;
      pcmChunksRef.current = [];
      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          analyserRef.current = analyser;
          sampleRateRef.current = ctx.sampleRate || 48000;
          rmsDataRef.current = new Uint8Array(analyser.fftSize);

          if (typeof ctx.createScriptProcessor === 'function') {
            const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
            const silentGain = ctx.createGain();
            silentGain.gain.value = 0;
            scriptNode.onaudioprocess = (event) => {
              if (!isListeningRef.current || sessionTokenRef.current !== token) return;
              const input = event.inputBuffer.getChannelData(0);
              const copy = new Float32Array(input.length);
              copy.set(input);
              pcmChunksRef.current.push(copy);
            };
            source.connect(scriptNode);
            scriptNode.connect(silentGain);
            silentGain.connect(ctx.destination);
            scriptNodeRef.current = scriptNode;
            silentGainRef.current = silentGain;
            pcmActive = true;
          }
        }
      } catch {
        // Fallback smoothly to MediaRecorder if Web Audio API is unavailable
      }

      usePcmRef.current = pcmActive;
      if (pcmActive) {
        segmentStartedAtRef.current = Date.now();
        segmentHasSpeechRef.current = false;
        hasNewSpeechSinceLastPartialRef.current = false;
        livePartialRef.current = '';
        segmentIdRef.current += 1;
      } else {
        startNewRecorderOnStream(stream);
      }
      isListeningRef.current = true;
      setIsListening(true);
      onFocusInputRef.current?.();

      rmsTimerRef.current = setInterval(() => {
        if (!isListeningRef.current || sessionTokenRef.current !== token) return;
        const analyser = analyserRef.current;
        const data = rmsDataRef.current;
        if (!analyser || !data) {
          segmentHasSpeechRef.current = true;
          hasNewSpeechSinceLastPartialRef.current = true;
          audioLevelRef.current = 0.25;
          isSpeechDetectedRef.current = true;
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const nowMs = Date.now();
        audioLevelRef.current = Math.min(1, rms * 11);
        if (rms >= SPEECH_RMS_THRESHOLD) {
          lastSpeechAtRef.current = nowMs;
          segmentHasSpeechRef.current = true;
          hasNewSpeechSinceLastPartialRef.current = true;
          isSpeechDetectedRef.current = true;
        } else {
          isSpeechDetectedRef.current =
            lastSpeechAtRef.current > 0 && nowMs - lastSpeechAtRef.current < SPEECH_HOLD_MS;
        }
      }, RMS_POLL_MS);

      liveTimerRef.current = setInterval(() => {
        if (!isListeningRef.current || sessionTokenRef.current !== token || rotatingRef.current) {
          return;
        }

        const now = Date.now();
        const segAge = now - segmentStartedAtRef.current;
        const silenceMs = now - lastSpeechAtRef.current;

        // Rolling segment commit on natural pause or max segment length
        if (
          segmentHasSpeechRef.current &&
          ((segAge >= MIN_SEGMENT_COMMIT_MS && silenceMs >= SILENCE_COMMIT_MS) ||
            segAge >= MAX_SEGMENT_AGE_MS)
        ) {
          void rotateSegment(token);
          return;
        }

        // Live preview transcription pass
        if (
          !segmentHasSpeechRef.current ||
          !hasNewSpeechSinceLastPartialRef.current ||
          partialInFlightRef.current
        ) {
          return;
        }

        const cumulativeBlob = usePcmRef.current
          ? pcmChunksRef.current.length > 0
            ? encodeMonoWav(pcmChunksRef.current, sampleRateRef.current)
            : new Blob([], { type: 'audio/wav' })
          : new Blob(segmentChunksRef.current, { type: mimeTypeRef.current || 'audio/webm' });
        if (cumulativeBlob.size < MIN_BLOB_BYTES) return;

        hasNewSpeechSinceLastPartialRef.current = false;
        partialInFlightRef.current = true;
        const segId = segmentIdRef.current;
        const controller = new AbortController();
        partialAbortRef.current = controller;

        void transcribeAudio(cumulativeBlob, undefined, 'auto', {
          mode: 'live_multilingual',
          isPartial: true,
          signal: controller.signal,
          timeoutMs: 6500,
        })
          .then((res) => {
            if (
              !mountedRef.current ||
              !isListeningRef.current ||
              sessionTokenRef.current !== token ||
              segmentIdRef.current !== segId
            ) {
              return;
            }
            const clean = (res.text || '').trim();
            if (clean) {
              livePartialRef.current = clean;
              onTextChangeRef.current(composeText());
            }
          })
          .finally(() => {
            if (partialAbortRef.current === controller) {
              partialAbortRef.current = null;
              partialInFlightRef.current = false;
            }
          });
      }, LIVE_TICK_MS);
    } catch {
      clearTimers();
      closeAudioAnalysis();
      stopStreamTracks();
      setDictationLock(false);
      isListeningRef.current = false;
      if (mountedRef.current) {
        setIsListening(false);
        setMicError('Microphone permission denied.');
      }
    }
  }, [
    clearTimers,
    closeAudioAnalysis,
    composeText,
    isFinalizing,
    rotateSegment,
    setDictationLock,
    startNewRecorderOnStream,
    stopStreamTracks,
  ]);

  const toggleListening = useCallback(() => {
    if (isListeningRef.current) {
      void stopListening();
    } else {
      void startListening();
    }
  }, [startListening, stopListening]);

  const clearMicError = useCallback(() => setMicError(null), []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionTokenRef.current += 1;
      isListeningRef.current = false;
      clearTimers();
      partialAbortRef.current?.abort();
      closeAudioAnalysis();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      stopStreamTracks();
      setDictationLock(false);
    };
  }, [clearTimers, closeAudioAnalysis, setDictationLock, stopStreamTracks]);

  return {
    isListening,
    isFinalizing,
    micError,
    clearMicError,
    audioLevelRef,
    isSpeechDetectedRef,
    toggleListening,
    stopListening,
  };
}

export default useLiveDictation;
