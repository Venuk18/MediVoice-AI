import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectPreferredRecordingMimeType,
  isProviderSupportedAudioMime,
  getVoiceUploadFilename,
  encodePcm16MonoWav,
} from '../src/features/chatbot/audioFormat.ts';

test('selectPreferredRecordingMimeType prefers provider-supported MIME types over webm', () => {
  assert.equal(
    selectPreferredRecordingMimeType((m) => m === 'audio/ogg;codecs=opus' || m === 'audio/webm;codecs=opus'),
    'audio/ogg;codecs=opus'
  );
  assert.equal(
    selectPreferredRecordingMimeType((m) => m === 'audio/mp4' || m === 'audio/webm;codecs=opus'),
    'audio/mp4'
  );
  assert.equal(
    selectPreferredRecordingMimeType((m) => m === 'audio/webm;codecs=opus'),
    'audio/webm;codecs=opus'
  );
  assert.equal(selectPreferredRecordingMimeType(() => false), '');
});

test('isProviderSupportedAudioMime accepts Gnani-supported formats and rejects webm', () => {
  assert.equal(isProviderSupportedAudioMime('audio/wav'), true);
  assert.equal(isProviderSupportedAudioMime('audio/ogg;codecs=opus'), true);
  assert.equal(isProviderSupportedAudioMime('audio/mp4'), true);
  assert.equal(isProviderSupportedAudioMime('audio/mpeg'), true);
  assert.equal(isProviderSupportedAudioMime('audio/flac'), true);
  assert.equal(isProviderSupportedAudioMime('audio/aac'), true);
  assert.equal(isProviderSupportedAudioMime('audio/webm;codecs=opus'), false);
  assert.equal(isProviderSupportedAudioMime(''), false);
});

test('getVoiceUploadFilename maps MIME types to matching extensions', () => {
  assert.equal(getVoiceUploadFilename('audio/wav'), 'patient_recording.wav');
  assert.equal(getVoiceUploadFilename('audio/ogg;codecs=opus'), 'patient_recording.ogg');
  assert.equal(getVoiceUploadFilename('audio/mp4'), 'patient_recording.m4a');
  assert.equal(getVoiceUploadFilename('audio/mpeg'), 'patient_recording.mp3');
  assert.equal(getVoiceUploadFilename('audio/flac'), 'patient_recording.flac');
  assert.equal(getVoiceUploadFilename('audio/aac'), 'patient_recording.aac');
  assert.equal(getVoiceUploadFilename('audio/webm;codecs=opus'), 'patient_recording.webm');
});

test('encodePcm16MonoWav produces a valid 16kHz mono RIFF WAVE payload', () => {
  const srcRate = 48000;
  const samples = new Float32Array(4800); // 100ms at 48kHz
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / srcRate) * 0.5;
  }
  const wav = encodePcm16MonoWav(samples, srcRate, 16000);
  const view = new DataView(wav);
  const ascii = (start, len) =>
    String.fromCharCode(...new Uint8Array(wav.slice(start, start + len)));

  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(ascii(12, 4), 'fmt ');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 16000); // 16kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(ascii(36, 4), 'data');
  // 100ms at 16kHz = 1600 samples * 2 bytes = 3200 bytes
  assert.equal(view.getUint32(40, true), 3200);
  assert.equal(wav.byteLength, 44 + 3200);
});
