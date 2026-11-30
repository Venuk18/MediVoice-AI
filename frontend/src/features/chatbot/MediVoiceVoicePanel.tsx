import React, { useEffect, useRef, useState, useCallback } from 'react';
import { medivoiceApi, ApiError } from '../../services/api';
import { shouldAutoPlayVoiceReply, shouldResumeVoiceMode } from './turnSpeech';
import { drawWaveformBars, drawIdleWaveform } from './waveformVisualizer';
import { WaitingAudioController, resolveWaitingLanguage } from './waitingSpeech';
import {
  VAD_CALIBRATION_FRAMES,
  computeCalibratedSpeechThreshold,
  shouldAutoSubmitOnMaxDuration,
} from './vadHelpers';
import {
  TurnEpochGuard,
  RestartTimerManager,
  PlaybackLifecycle,
} from './turnCoordination';
import {
  ensureSupportedVoiceBlob,
  selectPreferredRecordingMimeType,
} from './audioFormat';
import { VoiceStartScreen, MicPermissionReadiness } from './VoiceStartScreen';
import { VoiceConversationScreen, ActiveCallVoiceState, VoiceErrorKind } from './VoiceConversationScreen';
import { AppointmentReadbackCard } from './AppointmentReadbackCard';
import { BookingSuccessCard } from './BookingSuccessCard';
import {
  BookingDraftState,
  SupportedLanguage,
  VoiceLanguagePreference,
  VoiceToolExecutionResult,
} from '../../types/api';

export type VoiceState =
  | 'idle'
  | 'starting_conversation'
  | 'speaking_greeting'
  | 'listening'
  | 'processing_speech'
  | 'assistant_speaking'
  | 'permission_denied'
  | 'service_unavailable'
  | 'ended';

interface MediVoiceVoicePanelProps {
  sessionId: string;
  patientReference?: string | null;
  selectedLanguage: VoiceLanguagePreference;
  onLanguageChange: (lang: VoiceLanguagePreference) => void;
  onVoiceTurnSuccess: (result: {
    userTranscript: string;
    assistantReply: string;
    language: SupportedLanguage;
    draft?: BookingDraftState;
    toolCalls?: VoiceToolExecutionResult[];
    step?: string;
    requiresConfirmation?: boolean;
    audioBlob?: Blob;
    bookedAppointment?: Record<string, any>;
  }) => void;
  onGreetingSpoken?: (greetingText: string, lang: SupportedLanguage) => void;
  onClose?: () => void;
  isEmbedded?: boolean;
  hasExistingConversation?: boolean;
}

const VOICE_LANGUAGES: Array<{
  code: VoiceLanguagePreference;
  locale: string;
  name: string;
  native: string;
}> = [
  { code: 'auto', locale: 'auto', name: 'Auto Detect', native: 'Adaptive' },
  { code: 'en', locale: 'en-IN', name: 'English (India)', native: 'English' },
  { code: 'te', locale: 'te-IN', name: 'Telugu', native: 'తెలుగు' },
  { code: 'hi', locale: 'hi-IN', name: 'Hindi', native: 'हिन्दी' },
  { code: 'ta', locale: 'ta-IN', name: 'Tamil', native: 'தமிழ்' },
  { code: 'kn', locale: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ' },
];

const GREETINGS_BY_LANGUAGE: Record<SupportedLanguage, string> = {
  en: 'Welcome to Aarogya One Hospital! How can I help you today?',
  te: 'ఆరోగ్య వన్ హాస్పిటల్‌కు స్వాగతం! ఈరోజు నేను మీకు ఎలా సహాయపడగలను?',
  hi: 'आरोग्य वन अस्पताल में आपका स्वागत है! आज मैं आपकी क्या मदद कर सकता हूँ?',
  ta: 'ஆரோக்யா ஒன் மருத்துவமனைக்கு வரவேற்கிறோம்! இன்று நான் உங்களுக்கு எவ்வாறு உதவ முடியும்?',
  kn: 'ಆರೋಗ್ಯ ಒನ್ ಆಸ್ಪತ್ರೆಗೆ ಸುಸ್ವಾಗತ! ಇಂದು ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಹುದು?',
};

// Delayed waiting messages shown in assistantResponse area if backend response exceeds 3 seconds
const WAITING_MESSAGES_BY_LANGUAGE: Record<SupportedLanguage, string> = {
  en: 'Please wait',
  te: 'దయచేసి వేచి ఉండండి',
  hi: 'कृपया प्रतीक्षा करें',
  ta: 'தயவுசெய்து காத்திருக்கவும்',
  kn: 'ದಯವಿಟ್ಟು ಕಾಯಿರಿ',
};

// Client-side cache for synthesized hospital greetings by language (zero-latency replay and instant conversation start)
const GREETING_BLOB_CACHE = new Map<SupportedLanguage, Blob>();

export interface SessionMilestoneTimings {
  voiceActivation: number;
  micPermission?: number;
  ttsInitiation?: number;
  ttsResponse?: number;
  audioDownload?: number;
  playbackStart?: number;
  playbackEnd?: number;
  listeningActivated?: number;
}

export const LOCALIZED_VOICE_FEEDBACK: Record<
  SupportedLanguage,
  {
    silence: string;
    tooShort: string;
    unintelligible: string;
    sttUnavailable: string;
    timeout: string;
    rateLimited: string;
    providerUnavailable: string;
    speechFailed: string;
    genericError: string;
  }
> = {
  en: {
    silence: "I couldn't hear you. Please speak into your microphone.",
    tooShort: 'Speech was too brief. Please repeat your question.',
    unintelligible: "I couldn't clearly understand that. Could you please repeat?",
    sttUnavailable: 'Speech transcription failed. Please try again or use text chat.',
    timeout: 'Voice request timed out. Please try speaking again.',
    rateLimited: 'Please wait a moment and speak again.',
    providerUnavailable: 'Voice provider is not configured (GNANI_API_KEY missing). Please use text chat.',
    speechFailed: 'Speech generation failed. You can read the response below or continue speaking.',
    genericError: 'Hospital voice service temporarily unavailable. You can retry or use text chat.',
  },
  te: {
    silence: 'నాకు మీ స్వరం వినిపించలేదు. దయచేసి మైక్రోఫోన్‌లో మాట్లాడండి.',
    tooShort: 'మాట చాలా తక్కువగా ఉంది. దయచేసి మీ అభ్యర్థనను మళ్ళీ చెప్పండి.',
    unintelligible: 'నాకు స్పష్టంగా అర్థం కాలేదు. దయచేసి మరొకసారి చెప్పగలరా?',
    sttUnavailable: 'స్పీచ్ గుర్తింపు సేవ ప్రస్తుతం అందుబాటులో లేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.',
    timeout: 'వాయిస్ ప్రాసెసింగ్ సమయం మించిపోయింది. దయచేసి మళ్ళీ మాట్లాడండి.',
    rateLimited: 'దయచేసి ఒక్క క్షణం ఆగి మళ్ళీ మాట్లాడండి.',
    providerUnavailable: 'వాయిస్ ప్రొవైడర్ కాన్ఫిగర్ చేయబడలేదు (GNANI_API_KEY లేదు). దయచేసి టెక్స్ట్ చాట్ ఉపయోగించండి.',
    speechFailed: 'వాయిస్ ఆడియో రూపొందించడం విఫలమైంది. దయచేసి క్రింది సమాధానాన్ని చదవండి.',
    genericError: 'వాయిస్ సేవ తాత్కాలికంగా అందుబాటులో లేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.',
  },
  hi: {
    silence: 'मुझे आपकी आवाज़ सुनाई नहीं दी। कृपया माइक्रोफ़ोन में बोलें।',
    tooShort: 'ध्वनि बहुत संक्षिप्त थी। कृपया अपनी बात दोहराएं।',
    unintelligible: 'मैं ठीक से समझ नहीं पाया। क्या आप कृपया दोहरा सकते हैं?',
    sttUnavailable: 'ध्वनि पहचान सेवा अभी उपलब्ध नहीं है। कृपया पुनः प्रयास करें।',
    timeout: 'अनुरोध का समय समाप्त हो गया। कृपया पुनः बोलें।',
    rateLimited: 'कृपया एक क्षण प्रतीक्षा करें और फिर से बोलें।',
    providerUnavailable: 'वॉइस प्रदाता कॉन्फ़िगर नहीं है (GNANI_API_KEY अनुपस्थित)। कृपया टेक्स्ट चैट का उपयोग करें।',
    speechFailed: 'वॉइस ऑडियो जनरेट नहीं हो सका। कृपया नीचे दिया उत्तर पढ़ें।',
    genericError: 'वॉयस सेवा अस्थायी रूप से अनुपलब्ध है। कृपया पुनः प्रयास करें या चैट का उपयोग करें।',
  },
  ta: {
    silence: 'உங்கள் குரல் கேட்கவில்லை. தயவுசெய்து மைக்ரோஃபோனில் பேசவும்.',
    tooShort: 'குரல் மிகக் குறைவாக இருந்தது. தயவுசெய்து மீண்டும் கூறவும்.',
    unintelligible: 'எனக்கு தெளிவாக புரியவில்லை. தயவுசெய்து மீண்டும் கூற முடியுமா?',
    sttUnavailable: 'குரல் அறிதல் சேவை தற்போது கிடைக்கவில்லை. மீண்டும் முயற்சிக்கவும்.',
    timeout: 'கோரிக்கையின் நேரம் முடிந்தது. தயவுசெய்து மீண்டும் பேசவும்.',
    rateLimited: 'தயவுசெய்து ஒரு கணம் காத்திருந்து மீண்டும் பேசவும்.',
    providerUnavailable: 'குரல் சேவை கட்டமைக்கப்படவில்லை (GNANI_API_KEY இல்லை). உரை அரட்டையைப் பயன்படுத்தவும்.',
    speechFailed: 'குரல் ஆடியோ உருவாக்கம் தோல்வியடைந்தது. கீழே உள்ள பதிலைப் படிக்கவும்.',
    genericError: 'குரல் சேவை தற்காலிகமாக கிடைக்கவில்லை. மீண்டும் முயற்சிக்கவும் அல்லது தட்டச்சு செய்யவும்.',
  },
  kn: {
    silence: 'ನಿಮ್ಮ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮೈಕ್ರೊಫೋನ್‌ನಲ್ಲಿ ಮಾತನಾಡಿ.',
    tooShort: 'ಧ್ವನಿ ತುಂಬಾ ಕಡಿಮೆಯಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಹೇಳಿ.',
    unintelligible: 'ನನಗೆ ಸ್ಪಷ್ಟವಾಗಿ ಅರ್ಥವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಇನ್ನೊಮ್ಮೆ ಹೇಳಬಹುದೇ?',
    sttUnavailable: 'ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ಸೇವೆ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    timeout: 'ವಾಯ್ಸ್ ವಿನಂತಿ ಸಮಯ ಮೀರಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಮಾತನಾಡಿ.',
    rateLimited: 'ದಯವಿಟ್ಟು ಒಂದು ಕ್ಷಣ ಕಾಯಿರಿ ಮತ್ತು ಮತ್ತೆ ಮಾತನಾಡಿ.',
    providerUnavailable: 'ಧ್ವನಿ ಸೇವೆ ಕಾನ್ಫಿಗರ್ ಆಗಿಲ್ಲ (GNANI_API_KEY ಇಲ್ಲ). ದಯವಿಟ್ಟು ಟೆಕ್ಸ್ಟ್ ಚಾಟ್ ಬಳಸಿ.',
    speechFailed: 'ಧ್ವನಿ ಆಡಿಯೋ ರಚಿಸಲು ವಿಫಲವಾಗಿದೆ. ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಉತ್ತರವನ್ನು ಓದಿ.',
    genericError: 'ವಾಯ್ಸ್ ಸೇವೆ ತಾತ್ಕಾಲಿಕವಾಗಿ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  },
};

function base64ToBlob(base64: string, mimeType = 'audio/wav'): Blob {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function logVoiceDiagnostic(correlationId: string, stage: string, durationMs: number) {
  try {
    if (window.localStorage.getItem('medivoice.voiceDiagnostics') === 'true') {
      console.info('[MediVoice latency]', { correlationId, stage, durationMs: Math.round(durationMs * 100) / 100 });
    }
  } catch {
    // Diagnostics remain off when browser storage is unavailable.
  }
}

function logVoiceEvent(correlationId: string, event: string, details?: Record<string, any>) {
  try {
    console.info(`[MediVoice VoiceTurn] [${correlationId}] ${event}`, details || {});
  } catch {
    // Diagnostics remain silent on error.
  }
}

const CALL_WAVEFORM_OPTIONS = {
  barCount: 11,
  barWidth: 5,
  barGap: 5,
  activeColor: '#F5B041',
  idleColor: 'rgba(245, 176, 65, 0.5)',
  glowBlur: 10,
};

const LOCALE_BY_LANGUAGE: Record<SupportedLanguage, string> = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
};

function formatCallDateTime(dtStr?: string | null, lang: SupportedLanguage = 'en'): string {
  if (!dtStr) return '';
  try {
    const dt = new Date(dtStr);
    if (Number.isNaN(dt.getTime())) return dtStr;
    const locale = LOCALE_BY_LANGUAGE[lang] || 'en-IN';
    return dt.toLocaleString(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dtStr;
  }
}

export const MediVoiceVoicePanel: React.FC<MediVoiceVoicePanelProps> = ({
  sessionId,
  patientReference,
  selectedLanguage,
  onLanguageChange,
  onVoiceTurnSuccess,
  onGreetingSpoken,
  onClose,
  isEmbedded = false,
  hasExistingConversation = false,
}) => {
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [recordingDuration, setRecordingDuration] = useState<number>(0);
  const [callElapsedSeconds, setCallElapsedSeconds] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recognizedTranscript, setRecognizedTranscript] = useState<string>('');
  const [assistantResponse, setAssistantResponse] = useState<string>('');
  const [detectedTurnLang, setDetectedTurnLang] = useState<SupportedLanguage | null>(null);
  const detectedTurnLangRef = useRef<SupportedLanguage | null>(null);
  const updateDetectedTurnLang = useCallback((lang: SupportedLanguage | null) => {
    detectedTurnLangRef.current = lang;
    setDetectedTurnLang(lang);
  }, []);
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [isPatientSpeaking, setIsPatientSpeaking] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const [micReadiness, setMicReadiness] = useState<MicPermissionReadiness>('prompt');
  const [voiceProviderUnavailable, setVoiceProviderUnavailable] = useState<boolean>(false);
  const [errorKind, setErrorKind] = useState<VoiceErrorKind>(null);
  const [activeDraft, setActiveDraft] = useState<BookingDraftState | null>(null);
  const [conversationStep, setConversationStep] = useState<string>('GREETING');
  const [requiresConfirmation, setRequiresConfirmation] = useState<boolean>(false);
  const [bookedAppointment, setBookedAppointment] = useState<Record<string, any> | null>(null);
  const [isSubmittingAction, setIsSubmittingAction] = useState<boolean>(false);
  const isSpeakerMutedRef = useRef<boolean>(false);
  const epochGuardRef = useRef<TurnEpochGuard | null>(null);
  if (epochGuardRef.current === null) {
    epochGuardRef.current = new TurnEpochGuard();
  }
  const restartTimerRef = useRef<RestartTimerManager | null>(null);
  if (restartTimerRef.current === null) {
    restartTimerRef.current = new RestartTimerManager();
  }
  const playbackRef = useRef<PlaybackLifecycle | null>(null);
  if (playbackRef.current === null) {
    playbackRef.current = new PlaybackLifecycle();
  }
  const suppressRecorderSubmitRef = useRef<boolean>(false);
  const waitingControllerRef = useRef<WaitingAudioController | null>(null);
  if (waitingControllerRef.current === null) {
    waitingControllerRef.current = new WaitingAudioController({
      synthesize: (text, lang) => medivoiceApi.synthesizeSpeech(text, lang),
    });
  }

  // Performance-optimized visualizer and ambient glow refs (bypassing React reconciliation)
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const isPatientSpeakingRef = useRef<boolean>(false);

  // Audio recording & playback refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);

  // Delayed waiting message refs
  const waitingTimerRef = useRef<number | null>(null);
  const waitingDotIntervalRef = useRef<number | null>(null);

  const clearWaitingTimer = useCallback(() => {
    if (waitingTimerRef.current !== null) {
      window.clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
    if (waitingDotIntervalRef.current !== null) {
      window.clearInterval(waitingDotIntervalRef.current);
      waitingDotIntervalRef.current = null;
    }
  }, []);

  // Session lifecycle & VAD refs
  const isSessionActiveRef = useRef<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const hasSpokenRef = useRef<boolean>(false);
  const silenceStartRef = useRef<number | null>(null);
  const recordingStartTimeRef = useRef<number>(0);
  const speechEndTimeRef = useRef<number>(0);
  const turnCorrelationIdRef = useRef<string>('');
  const streamingAbortRef = useRef<AbortController | null>(null);
  const selectedLanguageRef = useRef<VoiceLanguagePreference>(selectedLanguage);

  useEffect(() => {
    selectedLanguageRef.current = selectedLanguage;
    setErrorMessage(null);
  }, [selectedLanguage]);

  // Precise 8-milestone timing tracker for voice activation, greeting latency, and listening activation
  const milestonesRef = useRef<SessionMilestoneTimings>({ voiceActivation: 0 });

  const logMilestone = (milestoneNumber: number, name: string, detail?: string) => {
    const elapsed = performance.now() - (milestonesRef.current.voiceActivation || performance.now());
    console.log(
      `[MediVoice Milestone ${milestoneNumber}] ${name}${detail ? ` - ${detail}` : ''} (+${elapsed.toFixed(1)}ms)`
    );
    if (typeof window !== 'undefined') {
      (window as unknown as { __medivoice_milestones: SessionMilestoneTimings }).__medivoice_milestones =
        milestonesRef.current;
    }
  };

  // Cleanup all audio resources (tracks, context, recorder, timer, element)
  const cleanupAudioResources = useCallback(() => {
    clearWaitingTimer();
    restartTimerRef.current?.clear();
    waitingControllerRef.current?.stopAll();
    streamingAbortRef.current?.abort();
    streamingAbortRef.current = null;
    suppressRecorderSubmitRef.current = false;
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (waveformCanvasRef.current) {
      const ctx = waveformCanvasRef.current.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, waveformCanvasRef.current.width, waveformCanvasRef.current.height);
      }
    }
    if (glowRef.current) {
      glowRef.current.style.transform = 'scale(1)';
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      suppressRecorderSubmitRef.current = true;
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
      mediaRecorderRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try {
        void audioContextRef.current.close();
      } catch {
        // ignore
      }
      audioContextRef.current = null;
    }
    playbackRef.current?.interrupt();
    setIsPlayingAudio(false);
    isPatientSpeakingRef.current = false;
    setIsPatientSpeaking(false);
  }, [clearWaitingTimer]);

  useEffect(() => {
    let active = true;
    void medivoiceApi
      .getVoiceConfig()
      .then((cfg) => {
        if (!active) return;
        setVoiceProviderUnavailable(!cfg.live_gnani_configured || !cfg.voice_enabled);
      })
      .catch(() => {
        // Leave unknown until call start if backend config is temporarily unreachable.
      });
    return () => {
      active = false;
    };
  }, []);

  // Play audio safely with callback when playback finishes (resolves cleanly on interrupt)
  const playAudio = useCallback(
    (url: string, onEndedCallback?: () => void, onStartedCallback?: () => void): Promise<void> => {
      if (!playbackRef.current) {
        return Promise.resolve();
      }
      return playbackRef.current.play(
        () => {
          const audio = new Audio(url);
          audio.muted = isSpeakerMutedRef.current;
          return audio;
        },
        {
          onPlay: () => {
            setIsPlayingAudio(true);
            onStartedCallback?.();
          },
          onError: (err) => {
            console.warn('Audio playback error or deferred by browser:', err);
          },
          onFinally: () => {
            setIsPlayingAudio(false);
          },
          onEnded: () => {
            if (onEndedCallback && isSessionActiveRef.current) {
              onEndedCallback();
            }
          },
        }
      );
    },
    []
  );

  // Stop recording and trigger submission
  const stopRecordingAndSubmit = useCallback(() => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    speechEndTimeRef.current = performance.now();

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    setIsPatientSpeaking(false);

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  // Handle captured audio blob through backend orchestration
  const handleAudioCaptured = useCallback(
    async (audioBlob: Blob) => {
      if (!isSessionActiveRef.current) return;

      const speechDuration = Date.now() - recordingStartTimeRef.current;
      const speechEndTime = speechEndTimeRef.current || performance.now();
      const spoken = hasSpokenRef.current;
      const activeLang = selectedLanguageRef.current;

      // Guard 1: Silence / No speech detected during turn (avoid useless backend 422 call)
      if (!spoken) {
        console.log('[MediVoice VAD] No speech detected during recording turn; safely skipping backend call.');
        setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].silence);
        setVoiceState('listening');
        isSubmittingRef.current = false;
        const idleEpoch = epochGuardRef.current!.capture();
        restartTimerRef.current?.schedule(() => {
          if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(idleEpoch)) {
            startListening();
          }
        }, 1200);
        return;
      }

      // Guard 2: Audio too brief (< 600ms or < 800 bytes)
      if (speechDuration < 600 || audioBlob.size < 800) {
        console.log(`[MediVoice VAD] Audio too brief (${speechDuration}ms, ${audioBlob.size}B); prompting patient.`);
        setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].tooShort);
        setVoiceState('listening');
        isSubmittingRef.current = false;
        const briefEpoch = epochGuardRef.current!.capture();
        restartTimerRef.current?.schedule(() => {
          if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(briefEpoch)) {
            startListening();
          }
        }, 1200);
        return;
      }

      let uploadBlob: Blob;
      try {
        uploadBlob = await ensureSupportedVoiceBlob(audioBlob);
        if (!isSessionActiveRef.current) return;
      } catch (convErr) {
        if (!isSessionActiveRef.current) return;
        console.error('Browser audio conversion error:', convErr);
        setErrorKind('transcription_failed');
        setErrorMessage('Recorded audio format could not be converted to WAV. Please try speaking again.');
        setVoiceState('listening');
        isSubmittingRef.current = false;
        const convEpoch = epochGuardRef.current!.capture();
        restartTimerRef.current?.schedule(() => {
          if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(convEpoch)) {
            startListening();
          }
        }, 1500);
        return;
      }

      setVoiceState('processing_speech');
      setErrorMessage(null);
      clearWaitingTimer();
      restartTimerRef.current?.clear();

      const capturedEpoch = epochGuardRef.current!.capture();
      const correlationId = turnCorrelationIdRef.current || (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      turnCorrelationIdRef.current = correlationId;

      const waitingLang = resolveWaitingLanguage(activeLang, detectedTurnLangRef.current);
      console.debug(`[WaitingAudio][turnId=${correlationId}] language resolved`, {
        activeLang,
        detectedTurnLang: detectedTurnLangRef.current,
        waitingLang,
      });
      waitingControllerRef.current?.beginTurn(
        correlationId,
        waitingLang,
        () =>
          isSessionActiveRef.current &&
          !isSpeakerMutedRef.current &&
          Boolean(epochGuardRef.current?.isCurrent(capturedEpoch))
      );

      try {
        // Unified voice turn: STT -> ConversationManager (Gemini reasoning) -> Hospital DB Tools -> Timbre TTS
        let experimentalStreamingTts = false;
        try {
          experimentalStreamingTts = window.localStorage.getItem('medivoice.experimentalStreamingTts') === 'true';
        } catch { /* experimental path remains disabled if storage is unavailable */ }
        const uploadStart = performance.now();
        logVoiceDiagnostic(correlationId, 'frontend_request_submission_ms', uploadStart - speechEndTime);
        const result = await medivoiceApi.sendVoiceTurn(uploadBlob, {
          sessionId,
          patientReference,
          language: activeLang,
          correlationId,
          experimentalStreamingTts,
        });
        const responseReceived = performance.now();
        logVoiceDiagnostic(correlationId, 'speech_end_to_response_received_ms', responseReceived - speechEndTime);
        logVoiceDiagnostic(correlationId, 'voice_request_ms', responseReceived - uploadStart);

        clearWaitingTimer();
        waitingControllerRef.current?.stopTurn(correlationId);
        if (!isSessionActiveRef.current || !epochGuardRef.current?.isCurrent(capturedEpoch)) {
          return;
        }

        const transcript = (result.transcript || '').trim();
        const reply = (result.assistant_reply || result.reply || '').trim();

        if (!transcript) {
          setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].unintelligible);
          setVoiceState('listening');
          isSubmittingRef.current = false;
          restartTimerRef.current?.schedule(() => {
            if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
              startListening();
            }
          }, 1500);
          return;
        }

        setRecognizedTranscript(transcript);
        setAssistantResponse(reply);

        // Prepare synthesized assistant speech
        let audioUrlToPlay: string | null = null;
        let assistantAudioBlob: Blob | undefined;
        if (result.audio_base64) {
          logVoiceEvent(correlationId, 'audio_decoding_start', {
            contentType: result.audio_content_type,
            base64Length: result.audio_base64.length,
          });
          try {
            const audioBlobOut = base64ToBlob(
              result.audio_base64,
              result.audio_content_type || 'audio/wav'
            );
            assistantAudioBlob = audioBlobOut;
            if (currentAudioUrlRef.current) {
              URL.revokeObjectURL(currentAudioUrlRef.current);
            }
            audioUrlToPlay = URL.createObjectURL(audioBlobOut);
            currentAudioUrlRef.current = audioUrlToPlay;
            logVoiceEvent(correlationId, 'audio_decoding_success', {
              blobSize: audioBlobOut.size,
            });
          } catch (decodeErr) {
            logVoiceEvent(correlationId, 'audio_decoding_error', { error: String(decodeErr) });
          }
        } else {
          logVoiceEvent(correlationId, 'audio_omitted_or_missing', {
            tts_error: result.tts_error,
            tts_available: result.tts_available,
          });
        }

        const turnStep = result.conversation_step || result.step || 'GREETING';
        const turnRequiresConf = Boolean(
          result.requires_confirmation ||
            result.confirmation_status === 'PENDING' ||
            turnStep === 'AWAITING_CONFIRMATION'
        );
        const isBookingCompleted =
          turnStep === 'BOOKED' || Boolean(result.booked_appointment);
        const shouldPlayInlineAudio = shouldAutoPlayVoiceReply({
          voiceModeActive: isSessionActiveRef.current,
          audioAvailable: Boolean(audioUrlToPlay),
        });

        const turnDetectedLang = (result.detected_language as SupportedLanguage) || (result.language as SupportedLanguage) || 'en';
        updateDetectedTurnLang(turnDetectedLang);
        if (activeLang !== 'auto' && result.language && (result.language as SupportedLanguage) !== activeLang) {
          selectedLanguageRef.current = result.language as SupportedLanguage;
        }

        setActiveDraft(result.draft || null);
        setConversationStep(turnStep);
        setRequiresConfirmation(turnRequiresConf);
        setBookedAppointment(result.booked_appointment || null);

        // Notify parent chat interface to record user speech and assistant reply in chat timeline
        onVoiceTurnSuccess({
          userTranscript: transcript,
          assistantReply: reply,
          language: (result.language as SupportedLanguage) || turnDetectedLang,
          draft: result.draft,
          toolCalls: result.tool_calls || result.tool_trace,
          step: turnStep,
          requiresConfirmation: turnRequiresConf,
          audioBlob: assistantAudioBlob,
          bookedAppointment: result.booked_appointment || undefined,
        });

        // The experimental path streams only final assistant text and schedules each PCM chunk once.
        if (experimentalStreamingTts) {
          setVoiceState('assistant_speaking');
          const resumeListening = () => {
            setIsPlayingAudio(false);
            if (!shouldResumeVoiceMode(isBookingCompleted)) {
              setVoiceState('idle');
              return;
            }
            restartTimerRef.current?.schedule(() => {
              if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
                logVoiceDiagnostic(correlationId, 'microphone_resume_after_response_ms', performance.now() - responseReceived);
                startListening();
              }
            }, 200);
          };
          streamingAbortRef.current = new AbortController();
          try {
            await medivoiceApi.streamSynthesizeSpeech(
              reply,
              result.language || activeLang,
              () => {
                setIsPlayingAudio(true);
                logVoiceDiagnostic(correlationId, 'stream_first_audible_playback_ms', performance.now() - speechEndTime);
              },
              streamingAbortRef.current.signal,
              undefined,
              correlationId,
            );
            logVoiceDiagnostic(correlationId, 'stream_playback_complete_ms', performance.now() - responseReceived);
            resumeListening();
          } catch (streamError) {
            const audibleStarted = Boolean((streamError as { audibleStarted?: boolean })?.audibleStarted);
            if (!audibleStarted && isSessionActiveRef.current) {
              try {
                const fallbackBlob = await medivoiceApi.synthesizeSpeech(reply, result.language || activeLang, undefined, correlationId);
                if (currentAudioUrlRef.current) URL.revokeObjectURL(currentAudioUrlRef.current);
                const fallbackUrl = URL.createObjectURL(fallbackBlob);
                currentAudioUrlRef.current = fallbackUrl;
                await playAudio(fallbackUrl, resumeListening, () => {
                  logVoiceDiagnostic(correlationId, 'fallback_first_audible_playback_ms', performance.now() - speechEndTime);
                });
              } catch {
                resumeListening();
              }
            } else {
              console.warn('Experimental streaming playback stopped after partial audio; no full-response retry was made.');
              resumeListening();
            }
          } finally {
            streamingAbortRef.current = null;
          }
        // Step 4 & 5: Play assistant speech. If booking is completed, stay idle/completed and do NOT restart listening loop!
        } else if (audioUrlToPlay) {
          if (!shouldPlayInlineAudio) {
            setVoiceState('idle');
            return;
          }
          setVoiceState('assistant_speaking');
          logVoiceEvent(correlationId, 'playback_start', { lang: result.language || activeLang });
          await playAudio(audioUrlToPlay, () => {
            logVoiceEvent(correlationId, 'playback_complete', {
              durationSinceResponse: performance.now() - responseReceived,
            });
            logVoiceDiagnostic(correlationId, 'response_complete_playback_ms', performance.now() - responseReceived);
            if (!shouldResumeVoiceMode(isBookingCompleted)) {
              setVoiceState('idle');
              return;
            }
            // Continuous Conversation Loop with 200ms acoustic settling pause
            restartTimerRef.current?.schedule(() => {
              if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
                logVoiceEvent(correlationId, 'listening_restart_after_playback');
                logVoiceDiagnostic(correlationId, 'microphone_resume_after_response_ms', performance.now() - responseReceived);
                startListening();
              }
            }, 200);
          }, () => {
            logVoiceEvent(correlationId, 'first_audible_chunk', {
              latencyMs: performance.now() - speechEndTime,
            });
            logVoiceDiagnostic(correlationId, 'speech_end_to_first_audio_ms', performance.now() - speechEndTime);
          });
        } else {
          // The unified backend already attempted TTS. Retrying a known provider failure
          // here duplicated the same expensive request and added another full TTS wait.
          if (result.tts_error) {
            logVoiceEvent(correlationId, 'tts_error_handled', { error: result.tts_error });
            isSubmittingRef.current = false;
            const ttsLangKey = activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang;
            setErrorKind('speech_failed');
            setErrorMessage(LOCALIZED_VOICE_FEEDBACK[ttsLangKey].speechFailed);
            if (!shouldResumeVoiceMode(isBookingCompleted)) {
              setVoiceState('idle');
              return;
            }
            // Keep response text visible and resume listening without claiming audio playback succeeded
            setVoiceState('listening');
            restartTimerRef.current?.schedule(() => {
              if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
                logVoiceEvent(correlationId, 'listening_restart_after_tts_error');
                startListening();
              }
            }, 2500);
            return;
          }

          // Compatibility fallback for older servers that omit inline audio without an error.
          try {
            const synthesizedBlob = await medivoiceApi.synthesizeSpeech(
              reply,
              result.language || activeLang
            );
            if (!isSessionActiveRef.current || !epochGuardRef.current?.isCurrent(capturedEpoch)) {
              return;
            }
            if (currentAudioUrlRef.current) {
              URL.revokeObjectURL(currentAudioUrlRef.current);
            }
            audioUrlToPlay = URL.createObjectURL(synthesizedBlob);
            currentAudioUrlRef.current = audioUrlToPlay;
            setVoiceState('assistant_speaking');
            await playAudio(audioUrlToPlay, () => {
              if (isBookingCompleted) {
                setVoiceState('idle');
                return;
              }
              restartTimerRef.current?.schedule(() => {
                if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
                  startListening();
                }
              }, 200);
            });
          } catch {
            const ttsLangKey = activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang;
            setErrorKind('speech_failed');
            setErrorMessage(LOCALIZED_VOICE_FEEDBACK[ttsLangKey].speechFailed);
            setVoiceState(isBookingCompleted ? 'idle' : 'listening');
            if (!isBookingCompleted) {
              restartTimerRef.current?.schedule(() => {
                if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) {
                  startListening();
                }
              }, 2500);
            }
          }
        }
      } catch (err: unknown) {
        clearWaitingTimer();
        waitingControllerRef.current?.stopTurn(correlationId);
        if (!isSessionActiveRef.current || !epochGuardRef.current?.isCurrent(capturedEpoch)) return;
        console.error('Voice turn processing error:', err);
        isSubmittingRef.current = false;

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setVoiceState('service_unavailable');
          setErrorMessage('Network connection lost. Please check your internet connection.');
        } else if (err instanceof ApiError && err.status === 422) {
          // Empty or unintelligible speech - gracefully resume listening without repeating greeting
          setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].unintelligible);
          setVoiceState('listening');
          restartTimerRef.current?.schedule(() => {
            if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) startListening();
          }, 1500);
        } else if (
          err instanceof ApiError &&
          (err.status === 503 || err.code === 'STT_PROVIDER_NOT_CONFIGURED' || err.code === 'TTS_PROVIDER_NOT_CONFIGURED')
        ) {
          setVoiceProviderUnavailable(true);
          setErrorKind('provider_unavailable');
          setVoiceState('service_unavailable');
          setErrorMessage(
            err.message ||
              LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].providerUnavailable
          );
        } else if (err instanceof ApiError && (err.status === 502 || err.code === 'TRANSCRIPTION_FAILED' || err.code === 'PROVIDER_ERROR')) {
          setErrorKind('transcription_failed');
          setVoiceState('service_unavailable');
          setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].sttUnavailable);
        } else if (err instanceof ApiError && err.status === 429) {
          setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].rateLimited);
          setVoiceState('listening');
          restartTimerRef.current?.schedule(() => {
            if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) startListening();
          }, 2500);
        } else if (err instanceof ApiError && (err.status === 504 || err.status === 408)) {
          setErrorMessage(LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].timeout);
          setVoiceState('listening');
          restartTimerRef.current?.schedule(() => {
            if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(capturedEpoch)) startListening();
          }, 1500);
        } else {
          setVoiceState('service_unavailable');
          setErrorMessage(
            err instanceof ApiError
              ? err.message
              : LOCALIZED_VOICE_FEEDBACK[activeLang === 'auto' ? (detectedTurnLangRef.current || 'en') : activeLang].genericError
          );
        }
      }
    },
    [sessionId, patientReference, onVoiceTurnSuccess, playAudio, clearWaitingTimer]
  );

  // Start Visualizer and Time-Domain RMS Voice Activity Detection (VAD)
  const startAudioVisualizerAndVad = useCallback(
    (stream: MediaStream) => {
      try {
        if (animFrameRef.current) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
          audioContextRef.current = new AudioCtx();
        }
        const audioCtx = audioContextRef.current;
        if (audioCtx.state === 'suspended') {
          void audioCtx.resume();
        }

        if (sourceNodeRef.current) {
          try {
            sourceNodeRef.current.disconnect();
          } catch {
            // ignore
          }
        }

        const source = audioCtx.createMediaStreamSource(stream);
        sourceNodeRef.current = source;

        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.4;
        source.connect(analyser);
        analyserRef.current = analyser;

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        let calibrationFrames = 0;
        const calibrationSamples: number[] = [];
        let dynamicSpeechThreshold = 0.032;
        let consecutiveSpeechCount = 0;

        const updateMeter = () => {
          if (!analyserRef.current || !isSessionActiveRef.current || isSubmittingRef.current) return;

          // 1. Compute true acoustic RMS energy from time domain
          analyserRef.current.getByteTimeDomainData(timeData);
          let sumSquares = 0;
          for (let i = 0; i < timeData.length; i++) {
            const normalized = (timeData[i] - 128) / 128; // -1.0 to +1.0
            sumSquares += normalized * normalized;
          }
          const rms = Math.sqrt(sumSquares / timeData.length);

          // 2. Direct Canvas Waveform rendering (0 React state updates at 60 FPS)
          analyserRef.current.getByteFrequencyData(freqData);
          if (waveformCanvasRef.current) {
            drawWaveformBars(
              waveformCanvasRef.current,
              freqData,
              rms,
              isPatientSpeakingRef.current,
              CALL_WAVEFORM_OPTIONS
            );
          }

          // Directly modulate ambient glow scale via CSS transform (GPU accelerated, no layout reflow)
          if (glowRef.current) {
            const scale = 1 + Math.min(rms * 4.0, 1.0) * 0.45;
            glowRef.current.style.transform = `scale(${scale.toFixed(3)})`;
          }

          // 3. Dynamic ambient noise calibration (first 24 frames, ~400ms at 60fps)
          // Uses lower-quartile (25th percentile) so early patient speech does not inflate the noise floor.
          if (calibrationFrames < VAD_CALIBRATION_FRAMES) {
            calibrationSamples.push(rms);
            calibrationFrames++;
            dynamicSpeechThreshold = computeCalibratedSpeechThreshold(calibrationSamples);
            // CRITICAL: Speech onset detection is bypassed during ambient calibration
            animFrameRef.current = requestAnimationFrame(updateMeter);
            return;
          }

          // 4. Voice Activity Detection (VAD) logic - requires 5 consecutive frames (~85ms) above threshold
          if (rms > dynamicSpeechThreshold) {
            consecutiveSpeechCount++;
            if (consecutiveSpeechCount >= 5) {
              // Confirmed speech detected!
              hasSpokenRef.current = true;
              silenceStartRef.current = null;
              if (!isPatientSpeakingRef.current) {
                isPatientSpeakingRef.current = true;
                setIsPatientSpeaking(true);
              }
            }
          } else {
            consecutiveSpeechCount = 0;
            if (hasSpokenRef.current) {
              if (isPatientSpeakingRef.current) {
                isPatientSpeakingRef.current = false;
                setIsPatientSpeaking(false);
              }
              // Patient spoke, now silent
              if (!silenceStartRef.current) {
                silenceStartRef.current = performance.now();
              } else if (performance.now() - silenceStartRef.current >= 1800) {
                // Exactly 1.8 seconds of continuous silence after speech -> Auto-submit!
                stopRecordingAndSubmit();
                return;
              }
            }
          }

          animFrameRef.current = requestAnimationFrame(updateMeter);
        };

        animFrameRef.current = requestAnimationFrame(updateMeter);
      } catch (err) {
        console.warn('VAD AudioContext initialization warning:', err);
      }
    },
    [stopRecordingAndSubmit]
  );

  // Activate microphone recording in listening state
  const startListening = useCallback(() => {
    if (!isSessionActiveRef.current) return;

    restartTimerRef.current?.clear();
    playbackRef.current?.interrupt();
    suppressRecorderSubmitRef.current = false;
    epochGuardRef.current?.advanceTurn();
    setIsPlayingAudio(false);

    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    isSubmittingRef.current = false;
    turnCorrelationIdRef.current = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    hasSpokenRef.current = false;
    silenceStartRef.current = null;
    isPatientSpeakingRef.current = false;
    setIsPatientSpeaking(false);
    setRecordingDuration(0);
    setVoiceState('listening');
    setErrorMessage(null);
    setErrorKind(null);
    if (waveformCanvasRef.current) {
      drawIdleWaveform(waveformCanvasRef.current, CALL_WAVEFORM_OPTIONS);
    }

    const stream = audioStreamRef.current;
    if (!stream) {
      void initVoiceSession();
      return;
    }

    // Start Audio Visualizer and Time-Domain RMS Voice Activity Detection (VAD)
    startAudioVisualizerAndVad(stream);

    // Prefer provider-supported MIME types (ogg/mp4/wav) before webm fallback
    const mimeType = selectPreferredRecordingMimeType((t) => MediaRecorder.isTypeSupported(t));

    try {
      const mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const effectiveMimeType = mediaRecorder.mimeType || mimeType || 'audio/webm';
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        if (suppressRecorderSubmitRef.current) {
          suppressRecorderSubmitRef.current = false;
          return;
        }
        logVoiceDiagnostic(turnCorrelationIdRef.current, 'audio_finalization_ms', performance.now() - speechEndTimeRef.current);
        const audioBlob = new Blob(audioChunksRef.current, { type: effectiveMimeType });
        if (isSessionActiveRef.current) {
          void handleAudioCaptured(audioBlob);
        }
      };

      mediaRecorder.start(200);
      recordingStartTimeRef.current = Date.now();

      timerIntervalRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartTimeRef.current) / 1000);
        setRecordingDuration(elapsed);

        // Safety timeout: auto-submit at 15s max speech ONLY after speech has been detected
        if (shouldAutoSubmitOnMaxDuration(elapsed, hasSpokenRef.current)) {
          stopRecordingAndSubmit();
        }
      }, 500);
    } catch (err) {
      console.error('Failed to start MediaRecorder:', err);
      setVoiceState('service_unavailable');
      setErrorMessage('Failed to initialize microphone recorder.');
    }
  }, [
    startAudioVisualizerAndVad,
    stopRecordingAndSubmit,
    handleAudioCaptured,
  ]);

  // Initialize voice conversation session with concurrent mic permission & greeting fetch
  const initVoiceSession = useCallback(async () => {
    cleanupAudioResources();
    const initSessionEpoch = epochGuardRef.current!.advanceSession();
    setVoiceState('starting_conversation');
    setErrorMessage(null);
    setErrorKind(null);
    setRecognizedTranscript('');
    setAssistantResponse('');
    isSessionActiveRef.current = true;
    isSubmittingRef.current = false;

    // Milestone 1: Voice activation
    const tActivation = performance.now();
    milestonesRef.current = { voiceActivation: tActivation };
    logMilestone(1, 'Voice activation initiated');

    try {
      const cfg = await medivoiceApi.getVoiceConfig();
      if (!cfg.live_gnani_configured || !cfg.voice_enabled) {
        setVoiceProviderUnavailable(true);
        setErrorKind('provider_unavailable');
        setVoiceState('service_unavailable');
        const langKey = selectedLanguage === 'auto' ? 'en' : selectedLanguage;
        setErrorMessage(LOCALIZED_VOICE_FEEDBACK[langKey].providerUnavailable);
        isSessionActiveRef.current = false;
        return;
      }
      setVoiceProviderUnavailable(false);
    } catch {
      // If config check fails transiently, allow normal flow to attempt session and report exact API errors.
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Your browser does not support audio recording. Please use Google Chrome, Microsoft Edge, or Firefox.'
        );
      }

      const effectiveGreetingLang: SupportedLanguage = selectedLanguage === 'auto' ? 'en' : selectedLanguage;
      const greetingText =
        GREETINGS_BY_LANGUAGE[effectiveGreetingLang] || GREETINGS_BY_LANGUAGE.en;
      if (!hasExistingConversation) {
        setAssistantResponse(greetingText);
      }

      // Concurrent Operation 1: Synthesize / retrieve cached greeting audio (only on fresh conversation)
      const tTtsReq = performance.now();
      milestonesRef.current.ttsInitiation = tTtsReq;
      logMilestone(3, 'TTS request initiation');

      const greetingFetchPromise = hasExistingConversation
        ? Promise.resolve(null)
        : (async () => {
            let blob = GREETING_BLOB_CACHE.get(effectiveGreetingLang);
            if (!blob) {
              blob = await medivoiceApi.synthesizeSpeech(
                greetingText,
                effectiveGreetingLang
              );
              GREETING_BLOB_CACHE.set(effectiveGreetingLang, blob);
            }
            const tTtsResp = performance.now();
            milestonesRef.current.ttsResponse = tTtsResp;
            milestonesRef.current.audioDownload = tTtsResp;
            logMilestone(4, 'TTS provider response', `duration: ${(tTtsResp - tTtsReq).toFixed(1)}ms`);
            logMilestone(5, 'Audio download completion', `${blob.size} bytes`);
            return blob;
          })().catch((err) => {
            console.warn('Greeting audio synthesis warning:', err);
            return null;
          });

      // Concurrent Operation 2: Request browser microphone permission
      const micStreamPromise = navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }).then((stream) => {
        const tMic = performance.now();
        milestonesRef.current.micPermission = tMic;
        logMilestone(2, 'Microphone permission granted', `latency: ${(tMic - tActivation).toFixed(1)}ms`);
        return stream;
      });

      // Concurrent await for mic permission and greeting audio fetch
      const [greetingBlob, stream] = await Promise.all([
        greetingFetchPromise,
        micStreamPromise,
      ]);

      if (!isSessionActiveRef.current || epochGuardRef.current?.capture().sessionEpoch !== initSessionEpoch) {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        return;
      }

      audioStreamRef.current = stream;

      if (hasExistingConversation) {
        // Conversation already in progress: do not repeat welcome greeting.
        milestonesRef.current.listeningActivated = performance.now();
        logMilestone(8, 'Listening activation (existing conversation)');
        startListening();
      } else if (greetingBlob) {
        // Synthesize and play greeting using Gnani Timbre TTS
        setVoiceState('speaking_greeting');
        if (onGreetingSpoken) {
          onGreetingSpoken(greetingText, effectiveGreetingLang);
        }

        if (currentAudioUrlRef.current) {
          URL.revokeObjectURL(currentAudioUrlRef.current);
        }
        const audioUrl = URL.createObjectURL(greetingBlob);
        currentAudioUrlRef.current = audioUrl;

        const tPlayStart = performance.now();
        milestonesRef.current.playbackStart = tPlayStart;
        logMilestone(6, 'Audio playback start', `at +${(tPlayStart - tActivation).toFixed(1)}ms from activation`);

        await playAudio(audioUrl, () => {
          const tPlayEnd = performance.now();
          milestonesRef.current.playbackEnd = tPlayEnd;
          logMilestone(7, 'Greeting playback completion', `duration: ${(tPlayEnd - tPlayStart).toFixed(1)}ms`);

          // Acoustic settling delay: 200ms pause to let hardware echo cancellation settle
          const greetingEpoch = epochGuardRef.current!.capture();
          restartTimerRef.current?.schedule(() => {
            if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(greetingEpoch)) {
              milestonesRef.current.listeningActivated = performance.now();
              logMilestone(8, 'Listening activation', `total time: ${(performance.now() - tActivation).toFixed(1)}ms`);
              startListening();
            }
          }, 200);
        });
      } else {
        // Fallback if greeting audio unavailable: start listening directly
        const fallbackEpoch = epochGuardRef.current!.capture();
        restartTimerRef.current?.schedule(() => {
          if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(fallbackEpoch)) {
            milestonesRef.current.listeningActivated = performance.now();
            logMilestone(8, 'Listening activation (greeting fallback)');
            startListening();
          }
        }, 800);
      }
    } catch (err: unknown) {
      if (!isSessionActiveRef.current) return;
      cleanupAudioResources();
      const errName = (err as { name?: string })?.name;
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setVoiceState('permission_denied');
        setErrorMessage(
          'Microphone access was denied. Please allow microphone permission in your browser address bar.'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setVoiceState('permission_denied');
        setErrorMessage(
          'No microphone was found. Please connect a microphone and tap retry.'
        );
      } else {
        setVoiceState('service_unavailable');
        setErrorMessage(
          (err as Error)?.message ||
            'Failed to initialize voice service. Please check your microphone and retry.'
        );
      }
    }
  }, [
    cleanupAudioResources,
    hasExistingConversation,
    onGreetingSpoken,
    playAudio,
    selectedLanguage,
    startListening,
  ]);

  // Passively check microphone permission readiness without prompting on page load
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicReadiness('unsupported');
    } else if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
            setMicReadiness(status.state);
          }
          status.onchange = () => {
            if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
              setMicReadiness(status.state);
            }
          };
        })
        .catch(() => {
          setMicReadiness('prompt');
        });
    }

    return () => {
      isSessionActiveRef.current = false;
      cleanupAudioResources();
      waitingControllerRef.current?.dispose();
      if (currentAudioUrlRef.current) {
        URL.revokeObjectURL(currentAudioUrlRef.current);
      }
    };
  }, [cleanupAudioResources]);

  // Live call duration timer
  useEffect(() => {
    const isCallActive =
      voiceState !== 'idle' &&
      voiceState !== 'ended' &&
      !(conversationStep === 'BOOKED' && Boolean(bookedAppointment));
    if (!isCallActive) return;

    const interval = window.setInterval(() => {
      setCallElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [voiceState, conversationStep, bookedAppointment]);

  // Draw idle resting equalizer whenever entering listening state
  useEffect(() => {
    if (voiceState === 'listening' && waveformCanvasRef.current) {
      drawIdleWaveform(waveformCanvasRef.current, CALL_WAVEFORM_OPTIONS);
    }
  }, [voiceState]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (audioStreamRef.current) {
        audioStreamRef.current.getAudioTracks().forEach((track) => {
          track.enabled = !next;
        });
      }
      if (next) {
        isPatientSpeakingRef.current = false;
        setIsPatientSpeaking(false);
      }
      return next;
    });
  }, []);

  const handleToggleSpeaker = useCallback(() => {
    setIsSpeakerMuted((prev) => {
      const next = !prev;
      isSpeakerMutedRef.current = next;
      waitingControllerRef.current?.setMuted(next);
      playbackRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // Explicitly end conversation
  const handleEndConversation = useCallback(() => {
    isSessionActiveRef.current = false;
    epochGuardRef.current?.advanceSession();
    cleanupAudioResources();
    setIsMuted(false);
    setVoiceState('ended');
  }, [cleanupAudioResources]);

  const handleStartCall = useCallback(() => {
    setCallElapsedSeconds(0);
    setIsMuted(false);
    setErrorMessage(null);
    void initVoiceSession();
  }, [initVoiceSession]);

  const handleStartNewCall = useCallback(async () => {
    isSessionActiveRef.current = false;
    epochGuardRef.current?.advanceSession();
    cleanupAudioResources();
    updateDetectedTurnLang(null);
    setBookedAppointment(null);
    setActiveDraft(null);
    setRequiresConfirmation(false);
    setConversationStep('GREETING');
    setRecognizedTranscript('');
    setAssistantResponse('');
    setCallElapsedSeconds(0);
    setIsMuted(false);
    setErrorMessage(null);
    try {
      await medivoiceApi.resetAgentSession(sessionId);
    } catch {
      // ignore if session was not created yet
    }
    void initVoiceSession();
  }, [cleanupAudioResources, initVoiceSession, sessionId]);

  const submitAgentActionFromCard = useCallback(
    async (messageText: string) => {
      if (isSubmittingAction) return;
      setIsSubmittingAction(true);
      setErrorMessage(null);
      restartTimerRef.current?.clear();
      playbackRef.current?.interrupt();
      waitingControllerRef.current?.stopAll();
      const cardEpoch = epochGuardRef.current!.capture();
      epochGuardRef.current?.advanceTurn();
      const activeCardEpoch = epochGuardRef.current!.capture();

      // Pause active mic recording while agent processes explicit button action without triggering handleAudioCaptured
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        try {
          suppressRecorderSubmitRef.current = true;
          isSubmittingRef.current = true;
          mediaRecorderRef.current.stop();
        } catch {
          suppressRecorderSubmitRef.current = false;
        }
      }

      try {
        const response = await medivoiceApi.sendAgentMessage({
          session_id: sessionId,
          message: messageText,
          patient_reference: patientReference,
        });

        const nextStep = response.conversation_step || response.step || 'GREETING';
        const nextReqConf = Boolean(
          response.requires_confirmation ||
            response.confirmation_status === 'PENDING' ||
            nextStep === 'AWAITING_CONFIRMATION'
        );
        const replyText = (response.assistant_reply || response.reply || '').trim();
        const replyLang = (response.language as SupportedLanguage) || detectedTurnLang || 'en';
        const isDone = nextStep === 'BOOKED' || Boolean(response.booked_appointment);

        setActiveDraft(response.draft || null);
        setConversationStep(nextStep);
        setRequiresConfirmation(nextReqConf);
        setBookedAppointment(response.booked_appointment || null);
        setRecognizedTranscript(messageText);
        setAssistantResponse(replyText);
        updateDetectedTurnLang(replyLang);

        let synthesizedBlob: Blob | undefined;
        let audioUrlToPlay: string | null = null;
        if (replyText) {
          try {
            synthesizedBlob = await medivoiceApi.synthesizeSpeech(
              response.spoken_reply || replyText,
              replyLang
            );
            if (currentAudioUrlRef.current) {
              URL.revokeObjectURL(currentAudioUrlRef.current);
            }
            audioUrlToPlay = URL.createObjectURL(synthesizedBlob);
            currentAudioUrlRef.current = audioUrlToPlay;
          } catch {
            // graceful fallback without audio
          }
        }

        onVoiceTurnSuccess({
          userTranscript: messageText,
          assistantReply: replyText,
          language: replyLang,
          draft: response.draft,
          toolCalls: response.tool_calls || response.tool_trace,
          step: nextStep,
          requiresConfirmation: nextReqConf,
          audioBlob: synthesizedBlob,
          bookedAppointment: response.booked_appointment || undefined,
        });

        if (audioUrlToPlay && isSessionActiveRef.current && epochGuardRef.current?.isCurrent(activeCardEpoch)) {
          setVoiceState('assistant_speaking');
          await playAudio(audioUrlToPlay, () => {
            if (!shouldResumeVoiceMode(isDone)) {
              setVoiceState('idle');
              return;
            }
            restartTimerRef.current?.schedule(() => {
              if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(activeCardEpoch)) {
                startListening();
              }
            }, 200);
          });
        } else if (isDone) {
          setVoiceState('idle');
        } else if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(activeCardEpoch)) {
          startListening();
        }
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError
            ? err.message
            : 'Unable to confirm booking right now. Please speak your response or retry.'
        );
        if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(activeCardEpoch)) {
          startListening();
        }
      } finally {
        setIsSubmittingAction(false);
        isSubmittingRef.current = false;
        suppressRecorderSubmitRef.current = false;
        void cardEpoch;
      }
    },
    [
      detectedTurnLang,
      isSubmittingAction,
      onVoiceTurnSuccess,
      patientReference,
      playAudio,
      sessionId,
      startListening,
    ]
  );

  const handleConfirmBooking = useCallback(() => {
    void submitAgentActionFromCard('Yes, confirm');
  }, [submitAgentActionFromCard]);

  const handleChangeDetails = useCallback(() => {
    void submitAgentActionFromCard('I want to change the appointment details');
  }, [submitAgentActionFromCard]);

  // Handle closing voice mode cleanly and returning to text chat
  const handleCloseVoice = useCallback(() => {
    isSessionActiveRef.current = false;
    epochGuardRef.current?.advanceSession();
    cleanupAudioResources();
    if (onClose) {
      onClose();
    }
  }, [cleanupAudioResources, onClose]);

  // Keyboard shortcut: Escape exits full-screen voice mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseVoice();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleCloseVoice]);

  // Replay current assistant audio
  const handleReplay = () => {
    if (currentAudioUrlRef.current) {
      const replayEpoch = epochGuardRef.current!.capture();
      void playAudio(currentAudioUrlRef.current, () => {
        restartTimerRef.current?.schedule(() => {
          if (isSessionActiveRef.current && epochGuardRef.current?.isCurrent(replayEpoch)) {
            startListening();
          }
        }, 200);
      });
    }
  };

  // Skip assistant speaking and jump straight to listening
  const handleSkipToListening = () => {
    restartTimerRef.current?.clear();
    playbackRef.current?.interrupt();
    epochGuardRef.current?.advanceTurn();
    setIsPlayingAudio(false);
    milestonesRef.current.listeningActivated = performance.now();
    logMilestone(8, 'Listening activation (skipped playback)');
    startListening();
  };

  const formatCallTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const callDurationLabel = formatCallTimer(callElapsedSeconds);
  const activeLanguage: SupportedLanguage =
    detectedTurnLang || (selectedLanguage === 'auto' ? 'en' : selectedLanguage);

  // Screen routing based strictly on verified backend & call states:
  // Screen 4: Booking Confirmed (only when step === 'BOOKED' and bookedAppointment is present)
  const showBookingConfirmed =
    conversationStep === 'BOOKED' && Boolean(bookedAppointment);
  // Screen 3: Appointment Read-back (when awaiting explicit confirmation with draft)
  const showAppointmentReadback =
    !showBookingConfirmed &&
    voiceState !== 'idle' &&
    voiceState !== 'ended' &&
    Boolean(activeDraft) &&
    (conversationStep === 'AWAITING_CONFIRMATION' || requiresConfirmation);
  // Screen 1: Start Call (initial idle state or after ending a non-booked call)
  const showStartScreen =
    !showBookingConfirmed && (voiceState === 'idle' || voiceState === 'ended');

  return (
    <div
      className={
        isEmbedded
          ? 'relative w-full min-h-[600px] overflow-hidden transition-all duration-500 rounded-3xl p-5 sm:p-6 bg-gradient-to-b from-[#0A2B30] via-[#082226] to-[#05171A] text-white shadow-2xl border border-teal-400/20 flex flex-col'
          : 'fixed inset-0 z-50 overflow-y-auto bg-gradient-to-b from-[#0A2B30] via-[#082226] to-[#05171A] text-white flex flex-col p-4 sm:p-6 lg:p-8'
      }
      role="region"
      aria-label="MediVoice AI Voice Calling Interface"
    >
      {/* Subtle Ambient Radial Glows in Deep Teal & Warm Amber */}
      <div className="absolute -top-28 -left-28 w-80 h-80 rounded-full bg-[#134B54]/35 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-28 -right-28 w-80 h-80 rounded-full bg-[#F5B041]/10 blur-3xl pointer-events-none" />

      {showBookingConfirmed && bookedAppointment ? (
        <BookingSuccessCard
          bookedAppointment={bookedAppointment}
          draft={activeDraft}
          language={activeLanguage}
          callDurationLabel={callDurationLabel}
          onStartNewCall={() => void handleStartNewCall()}
          onEndCall={handleCloseVoice}
          formatDateTime={formatCallDateTime}
        />
      ) : showAppointmentReadback && activeDraft ? (
        <AppointmentReadbackCard
          draft={activeDraft}
          language={activeLanguage}
          callDurationLabel={callDurationLabel}
          isAssistantSpeaking={voiceState === 'assistant_speaking' || isPlayingAudio}
          isSubmittingAction={isSubmittingAction}
          waveformCanvasRef={waveformCanvasRef}
          isListening={voiceState === 'listening'}
          onConfirmBooking={handleConfirmBooking}
          onChangeDetails={handleChangeDetails}
          onEndCall={handleEndConversation}
          formatDateTime={formatCallDateTime}
        />
      ) : showStartScreen ? (
        <VoiceStartScreen
          languages={VOICE_LANGUAGES}
          selectedLanguage={selectedLanguage}
          onLanguageChange={onLanguageChange}
          onStartCall={handleStartCall}
          onClose={onClose ? handleCloseVoice : undefined}
          micReadiness={micReadiness}
          wasCallEnded={voiceState === 'ended'}
          voiceProviderUnavailable={voiceProviderUnavailable}
        />
      ) : (
        <VoiceConversationScreen
          voiceState={voiceState as ActiveCallVoiceState}
          callDurationLabel={callDurationLabel}
          isPatientSpeaking={isPatientSpeaking}
          isMuted={isMuted}
          isSpeakerMuted={isSpeakerMuted}
          onToggleMute={handleToggleMute}
          onToggleSpeaker={handleToggleSpeaker}
          onEndCall={handleEndConversation}
          onStopSpeakingNow={stopRecordingAndSubmit}
          onSkipToListening={handleSkipToListening}
          onRetrySession={handleStartCall}
          onCloseToChat={onClose ? handleCloseVoice : undefined}
          waveformCanvasRef={waveformCanvasRef}
          glowRef={glowRef}
          recognizedTranscript={recognizedTranscript}
          assistantResponse={assistantResponse}
          errorMessage={errorMessage}
          errorKind={errorKind}
          selectedLanguage={selectedLanguage}
          detectedTurnLang={detectedTurnLang}
          isPlayingAudio={isPlayingAudio}
          hasReplayAudio={Boolean(currentAudioUrlRef.current)}
          onReplayAudio={handleReplay}
        />
      )}
    </div>
  );
};