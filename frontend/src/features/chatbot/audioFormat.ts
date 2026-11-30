/**
 * Browser audio format selection and PCM16 WAV conversion helpers.
 * Ensures Chrome WebM/Opus recordings are genuinely decoded and re-encoded
 * as 16kHz mono PCM16 WAV before uploading, avoiding server-side FFmpeg.
 */

const PROVIDER_NATIVE_MIME_TYPES = [
  'audio/wav',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
] as const;

const FALLBACK_RECORDING_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
] as const;

export function selectPreferredRecordingMimeType(
  isTypeSupported: (mimeType: string) => boolean
): string {
  for (const candidate of PROVIDER_NATIVE_MIME_TYPES) {
    if (isTypeSupported(candidate)) {
      return candidate;
    }
  }
  for (const candidate of FALLBACK_RECORDING_MIME_TYPES) {
    if (isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

export function isProviderSupportedAudioMime(mimeType: string | undefined | null): boolean {
  const lower = (mimeType || '').toLowerCase();
  if (!lower || lower.includes('webm')) {
    return false;
  }
  return (
    lower.includes('wav') ||
    lower.includes('ogg') ||
    lower.includes('mp4') ||
    lower.includes('m4a') ||
    lower.includes('aac') ||
    lower.includes('flac') ||
    lower.includes('mpeg') ||
    lower.includes('mp3')
  );
}

export function getVoiceUploadFilename(mimeType: string | undefined | null): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('ogg')) return 'patient_recording.ogg';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'patient_recording.m4a';
  if (lower.includes('aac')) return 'patient_recording.aac';
  if (lower.includes('flac')) return 'patient_recording.flac';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'patient_recording.mp3';
  if (lower.includes('webm')) return 'patient_recording.webm';
  return 'patient_recording.wav';
}

export function encodePcm16MonoWav(
  monoSamples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = 16000
): ArrayBuffer {
  const safeSrcRate = sourceSampleRate > 0 ? sourceSampleRate : targetSampleRate;
  let resampled: Float32Array;
  if (safeSrcRate === targetSampleRate) {
    resampled = monoSamples;
  } else {
    const outLength = Math.max(1, Math.round((monoSamples.length * targetSampleRate) / safeSrcRate));
    resampled = new Float32Array(outLength);
    const ratio = safeSrcRate / targetSampleRate;
    for (let i = 0; i < outLength; i++) {
      const srcPos = i * ratio;
      const idx = Math.floor(srcPos);
      const frac = srcPos - idx;
      const s0 = monoSamples[idx] ?? 0;
      const s1 = monoSamples[Math.min(idx + 1, monoSamples.length - 1)] ?? s0;
      resampled[i] = s0 + (s1 - s0) * frac;
    }
  }

  const dataByteLength = resampled.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i++) {
    const clamped = Math.max(-1, Math.min(1, resampled[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export async function ensureSupportedVoiceBlob(audioBlob: Blob): Promise<Blob> {
  if (isProviderSupportedAudioMime(audioBlob.type)) {
    return audioBlob;
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    throw new Error('Audio conversion is unavailable in this browser.');
  }

  const ctx = new AudioCtx();
  try {
    const rawBuffer = await audioBlob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(rawBuffer);
    const numChannels = Math.max(1, decoded.numberOfChannels);
    const length = decoded.length;
    const mono = new Float32Array(length);
    for (let ch = 0; ch < numChannels; ch++) {
      const channelData = decoded.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += channelData[i] / numChannels;
      }
    }
    const wavBuffer = encodePcm16MonoWav(mono, decoded.sampleRate, 16000);
    return new Blob([wavBuffer], { type: 'audio/wav' });
  } finally {
    try {
      await ctx.close();
    } catch {
      // ignore close errors
    }
  }
}
