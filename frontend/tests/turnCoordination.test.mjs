import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TurnEpochGuard,
  RestartTimerManager,
  PlaybackLifecycle,
} from '../src/features/chatbot/turnCoordination.ts';

test('TurnEpochGuard: old async turn is invalidated after a newer turn or session change', () => {
  const guard = new TurnEpochGuard();
  const turn1 = guard.capture();
  assert.equal(guard.isCurrent(turn1), true);

  guard.advanceTurn();
  const turn2 = guard.capture();
  assert.equal(guard.isCurrent(turn1), false);
  assert.equal(guard.isCurrent(turn2), true);

  guard.advanceSession();
  assert.equal(guard.isCurrent(turn2), false);
});

test('RestartTimerManager: scheduling a new timer or clearing cancels any prior timer', () => {
  const scheduled = new Map();
  let nextId = 1;
  const cancelledIds = [];

  const mgr = new RestartTimerManager(
    (fn) => {
      const id = nextId++;
      scheduled.set(id, fn);
      return id;
    },
    (id) => {
      cancelledIds.push(id);
      scheduled.delete(id);
    }
  );

  let ranFirst = false;
  let ranSecond = false;
  mgr.schedule(() => {
    ranFirst = true;
  }, 200);
  mgr.schedule(() => {
    ranSecond = true;
  }, 200);

  assert.deepEqual(cancelledIds, [1]);
  assert.equal(mgr.hasPending(), true);

  // Cancel before firing (e.g. card action or End Call)
  mgr.clear();
  assert.deepEqual(cancelledIds, [1, 2]);
  assert.equal(mgr.hasPending(), false);
  assert.equal(ranFirst, false);
  assert.equal(ranSecond, false);
});

test('PlaybackLifecycle: interrupted playback resolves Promise without firing onEnded', async () => {
  const playback = new PlaybackLifecycle();
  let endedCount = 0;
  let paused = false;

  const p1 = playback.play(
    () => ({
      muted: false,
      play: async () => {},
      pause: () => {
        paused = true;
      },
    }),
    {
      onEnded: () => {
        endedCount += 1;
      },
    }
  );

  playback.interrupt();
  await p1;

  assert.equal(paused, true);
  assert.equal(endedCount, 0);
});

test('PlaybackLifecycle: replacing audio resolves prior Promise and completes new audio normally', async () => {
  const playback = new PlaybackLifecycle();
  let ended1 = 0;
  let ended2 = 0;
  let secondAudio;

  const p1 = playback.play(
    () => ({
      muted: false,
      play: async () => {},
      pause: () => {},
    }),
    {
      onEnded: () => {
        ended1 += 1;
      },
    }
  );

  const p2 = playback.play(
    () => {
      secondAudio = {
        muted: false,
        play: async () => {},
        pause: () => {},
      };
      return secondAudio;
    },
    {
      onEnded: () => {
        ended2 += 1;
      },
    }
  );

  await p1;
  assert.equal(ended1, 0);

  secondAudio.onended?.();
  await p2;
  assert.equal(ended2, 1);
});

test('TurnEpochGuard + PlaybackLifecycle: multiple consecutive turns complete cleanly', async () => {
  const guard = new TurnEpochGuard();
  const playback = new PlaybackLifecycle();
  const completedTurns = [];

  for (let i = 1; i <= 5; i++) {
    guard.advanceTurn();
    const snap = guard.capture();
    let audioRef;
    const p = playback.play(
      () => {
        audioRef = { muted: false, play: async () => {}, pause: () => {} };
        return audioRef;
      },
      {
        onEnded: () => {
          if (guard.isCurrent(snap)) {
            completedTurns.push(i);
          }
        },
      }
    );
    audioRef.onended?.();
    await p;
  }

  assert.deepEqual(completedTurns, [1, 2, 3, 4, 5]);
});

test('429 recovery: stale session epoch prevents delayed restart callback from restarting listening', () => {
  const guard = new TurnEpochGuard();
  const scheduled = [];
  const mgr = new RestartTimerManager(
    (fn, ms) => {
      const id = scheduled.length + 1;
      scheduled.push({ id, fn, ms, cleared: false });
      return id;
    },
    (id) => {
      const item = scheduled.find((entry) => entry.id === id);
      if (item) item.cleared = true;
    }
  );

  let isSessionActive = true;
  let restarted = 0;
  const capturedEpoch = guard.capture();

  // Simulate 429 recovery scheduling a 2500ms restart
  mgr.schedule(() => {
    if (isSessionActive && guard.isCurrent(capturedEpoch)) {
      restarted += 1;
    }
  }, 2500);

  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 2500);

  // User ends call or starts a new turn before the 2500ms timer fires
  guard.advanceSession();
  isSessionActive = false;
  scheduled[0].fn();
  assert.equal(restarted, 0);

  // When session remains active and epoch is current, restart runs
  const activeEpoch = guard.capture();
  isSessionActive = true;
  mgr.schedule(() => {
    if (isSessionActive && guard.isCurrent(activeEpoch)) {
      restarted += 1;
    }
  }, 2500);
  scheduled[1].fn();
  assert.equal(restarted, 1);
});

test('MediVoiceVoicePanel: 429 recovery branch and cleanup recorder suppression are wired', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const panelSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/features/chatbot/MediVoiceVoicePanel.tsx'),
    'utf8'
  );

  assert.match(panelSource, /rateLimited:\s*'Please wait a moment and speak again\.'/);
  assert.match(panelSource, /err instanceof ApiError && err\.status === 429/);
  assert.match(panelSource, /rateLimited\);\s*setVoiceState\('listening'\);\s*restartTimerRef\.current\?\.schedule/);
  assert.match(panelSource, /if \(mediaRecorderRef\.current && mediaRecorderRef\.current\.state !== 'inactive'\)\s*\{\s*suppressRecorderSubmitRef\.current = true;/);
});

test('MediVoiceVoicePanel + Screens: unavailable voice provider & speech failure do not claim speaking', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const panelSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/features/chatbot/MediVoiceVoicePanel.tsx'),
    'utf8'
  );
  const startScreenSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/features/chatbot/VoiceStartScreen.tsx'),
    'utf8'
  );
  const convScreenSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/features/chatbot/VoiceConversationScreen.tsx'),
    'utf8'
  );

  assert.match(panelSource, /medivoiceApi\.getVoiceConfig\(\)/);
  assert.match(panelSource, /!cfg\.live_gnani_configured \|\| !cfg\.voice_enabled/);
  assert.match(panelSource, /setErrorKind\('provider_unavailable'\)/);
  assert.match(panelSource, /setErrorKind\('speech_failed'\)/);
  assert.match(panelSource, /setErrorKind\('transcription_failed'\)/);
  assert.match(startScreenSource, /voiceProviderUnavailable/);
  assert.match(convScreenSource, /Transcription Failed/);
  assert.match(convScreenSource, /Speech Generation Failed/);
  assert.match(convScreenSource, /Voice Provider Unavailable/);
});
