import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPOKEN_WAITING_MESSAGES,
  WaitingAudioController,
  resolveWaitingLanguage,
} from '../src/features/chatbot/waitingSpeech.ts';

test('WaitingAudio: plays localized waiting message after delay and caches per language', async () => {
  const synthCalls = [];
  const playCalls = [];
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {
      scheduledFn = null;
    },
    synthesize: async (text, lang) => {
      synthCalls.push({ text, lang });
      return new Blob(['wav'], { type: 'audio/wav' });
    },
    createObjectUrl: (_blob) => `blob:mock-${synthCalls.length}`,
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        playCalls.push(url);
      },
      pause: () => {},
    }),
  });

  controller.beginTurn('turn-1', 'te', () => true);
  assert.equal(synthCalls.length, 0);
  assert.ok(scheduledFn);

  await scheduledFn();
  await Promise.resolve();

  assert.equal(synthCalls.length, 1);
  assert.equal(synthCalls[0].lang, 'te');
  assert.equal(synthCalls[0].text, SPOKEN_WAITING_MESSAGES.te);
  assert.equal(playCalls.length, 1);

  // Second turn in same language reuses cached blob without calling synthesize again
  controller.beginTurn('turn-2', 'te', () => true);
  await scheduledFn();
  await Promise.resolve();
  assert.equal(synthCalls.length, 1);
  assert.equal(playCalls.length, 2);
});

test('WaitingAudio: fast response cancels timer before playback (no overlap)', async () => {
  const synthCalls = [];
  let cleared = false;
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      scheduledFn = fn;
      return 99;
    },
    clearTimer: () => {
      cleared = true;
      scheduledFn = null;
    },
    synthesize: async (text, lang) => {
      synthCalls.push({ text, lang });
      return new Blob(['wav']);
    },
    createObjectUrl: () => 'blob:mock',
    revokeObjectUrl: () => {},
    createPlayer: () => ({ muted: false, play: async () => {}, pause: () => {} }),
  });

  controller.beginTurn('turn-fast', 'en', () => true);
  controller.stopTurn('turn-fast');

  assert.equal(cleared, true);
  assert.equal(scheduledFn, null);
  assert.equal(synthCalls.length, 0);
});

test('WaitingAudio: stops active waiting playback when real response arrives', async () => {
  let paused = false;
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {},
    synthesize: async () => new Blob(['wav']),
    createObjectUrl: () => 'blob:mock',
    revokeObjectUrl: () => {},
    createPlayer: () => ({
      muted: false,
      play: async () => {},
      pause: () => {
        paused = true;
      },
    }),
  });

  controller.beginTurn('turn-active', 'hi', () => true);
  await scheduledFn();
  await Promise.resolve();

  controller.stopTurn('turn-active');
  assert.equal(paused, true);
});

test('WaitingAudio: respects mute state and prevents duplicate playback per turn', async () => {
  const playCalls = [];
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 0,
    synthesize: async () => new Blob(['wav']),
    createObjectUrl: () => 'blob:mock',
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        playCalls.push(url);
      },
      pause: () => {},
    }),
    setTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {},
  });

  // Muted speaker skips playback
  controller.beginTurn('turn-muted', 'ta', () => false);
  await Promise.resolve();
  assert.equal(playCalls.length, 0);

  // Duplicate turnId does not play twice
  controller.beginTurn('turn-once', 'kn', () => true);
  await Promise.resolve();
  controller.beginTurn('turn-once', 'kn', () => true);
  await Promise.resolve();
  assert.equal(playCalls.length, 1);
});

test('WaitingAudio: TTS failure does not throw or break voice turn', async () => {
  const controller = new WaitingAudioController({
    delayMs: 0,
    synthesize: async () => {
      throw new Error('TTS unavailable');
    },
    createObjectUrl: () => 'blob:mock',
    revokeObjectUrl: () => {},
    createPlayer: () => ({ muted: false, play: async () => {}, pause: () => {} }),
  });

  assert.doesNotThrow(() => {
    controller.beginTurn('turn-err', 'en', () => true);
  });
  await Promise.resolve();
});

test('resolveWaitingLanguage: respects explicit language, uses detected language in auto mode, and defaults turn 1 auto to en', () => {
  assert.equal(resolveWaitingLanguage('te', null), 'te');
  assert.equal(resolveWaitingLanguage('hi', 'en'), 'hi');
  assert.equal(resolveWaitingLanguage('ta', null), 'ta');
  assert.equal(resolveWaitingLanguage('kn', null), 'kn');
  assert.equal(resolveWaitingLanguage('en', null), 'en');
  assert.equal(resolveWaitingLanguage('auto', null), 'en');
  assert.equal(resolveWaitingLanguage('auto', 'te'), 'te');
  assert.equal(resolveWaitingLanguage('auto', 'kn'), 'kn');
});

test('WaitingAudio: plays exact localized phrase for all 5 supported languages', async () => {
  const langs = ['en', 'te', 'hi', 'ta', 'kn'];
  for (const lang of langs) {
    const synthCalls = [];
    let scheduledFn = null;
    const controller = new WaitingAudioController({
      delayMs: 450,
      setTimer: (fn) => {
        scheduledFn = fn;
        return 1;
      },
      clearTimer: () => {},
      synthesize: async (text, l) => {
        synthCalls.push({ text, lang: l });
        return new Blob(['wav'], { type: 'audio/wav' });
      },
      createObjectUrl: () => `blob:${lang}`,
      revokeObjectUrl: () => {},
      createPlayer: () => ({ muted: false, play: async () => {}, pause: () => {} }),
    });
    controller.beginTurn(`turn-${lang}`, lang, () => true);
    await scheduledFn();
    await Promise.resolve();
    assert.equal(synthCalls.length, 1);
    assert.equal(synthCalls[0].lang, lang);
    assert.equal(synthCalls[0].text, SPOKEN_WAITING_MESSAGES[lang]);
  }
});

test('WaitingAudio: does not play if response arrives while async synthesis is in flight', async () => {
  let played = false;
  let resolveSynth;
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {},
    synthesize: () =>
      new Promise((resolve) => {
        resolveSynth = resolve;
      }),
    createObjectUrl: () => 'blob:inflight',
    revokeObjectUrl: () => {},
    createPlayer: () => ({
      muted: false,
      play: async () => {
        played = true;
      },
      pause: () => {},
    }),
  });

  controller.beginTurn('turn-inflight', 'en', () => true);
  const triggerPromise = scheduledFn();
  // Real response arrives before synthesize() resolves
  controller.stopTurn('turn-inflight');
  resolveSynth(new Blob(['wav']));
  await triggerPromise;
  assert.equal(played, false);
});

test('WaitingAudio: setMuted(true) stops active playback and dispose() revokes cached URLs', async () => {
  let paused = false;
  const revoked = [];
  let scheduledFn = null;

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {},
    synthesize: async () => new Blob(['wav']),
    createObjectUrl: () => 'blob:cached-te',
    revokeObjectUrl: (url) => revoked.push(url),
    createPlayer: () => ({
      muted: false,
      play: async () => {},
      pause: () => {
        paused = true;
      },
    }),
  });

  controller.beginTurn('turn-mute-dispose', 'te', () => true);
  await scheduledFn();
  await Promise.resolve();

  controller.setMuted(true);
  assert.equal(paused, true);

  controller.dispose();
  assert.deepEqual(revoked, ['blob:cached-te']);
  assert.deepEqual(controller.getCachedLanguages(), []);
});

test('WaitingAudio: 3 consecutive turns English -> English -> English reuse cache and play all 3 turns', async () => {
  const synthCalls = [];
  const playCalls = [];
  const timers = [];

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
    synthesize: async (text, lang) => {
      synthCalls.push({ text, lang });
      return new Blob(['wav'], { type: 'audio/wav' });
    },
    createObjectUrl: () => 'blob:en',
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        playCalls.push(url);
      },
      pause: () => {},
    }),
    log: () => {},
  });

  for (let i = 1; i <= 3; i++) {
    const turnId = `en-turn-${i}`;
    const lang = resolveWaitingLanguage('auto', i === 1 ? null : 'en');
    controller.beginTurn(turnId, lang, () => true);
    await timers[timers.length - 1]();
    await Promise.resolve();
    controller.stopTurn(turnId);
  }

  assert.equal(synthCalls.length, 1);
  assert.equal(playCalls.length, 3);
});

test('WaitingAudio: 3 consecutive turns Telugu -> Telugu -> Telugu reuse cache and play all 3 turns', async () => {
  const synthCalls = [];
  const playCalls = [];
  const timers = [];

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
    synthesize: async (text, lang) => {
      synthCalls.push({ text, lang });
      return new Blob(['wav'], { type: 'audio/wav' });
    },
    createObjectUrl: () => 'blob:te',
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        playCalls.push(url);
      },
      pause: () => {},
    }),
    log: () => {},
  });

  for (let i = 1; i <= 3; i++) {
    const turnId = `te-turn-${i}`;
    const lang = resolveWaitingLanguage('te', 'te');
    controller.beginTurn(turnId, lang, () => true);
    await timers[timers.length - 1]();
    await Promise.resolve();
    controller.stopTurn(turnId);
  }

  assert.equal(synthCalls.length, 1);
  assert.equal(synthCalls[0].lang, 'te');
  assert.equal(playCalls.length, 3);
});

test('WaitingAudio: 3 consecutive turns English -> Telugu -> Hindi switch waiting language dynamically', async () => {
  const synthCalls = [];
  const playCalls = [];
  const timers = [];

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
    synthesize: async (text, lang) => {
      synthCalls.push({ text, lang });
      return new Blob(['wav'], { type: 'audio/wav' });
    },
    createObjectUrl: () => `blob:${synthCalls.length}`,
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        playCalls.push(url);
      },
      pause: () => {},
    }),
    log: () => {},
  });

  // Turn 1: auto with no prior detected language -> en
  const lang1 = resolveWaitingLanguage('auto', null);
  controller.beginTurn('switch-1', lang1, () => true);
  await timers[timers.length - 1]();
  await Promise.resolve();
  controller.stopTurn('switch-1');

  // Turn 2: backend detected Telugu on Turn 1 -> te
  const lang2 = resolveWaitingLanguage('auto', 'te');
  controller.beginTurn('switch-2', lang2, () => true);
  await timers[timers.length - 1]();
  await Promise.resolve();
  controller.stopTurn('switch-2');

  // Turn 3: backend detected Hindi on Turn 2 -> hi
  const lang3 = resolveWaitingLanguage('auto', 'hi');
  controller.beginTurn('switch-3', lang3, () => true);
  await timers[timers.length - 1]();
  await Promise.resolve();
  controller.stopTurn('switch-3');

  assert.deepEqual(
    synthCalls.map((c) => c.lang),
    ['en', 'te', 'hi']
  );
  assert.equal(playCalls.length, 3);
});

test('WaitingAudio: playback failure on turn 1 does not block successful turn 2', async () => {
  let attempt = 0;
  const playCalls = [];
  const loggedEvents = [];
  const timers = [];

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
    synthesize: async () => new Blob(['wav'], { type: 'audio/wav' }),
    createObjectUrl: () => 'blob:en',
    revokeObjectUrl: () => {},
    createPlayer: (url) => ({
      muted: false,
      play: async () => {
        attempt++;
        if (attempt === 1) {
          throw new Error('NotAllowedError: play() failed');
        }
        playCalls.push(url);
      },
      pause: () => {},
    }),
    log: (turnId, event, details) => {
      loggedEvents.push({ turnId, event, details });
    },
  });

  // Turn 1 fails playback and logs failure
  controller.beginTurn('fail-1', 'en', () => true);
  await timers[0]();
  await Promise.resolve();
  controller.stopTurn('fail-1');

  assert.ok(
    loggedEvents.some((e) => e.turnId === 'fail-1' && e.event === 'playback failed')
  );

  // Turn 2 succeeds cleanly
  controller.beginTurn('ok-2', 'en', () => true);
  await timers[1]();
  await Promise.resolve();
  controller.stopTurn('ok-2');

  assert.equal(playCalls.length, 1);
});

test('WaitingAudio: 429 rate-limit triggers cooldown so waiting TTS backs off for main response', async () => {
  let synthCalls = 0;
  const timers = [];

  const controller = new WaitingAudioController({
    delayMs: 450,
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {},
    synthesize: async () => {
      synthCalls++;
      const err = new Error('429 Too Many Requests');
      err.status = 429;
      throw err;
    },
    createObjectUrl: () => 'blob:en',
    revokeObjectUrl: () => {},
    createPlayer: () => ({ muted: false, play: async () => {}, pause: () => {} }),
    log: () => {},
  });

  controller.beginTurn('rl-1', 'en', () => true);
  await timers[0]();
  controller.stopTurn('rl-1');
  assert.equal(synthCalls, 1);

  // Immediately following turn during cooldown skips waiting TTS
  controller.beginTurn('rl-2', 'en', () => true);
  await timers[1]();
  controller.stopTurn('rl-2');
  assert.equal(synthCalls, 1);
});
