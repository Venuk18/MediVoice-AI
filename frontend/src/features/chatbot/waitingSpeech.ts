import type { SupportedLanguage, VoiceLanguagePreference } from '../../types/api';

export function resolveWaitingLanguage(
  selectedLanguage: VoiceLanguagePreference,
  detectedTurnLang: SupportedLanguage | null
): SupportedLanguage {
  if (selectedLanguage !== 'auto') {
    return selectedLanguage;
  }
  return detectedTurnLang || 'en';
}

export const SPOKEN_WAITING_MESSAGES: Record<SupportedLanguage, string> = {
  en: 'Please wait while I process your request.',
  te: 'దయచేసి వేచి ఉండండి. మీ అభ్యర్థనను పరిశీలిస్తున్నాను.',
  hi: 'कृपया प्रतीक्षा करें। मैं आपकी बात समझकर प्रक्रिया कर रहा हूँ।',
  ta: 'தயவுசெய்து காத்திருக்கவும். உங்கள் கோரிக்கையை செயல்படுத்துகிறேன்.',
  kn: 'ದಯವಿಟ್ಟು ಕಾಯಿರಿ. ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಪ್ರಕ್ರಿಯೆಗೊಳಿಸುತ್ತಿದ್ದೇನೆ.',
};

export const WAITING_AUDIO_DELAY_MS = 450;

export interface WaitingAudioPlayer {
  play: () => Promise<void>;
  pause: () => void;
  muted: boolean;
  onended?: ((ev: any) => unknown) | null;
  onerror?: ((ev: any) => unknown) | null;
}

export interface WaitingAudioControllerDeps {
  synthesize: (text: string, language: SupportedLanguage) => Promise<Blob>;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
  createPlayer?: (url: string) => WaitingAudioPlayer;
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  log?: (turnId: string, event: string, details?: Record<string, unknown>) => void;
}

/**
 * Coordinates audio-only spoken waiting feedback during voice processing.
 * Guarantees:
 * - Never writes to chat timeline, transcripts, or conversation turns.
 * - Caches synthesized waiting blobs per language to avoid repeated TTS calls.
 * - Delays playback briefly so fast responses do not trigger overlapping speech.
 * - Plays at most once per turn and stops immediately when the real response arrives.
 * - Respects speaker mute / session-active state and never blocks on TTS failure.
 */
export class WaitingAudioController {
  private readonly blobCache = new Map<SupportedLanguage, Blob>();
  private readonly urlCache = new Map<SupportedLanguage, string>();
  private readonly inflightSyntheses = new Map<SupportedLanguage, Promise<Blob>>();
  private readonly playedTurns = new Set<string>();
  private readonly cancelledTurns = new Set<string>();
  private rateLimitedUntil = 0;
  private activeTurnId: string | null = null;
  private delayTimerId: number | null = null;
  private activePlayer: WaitingAudioPlayer | null = null;

  private readonly synthesize: (text: string, language: SupportedLanguage) => Promise<Blob>;
  private readonly createObjectUrl: (blob: Blob) => string;
  private readonly revokeObjectUrl: (url: string) => void;
  private readonly createPlayer: (url: string) => WaitingAudioPlayer;
  private readonly delayMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => number;
  private readonly clearTimer: (id: number) => void;
  private readonly log: (turnId: string, event: string, details?: Record<string, unknown>) => void;

  constructor(deps: WaitingAudioControllerDeps) {
    this.synthesize = deps.synthesize;
    this.createObjectUrl = deps.createObjectUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeObjectUrl = deps.revokeObjectUrl ?? ((url) => URL.revokeObjectURL(url));
    this.createPlayer =
      deps.createPlayer ??
      ((url) => {
        const audio = new Audio(url);
        return audio;
      });
    this.delayMs = deps.delayMs ?? WAITING_AUDIO_DELAY_MS;
    this.setTimer = deps.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((id) => window.clearTimeout(id));
    this.log =
      deps.log ??
      ((turnId, event, details) => {
        if (details) {
          console.debug(`[WaitingAudio][turnId=${turnId}] ${event}`, details);
        } else {
          console.debug(`[WaitingAudio][turnId=${turnId}] ${event}`);
        }
      });
  }

  getCachedLanguages(): SupportedLanguage[] {
    return Array.from(this.blobCache.keys());
  }

  beginTurn(
    turnId: string,
    language: SupportedLanguage,
    canPlay: () => boolean
  ): void {
    this.log(turnId || 'unknown', 'beginTurn called', { language });
    if (!turnId || this.playedTurns.has(turnId) || this.cancelledTurns.has(turnId)) {
      this.log(turnId || 'unknown', 'beginTurn skipped', {
        alreadyPlayed: this.playedTurns.has(turnId),
        alreadyCancelled: this.cancelledTurns.has(turnId),
      });
      return;
    }

    // Stop any leftover waiting audio from a previous turn
    this.stopCurrentPlayback();
    this.activeTurnId = turnId;

    const text = SPOKEN_WAITING_MESSAGES[language] || SPOKEN_WAITING_MESSAGES.en;

    const triggerPlayback = async () => {
      this.log(turnId, 'timer fired', {
        language,
        activeTurnId: this.activeTurnId,
        cancelled: this.cancelledTurns.has(turnId),
        canPlay: canPlay(),
      });
      if (
        this.activeTurnId !== turnId ||
        this.cancelledTurns.has(turnId) ||
        this.playedTurns.has(turnId) ||
        !canPlay()
      ) {
        return;
      }

      this.playedTurns.add(turnId);

      try {
        let blob = this.blobCache.get(language);
        if (!blob) {
          if (Date.now() < this.rateLimitedUntil) {
            this.log(turnId, 'waiting TTS skipped during 429 cooldown', { language });
            return;
          }
          this.log(turnId, 'TTS request started', { language });
          let inflight = this.inflightSyntheses.get(language);
          if (!inflight) {
            inflight = this.synthesize(text, language);
            this.inflightSyntheses.set(language, inflight);
          }
          try {
            blob = await inflight;
          } finally {
            this.inflightSyntheses.delete(language);
          }
          this.blobCache.set(language, blob);
          this.log(turnId, 'TTS request completed', { language, bytes: blob.size, cached: false });
        } else {
          this.log(turnId, 'TTS request completed', { language, bytes: blob.size, cached: true });
        }

        // Re-check after async synthesis: if response already arrived or muted, abort
        if (
          this.activeTurnId !== turnId ||
          this.cancelledTurns.has(turnId) ||
          !canPlay()
        ) {
          this.log(turnId, 'playback aborted after synthesis', {
            activeTurnId: this.activeTurnId,
            cancelled: this.cancelledTurns.has(turnId),
            canPlay: canPlay(),
          });
          return;
        }

        let url = this.urlCache.get(language);
        if (!url) {
          url = this.createObjectUrl(blob);
          this.urlCache.set(language, url);
        }

        const player = this.createPlayer(url);
        player.muted = !canPlay();
        player.onended = () => {
          this.log(turnId, 'playback ended');
          if (this.activePlayer === player) {
            this.activePlayer = null;
          }
        };
        player.onerror = (err) => {
          this.log(turnId, 'playback failed', { error: String(err ?? 'audio error') });
          if (this.activePlayer === player) {
            this.activePlayer = null;
          }
        };
        this.activePlayer = player;
        this.log(turnId, 'audio playback started', { language });
        await player.play();
      } catch (err) {
        if (typeof err === 'object' && err !== null && (err as { status?: number }).status === 429) {
          // Back off waiting audio for 15s so main assistant response TTS gets priority
          this.rateLimitedUntil = Date.now() + 15_000;
        }
        // Log failure for diagnostics while ensuring real assistant response is never blocked
        this.log(turnId, 'playback failed', { error: err instanceof Error ? err.message : String(err) });
      }
    };

    if (this.delayMs <= 0) {
      this.log(turnId, 'waiting timer scheduled', { delayMs: 0, language });
      void triggerPlayback();
    } else {
      this.delayTimerId = this.setTimer(() => {
        this.delayTimerId = null;
        void triggerPlayback();
      }, this.delayMs);
      this.log(turnId, 'waiting timer scheduled', { delayMs: this.delayMs, language });
    }
  }

  stopTurn(turnId: string): void {
    this.log(turnId || 'unknown', 'stopTurn called', { activeTurnId: this.activeTurnId });
    if (turnId) {
      this.cancelledTurns.add(turnId);
    }
    if (this.activeTurnId === turnId) {
      this.stopCurrentPlayback();
    }
  }

  setMuted(muted: boolean): void {
    if (this.activePlayer) {
      this.activePlayer.muted = muted;
      if (muted) {
        this.stopCurrentPlayback();
      }
    }
  }

  stopAll(): void {
    if (this.activeTurnId) {
      this.cancelledTurns.add(this.activeTurnId);
    }
    this.stopCurrentPlayback();
  }

  dispose(): void {
    this.log(this.activeTurnId || 'lifecycle', 'controller disposed');
    this.stopAll();
    for (const url of this.urlCache.values()) {
      try {
        this.revokeObjectUrl(url);
      } catch {
        // ignore
      }
    }
    this.urlCache.clear();
    this.blobCache.clear();
    this.playedTurns.clear();
    this.cancelledTurns.clear();
  }

  private stopCurrentPlayback(): void {
    if (this.delayTimerId !== null) {
      this.clearTimer(this.delayTimerId);
      this.delayTimerId = null;
    }
    if (this.activePlayer) {
      try {
        this.activePlayer.pause();
      } catch {
        // ignore
      }
      this.activePlayer = null;
    }
    this.activeTurnId = null;
  }
}
