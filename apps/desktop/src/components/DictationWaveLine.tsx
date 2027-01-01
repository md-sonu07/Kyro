import React, { useEffect, useRef, useState } from 'react';

interface DictationWaveLineProps {
  isListening: boolean;
  isFinalizing: boolean;
  audioLevelRef: React.MutableRefObject<number>;
  isSpeechDetectedRef: React.MutableRefObject<boolean>;
}

const WIDTH = 128;
const HEIGHT = 24;
const MID_Y = HEIGHT / 2;
const SAMPLES = 48;

function buildWavePath(
  phase: number,
  amp: number,
  freq: number,
  secondaryFreq: number,
  secondaryWeight: number
): string {
  if (amp < 0.08) {
    return `M 0 ${MID_Y} L ${WIDTH} ${MID_Y}`;
  }
  let d = '';
  for (let i = 0; i <= SAMPLES; i += 1) {
    const t = i / SAMPLES;
    const x = (t * WIDTH).toFixed(1);
    const window = Math.sin(Math.PI * t);
    const harmonic =
      Math.sin(phase + t * Math.PI * 2 * freq) * (1 - secondaryWeight) +
      Math.sin(phase * 1.45 - t * Math.PI * 2 * secondaryFreq) * secondaryWeight;
    const y = (MID_Y + harmonic * amp * window).toFixed(2);
    d += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
  }
  return d;
}

export const DictationWaveLine: React.FC<DictationWaveLineProps> = ({
  isListening,
  isFinalizing,
  audioLevelRef,
  isSpeechDetectedRef,
}) => {
  const primaryRef = useRef<SVGPathElement | null>(null);
  const echoRef = useRef<SVGPathElement | null>(null);
  const [speechActive, setSpeechActive] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let phase = 0;
    let amp = 0;
    let lastActive = false;
    let lastFrameAt = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.008, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      const level = Math.min(1, Math.max(0, audioLevelRef.current));
      const speaking = isListening && isSpeechDetectedRef.current;

      if (speaking !== lastActive) {
        lastActive = speaking;
        setSpeechActive(speaking);
      }

      const targetAmp = speaking
        ? 3.5 + level * 7.5
        : isFinalizing
          ? 1.8
          : 0;

      const smooth = targetAmp > amp ? 0.28 : 0.14;
      amp += (targetAmp - amp) * smooth;
      phase += dt * (speaking ? 11 + level * 7 : isFinalizing ? 6 : 3);

      primaryRef.current?.setAttribute(
        'd',
        buildWavePath(phase, amp, 2.8, 5.2, 0.28)
      );
      echoRef.current?.setAttribute(
        'd',
        buildWavePath(phase - 0.9, amp * 0.68, 2.3, 4.1, 0.22)
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isListening, isFinalizing, audioLevelRef, isSpeechDetectedRef]);

  const colorClass = speechActive
    ? 'text-[#18181B] dark:text-[#ECECEC]'
    : 'text-[#8E887F] dark:text-[#7A7A7A]';

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className={`w-[128px] h-6 overflow-visible shrink-0 transition-colors duration-150 ${colorClass}`}
      aria-hidden="true"
    >
      <path
        ref={echoRef}
        d={`M 0 ${MID_Y} L ${WIDTH} ${MID_Y}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.28"
      />
      <path
        ref={primaryRef}
        d={`M 0 ${MID_Y} L ${WIDTH} ${MID_Y}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
