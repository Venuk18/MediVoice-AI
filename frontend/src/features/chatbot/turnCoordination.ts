export interface EpochSnapshot {
  sessionEpoch: number;
  turnEpoch: number;
}

/**
 * Tracks session and turn epochs so stale asynchronous voice responses
 * cannot overwrite state or start playback after a newer turn or user action.
 */
export class TurnEpochGuard {
  private sessionEpoch = 0;
  private turnEpoch = 0;

  advanceSession(): number {
    this.sessionEpoch += 1;
    this.turnEpoch += 1;
    return this.sessionEpoch;
  }

  advanceTurn(): number {
    this.turnEpoch += 1;
    return this.turnEpoch;
  }

  capture(): EpochSnapshot {
    return {
      sessionEpoch: this.sessionEpoch,
      turnEpoch: this.turnEpoch,
    };
  }

  isCurrent(snapshot: EpochSnapshot): boolean {
    return (
      snapshot.sessionEpoch === this.sessionEpoch &&
      snapshot.turnEpoch === this.turnEpoch
    );
  }
}

/**
 * Ensures at most one listening-restart timer is pending at any time.
 */
export class RestartTimerManager {
  private timerId: number | null = null;
  private readonly setTimer: (fn: () => void, ms: number) => number;
  private readonly clearTimer: (id: number) => void;

  constructor(
    setTimer: (fn: () => void, ms: number) => number = (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id: number) => void = (id) => window.clearTimeout(id)
  ) {
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
  }

  hasPending(): boolean {
    return this.timerId !== null;
  }

  schedule(fn: () => void, delayMs: number): void {
    this.clear();
    this.timerId = this.setTimer(() => {
      this.timerId = null;
      fn();
    }, delayMs);
  }

  clear(): void {
    if (this.timerId !== null) {
      this.clearTimer(this.timerId);
      this.timerId = null;
    }
  }
}

export interface ManagedAudioElement {
  play: () => Promise<void>;
  pause: () => void;
  muted: boolean;
  onplay?: ((ev: any) => unknown) | null;
  onended?: ((ev: any) => unknown) | null;
  onerror?: ((ev: any) => unknown) | null;
}

/**
 * Manages active assistant audio playback so external pauses or replacements
 * always resolve the playback Promise, clean up listeners, and never fire
 * completion callbacks for deliberately cancelled audio.
 */
export class PlaybackLifecycle {
  private activeAudio: ManagedAudioElement | null = null;
  private cancelCurrentResolver: (() => void) | null = null;

  interrupt(): void {
    const audioToStop = this.activeAudio;
    const resolveSuperseded = this.cancelCurrentResolver;
    this.activeAudio = null;
    this.cancelCurrentResolver = null;

    if (audioToStop) {
      audioToStop.onplay = null;
      audioToStop.onended = null;
      audioToStop.onerror = null;
      try {
        audioToStop.pause();
      } catch {
        // ignore
      }
    }
    if (resolveSuperseded) {
      resolveSuperseded();
    }
  }

  setMuted(muted: boolean): void {
    if (this.activeAudio) {
      this.activeAudio.muted = muted;
    }
  }

  play(
    createAudio: () => ManagedAudioElement,
    callbacks: {
      onPlay?: () => void;
      onEnded?: () => void;
      onError?: (err?: unknown) => void;
      onFinally?: () => void;
    } = {}
  ): Promise<void> {
    this.interrupt();

    return new Promise((resolve) => {
      let settled = false;
      let audio: ManagedAudioElement;

      const cleanup = () => {
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        this.cancelCurrentResolver = null;
        if (audio) {
          audio.onplay = null;
          audio.onended = null;
          audio.onerror = null;
        }
      };

      const finish = (runOnEnded: boolean) => {
        if (settled) return;
        settled = true;
        cleanup();
        callbacks.onFinally?.();
        if (runOnEnded) {
          callbacks.onEnded?.();
        }
        resolve();
      };

      try {
        audio = createAudio();
        this.activeAudio = audio;
        this.cancelCurrentResolver = () => {
          finish(false);
        };

        audio.onplay = () => {
          if (!settled) {
            callbacks.onPlay?.();
          }
        };

        audio.onended = () => {
          finish(true);
        };

        audio.onerror = (ev) => {
          callbacks.onError?.(ev);
          finish(true);
        };

        audio.play().catch((playErr) => {
          callbacks.onError?.(playErr);
          finish(true);
        });
      } catch (err) {
        callbacks.onError?.(err);
        callbacks.onFinally?.();
        callbacks.onEnded?.();
        resolve();
      }
    });
  }
}
