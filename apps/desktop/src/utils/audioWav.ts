/**
 * Pure-TypeScript encoder: converts captured Float32 PCM chunks into a
 * 16kHz 16-bit mono RIFF/WAVE Blob so the backend can bypass ffmpeg completely.
 */
export function encodeMonoWav(chunks: Float32Array[], inputSampleRate: number): Blob {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(totalLen / ratio));

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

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
  view.setUint16(20, 1, true); // linear PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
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
