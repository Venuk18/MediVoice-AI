export const VAD_CALIBRATION_FRAMES = 24;
export const VAD_MIN_THRESHOLD = 0.024;
export const VAD_MAX_THRESHOLD = 0.055;
export const VAD_NOISE_MULTIPLIER = 2.0;
export const VAD_MAX_SPEECH_SECONDS = 15;

/**
 * Computes a robust speech-onset RMS threshold from calibration frames using the
 * 25th-percentile (lower-quartile) sample so early patient speech or residual
 * speaker echo during the initial ~400ms window does not inflate the noise floor.
 */
export function computeCalibratedSpeechThreshold(samples: readonly number[]): number {
  if (!samples || samples.length === 0) {
    return 0.032;
  }
  const sorted = [...samples].filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return 0.032;
  }
  const q25Index = Math.floor(sorted.length * 0.25);
  const baseline = sorted[Math.min(q25Index, sorted.length - 1)];
  return Math.min(VAD_MAX_THRESHOLD, Math.max(VAD_MIN_THRESHOLD, baseline * VAD_NOISE_MULTIPLIER));
}

/**
 * Enforces the max recording duration only after actual speech has been detected,
 * preventing false "no speech detected" interruptions during intentional silence.
 */
export function shouldAutoSubmitOnMaxDuration(
  elapsedSeconds: number,
  hasSpoken: boolean,
  maxSeconds = VAD_MAX_SPEECH_SECONDS
): boolean {
  return hasSpoken && elapsedSeconds >= maxSeconds;
}
