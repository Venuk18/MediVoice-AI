import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VAD_MIN_THRESHOLD,
  VAD_MAX_THRESHOLD,
  computeCalibratedSpeechThreshold,
  shouldAutoSubmitOnMaxDuration,
} from '../src/features/chatbot/vadHelpers.ts';

test('VAD: ambient noise without speech stays below calibrated threshold', () => {
  const quietAmbient = Array.from({ length: 24 }, () => 0.008);
  const threshold = computeCalibratedSpeechThreshold(quietAmbient);
  assert.equal(threshold, VAD_MIN_THRESHOLD);
  assert.ok(0.010 < threshold, 'Quiet ambient RMS must not trigger speech detection');
});

test('VAD: speech immediately after listening activation does not inflate threshold', () => {
  // First 7 frames quiet ambient (0.008), remaining 17 frames early patient speech (0.075)
  const mixedSamples = [
    ...Array.from({ length: 7 }, () => 0.008),
    ...Array.from({ length: 17 }, () => 0.075),
  ];
  const threshold = computeCalibratedSpeechThreshold(mixedSamples);
  assert.equal(threshold, VAD_MIN_THRESHOLD);
  assert.ok(0.035 > threshold, 'Normal/soft speech after early onset must still be detected');
});

test('VAD: normal-volume and softer speech exceed calibrated threshold', () => {
  const roomAmbient = Array.from({ length: 24 }, () => 0.012);
  const threshold = computeCalibratedSpeechThreshold(roomAmbient);
  assert.equal(threshold, VAD_MIN_THRESHOLD);
  assert.ok(0.030 > threshold, 'Softer speech (0.030) should be detected');
  assert.ok(0.055 > threshold, 'Normal speech (0.055) should be detected');
});

test('VAD: noisy room calibration is bounded at VAD_MAX_THRESHOLD', () => {
  const loudNoise = Array.from({ length: 24 }, () => 0.050);
  const threshold = computeCalibratedSpeechThreshold(loudNoise);
  assert.equal(threshold, VAD_MAX_THRESHOLD);
});

test('VAD: silence exceeding 15 seconds does not auto-submit', () => {
  assert.equal(shouldAutoSubmitOnMaxDuration(15, false), false);
  assert.equal(shouldAutoSubmitOnMaxDuration(25, false), false);
});

test('VAD: speech continuing to 15 seconds triggers max-duration auto-submit', () => {
  assert.equal(shouldAutoSubmitOnMaxDuration(14, true), false);
  assert.equal(shouldAutoSubmitOnMaxDuration(15, true), true);
});
