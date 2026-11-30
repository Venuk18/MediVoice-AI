import React from 'react';
import {
  AlertCircle,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { SupportedLanguage, VoiceLanguagePreference } from '../../types/api';

export type ActiveCallVoiceState =
  | 'starting_conversation'
  | 'speaking_greeting'
  | 'listening'
  | 'processing_speech'
  | 'assistant_speaking'
  | 'permission_denied'
  | 'service_unavailable';

export type VoiceErrorKind =
  | 'provider_unavailable'
  | 'transcription_failed'
  | 'speech_failed'
  | null;

interface VoiceConversationScreenProps {
  voiceState: ActiveCallVoiceState;
  callDurationLabel: string;
  isPatientSpeaking: boolean;
  isMuted: boolean;
  isSpeakerMuted: boolean;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onEndCall: () => void;
  onStopSpeakingNow: () => void;
  onSkipToListening: () => void;
  onRetrySession: () => void;
  onCloseToChat?: () => void;
  waveformCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  glowRef: React.RefObject<HTMLDivElement | null>;
  recognizedTranscript: string;
  assistantResponse: string;
  errorMessage: string | null;
  errorKind?: VoiceErrorKind;
  selectedLanguage: VoiceLanguagePreference;
  detectedTurnLang: SupportedLanguage | null;
  isPlayingAudio: boolean;
  hasReplayAudio: boolean;
  onReplayAudio: () => void;
}

export const VoiceConversationScreen: React.FC<VoiceConversationScreenProps> = ({
  voiceState,
  callDurationLabel,
  isPatientSpeaking,
  isMuted,
  isSpeakerMuted,
  onToggleMute,
  onToggleSpeaker,
  onEndCall,
  onStopSpeakingNow,
  onSkipToListening,
  onRetrySession,
  onCloseToChat,
  waveformCanvasRef,
  glowRef,
  recognizedTranscript,
  assistantResponse,
  errorMessage,
  errorKind = null,
  isPlayingAudio,
  hasReplayAudio,
  onReplayAudio,
}) => {
  const statusLabel =
    voiceState === 'starting_conversation'
      ? 'CONNECTING'
      : voiceState === 'speaking_greeting'
      ? 'SPEAKING'
      : voiceState === 'processing_speech'
      ? 'PROCESSING'
      : voiceState === 'assistant_speaking'
      ? 'SPEAKING'
      : voiceState === 'permission_denied'
      ? 'MIC BLOCKED'
      : voiceState === 'service_unavailable'
      ? errorKind === 'transcription_failed'
        ? 'TRANSCRIPTION FAILED'
        : errorKind === 'speech_failed'
        ? 'SPEECH FAILED'
        : 'UNAVAILABLE'
      : isMuted
      ? 'MUTED'
      : isPatientSpeaking
      ? 'SPEAKING'
      : 'LISTENING';

  const statusColorClass =
    voiceState === 'permission_denied' || voiceState === 'service_unavailable'
      ? 'text-rose-300'
      : voiceState === 'processing_speech'
      ? 'text-teal-200'
      : 'text-[#F5B041]';

  return (
    <div className="relative flex flex-1 flex-col items-center justify-between py-4 sm:py-6 max-w-lg mx-auto w-full">
      {/* Header: Brand + Live Call Timer */}
      <div className="w-full flex flex-col items-center text-center gap-1">
        <div className="w-full flex items-center justify-between">
          <div className="w-8" />
          <p className="text-xs font-medium text-white/70 tracking-wide">
            MediVoice · Aarogya One
          </p>
          {onCloseToChat ? (
            <button
              type="button"
              onClick={onCloseToChat}
              className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white transition-colors cursor-pointer"
              title="Return to text chat (Esc)"
              aria-label="Return to text chat"
            >
              <MessageSquare className="w-3.5 h-3.5" />
            </button>
          ) : (
            <div className="w-8" />
          )}
        </div>
        <p className="font-mono text-2xl sm:text-3xl font-bold tracking-wider text-white tabular-nums">
          {callDurationLabel}
        </p>
      </div>

      {/* Center Stage: Status + Live Waveform + Transcript & Reply Cards */}
      <div className="w-full flex flex-col items-center text-center my-auto py-4 gap-5">
        <div className="flex items-center gap-2">
          {voiceState === 'listening' && !isMuted && (
            <span
              className={`h-2 w-2 rounded-full ${
                isPatientSpeaking ? 'bg-[#2BB673] animate-ping' : 'bg-[#F5B041] animate-pulse'
              }`}
            />
          )}
          {voiceState === 'processing_speech' && (
            <Loader2 className="w-3.5 h-3.5 text-teal-200 animate-spin" />
          )}
          <span className={`text-xs font-bold tracking-[0.2em] uppercase ${statusColorClass}`}>
            {statusLabel}
          </span>
        </div>

        {/* Live Waveform / State Indicator */}
        <div className="relative flex items-center justify-center min-h-[76px] w-full">
          <div
            ref={glowRef}
            className="absolute w-40 h-20 rounded-full bg-[#F5B041]/15 blur-2xl transition-transform duration-150 pointer-events-none"
            style={{ transform: 'scale(1)' }}
          />

          {voiceState === 'listening' ? (
            <canvas
              ref={waveformCanvasRef}
              width={220}
              height={68}
              className="relative z-10 w-56 h-[68px]"
              aria-label={isPatientSpeaking ? 'Patient speaking detected' : 'Microphone listening'}
              role="img"
            />
          ) : voiceState === 'starting_conversation' || voiceState === 'processing_speech' ? (
            <div className="relative z-10 flex flex-col items-center gap-2">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0F3A40] border border-[#F5B041]/35">
                <Loader2 className="w-7 h-7 text-[#F5B041] animate-spin" />
              </div>
              <p className="text-xs text-white/75">
                {voiceState === 'starting_conversation'
                  ? 'Connecting to Aarogya One Hospital...'
                  : 'Understanding your request...'}
              </p>
            </div>
          ) : voiceState === 'speaking_greeting' || voiceState === 'assistant_speaking' ? (
            <div className="relative z-10 flex flex-col items-center gap-2">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0F3A40] border border-[#F5B041]/45 shadow-lg shadow-amber-500/10">
                <Volume2 className="w-7 h-7 text-[#F5B041] animate-pulse" />
              </div>
              {voiceState === 'speaking_greeting' && (
                <button
                  type="button"
                  onClick={onSkipToListening}
                  className="text-xs font-semibold text-[#F5B041] hover:underline cursor-pointer"
                >
                  Tap to speak now
                </button>
              )}
            </div>
          ) : voiceState === 'permission_denied' ? (
            <div className="relative z-10 bg-rose-500/15 border border-rose-400/35 rounded-2xl p-4 max-w-sm">
              <div className="flex items-center justify-center gap-2 text-rose-200 font-semibold text-sm mb-1">
                <ShieldAlert className="w-4 h-4" />
                <span>Microphone Permission Required</span>
              </div>
              <p className="text-xs text-rose-100/90 leading-relaxed">
                {errorMessage || 'Please allow microphone access in your browser and tap Retry.'}
              </p>
              <button
                type="button"
                onClick={onRetrySession}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#F5B041] px-4 py-1.5 text-xs font-bold text-[#082226] hover:bg-[#eab04f] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Allow & Retry</span>
              </button>
            </div>
          ) : (
            <div className="relative z-10 bg-rose-500/15 border border-rose-400/35 rounded-2xl p-4 max-w-sm">
              <div className="flex items-center justify-center gap-2 text-rose-200 font-semibold text-sm mb-1">
                <WifiOff className="w-4 h-4" />
                <span>
                  {errorKind === 'transcription_failed'
                    ? 'Transcription Failed'
                    : errorKind === 'speech_failed'
                    ? 'Speech Generation Failed'
                    : 'Voice Provider Unavailable'}
                </span>
              </div>
              <p className="text-xs text-rose-100/90 leading-relaxed">
                {errorMessage || 'Unable to reach the voice service. Please retry or use text chat.'}
              </p>
              <button
                type="button"
                onClick={onRetrySession}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#F5B041] px-4 py-1.5 text-xs font-bold text-[#082226] hover:bg-[#eab04f] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry Call</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline VAD / Non-fatal Error Feedback */}
        {errorMessage && voiceState === 'listening' && !isPatientSpeaking && (
          <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200 text-xs font-medium">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#F5B041]" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* YOU SAID Card */}
        {recognizedTranscript && (
          <div className="w-full rounded-2xl bg-[#0E363C]/90 border border-white/10 p-4 text-left shadow-lg">
            <p className="text-[10px] font-bold tracking-[0.16em] uppercase text-teal-200/75 mb-1.5">
              You said
            </p>
            <p className="text-sm sm:text-base font-medium text-white leading-relaxed">
              {recognizedTranscript}
            </p>
          </div>
        )}

        {/* Assistant Response Card */}
        {assistantResponse &&
          (voiceState === 'assistant_speaking' ||
            voiceState === 'listening' ||
            voiceState === 'processing_speech' ||
            voiceState === 'speaking_greeting') && (
            <div className="w-full rounded-2xl bg-[#0B2D33]/90 border border-[#F5B041]/25 p-4 text-left shadow-lg">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <p className="text-[10px] font-bold tracking-[0.16em] uppercase text-[#F5B041]">
                  MediVoice
                  {isPlayingAudio ? ' · Speaking' : ''}
                </p>
                <div className="flex items-center gap-1.5">
                  {hasReplayAudio && voiceState !== 'processing_speech' && (
                    <button
                      type="button"
                      onClick={onReplayAudio}
                      className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors cursor-pointer"
                      aria-label="Replay assistant audio"
                      title="Replay audio"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {voiceState === 'assistant_speaking' && (
                    <button
                      type="button"
                      onClick={onSkipToListening}
                      className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Speak now
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs sm:text-sm text-white/90 leading-relaxed">
                {assistantResponse}
              </p>
            </div>
          )}

        {voiceState === 'listening' && isPatientSpeaking && (
          <button
            type="button"
            onClick={onStopSpeakingNow}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 px-4 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            <Square className="w-3 h-3 fill-[#F5B041] text-[#F5B041]" />
            <span>Send now</span>
          </button>
        )}
      </div>

      {/* Bottom Telephone Controls: Mute · End · Speaker */}
      <div className="w-full flex flex-col items-center gap-3 pt-2">
        <div className="flex items-center justify-center gap-5 sm:gap-7">
          <button
            type="button"
            onClick={onToggleMute}
            className={`flex h-14 w-14 flex-col items-center justify-center rounded-full border transition-all cursor-pointer ${
              isMuted
                ? 'bg-[#F5B041] border-[#F5B041] text-[#082226]'
                : 'bg-[#10383F] hover:bg-[#15454E] border-white/15 text-white'
            }`}
            aria-pressed={isMuted}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span className="text-[10px] font-semibold mt-0.5">
              {isMuted ? 'Muted' : 'Mute'}
            </span>
          </button>

          <button
            type="button"
            onClick={onEndCall}
            className="flex h-16 w-16 flex-col items-center justify-center rounded-full bg-[#D94A4A] hover:bg-[#C63D3D] text-white shadow-xl shadow-rose-950/50 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
            aria-label="End Call"
          >
            <PhoneOff className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-0.5">End</span>
          </button>

          <button
            type="button"
            onClick={onToggleSpeaker}
            className={`flex h-14 w-14 flex-col items-center justify-center rounded-full border transition-all cursor-pointer ${
              isSpeakerMuted
                ? 'bg-white/20 border-white/30 text-white/70'
                : 'bg-[#10383F] hover:bg-[#15454E] border-white/15 text-white'
            }`}
            aria-pressed={!isSpeakerMuted}
            aria-label={isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
          >
            {isSpeakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span className="text-[10px] font-semibold mt-0.5">Speaker</span>
          </button>
        </div>

        <p className="text-[11px] text-white/45 text-center">
          Speak naturally · Automatically sends after you pause
        </p>
      </div>
    </div>
  );
};
