import React from 'react';
import { MessageSquare, Mic, Phone, ShieldAlert, X } from 'lucide-react';
import { VoiceLanguagePreference } from '../../types/api';

export type MicPermissionReadiness = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface VoiceLanguageOptionItem {
  code: VoiceLanguagePreference;
  locale: string;
  name: string;
  native: string;
}

interface VoiceStartScreenProps {
  languages: VoiceLanguageOptionItem[];
  selectedLanguage: VoiceLanguagePreference;
  onLanguageChange: (lang: VoiceLanguagePreference) => void;
  onStartCall: () => void;
  onClose?: () => void;
  micReadiness: MicPermissionReadiness;
  wasCallEnded?: boolean;
  voiceProviderUnavailable?: boolean;
}

const STATIC_WAVE_BARS = [14, 24, 34, 22, 30];

export const VoiceStartScreen: React.FC<VoiceStartScreenProps> = ({
  languages,
  selectedLanguage,
  onLanguageChange,
  onStartCall,
  onClose,
  micReadiness,
  wasCallEnded = false,
  voiceProviderUnavailable = false,
}) => {
  // Display the 5 primary hospital languages prominently in the reference order
  const primaryLanguages = languages.filter((l) => l.code !== 'auto');
  const displayOrder: VoiceLanguagePreference[] = ['te', 'hi', 'ta', 'kn', 'en'];
  const orderedLanguages = displayOrder
    .map((code) => primaryLanguages.find((l) => l.code === code))
    .filter((item): item is VoiceLanguageOptionItem => Boolean(item));

  return (
    <div className="relative flex flex-1 flex-col items-center justify-between py-4 sm:py-6 text-center max-w-lg mx-auto w-full">
      {/* Top Bar: Branding + Optional Close */}
      <div className="w-full flex items-center justify-between">
        <div className="w-9" />
        <p className="text-[11px] sm:text-xs font-bold tracking-[0.22em] uppercase text-[#F5B041]">
          Aarogya One Hospital
        </p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white/75 hover:text-white transition-colors cursor-pointer"
            aria-label="Return to text chat"
            title="Return to text chat (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <div className="w-9" />
        )}
      </div>

      {/* Center Stage: Voice Identity Halo + Title + Languages */}
      <div className="flex flex-col items-center my-auto py-6">
        {/* Concentric Dark-Teal Halo with Amber Equalizer Icon */}
        <div className="relative flex items-center justify-center mb-7">
          <div className="w-44 h-44 sm:w-48 sm:h-48 rounded-full bg-[#0F3A40]/50 flex items-center justify-center border border-white/5">
            <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-full bg-[#13464D]/75 flex items-center justify-center border border-white/10 shadow-inner">
              <div
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-[#18545C] flex items-center justify-center gap-1.5 shadow-lg border border-[#F5B041]/25"
                aria-hidden="true"
              >
                {STATIC_WAVE_BARS.map((height, idx) => (
                  <span
                    key={idx}
                    className="w-1.5 rounded-full bg-[#F5B041] transition-all duration-300"
                    style={{ height: `${height}px` }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          MediVoice
        </h2>

        <p className="mt-3 text-sm sm:text-base text-slate-200/85 max-w-xs leading-relaxed">
          Just say what you need.
          <br />
          Book a doctor by talking.
        </p>

        {/* Five Supported Languages + Auto-Detect Option */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-2 gap-y-2 px-2">
          {orderedLanguages.map((lang, idx) => {
            const isSelected = selectedLanguage === lang.code;
            return (
              <React.Fragment key={lang.code}>
                <button
                  type="button"
                  onClick={() => onLanguageChange(lang.code)}
                  className={`px-2 py-1 rounded-full text-xs sm:text-sm font-medium transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#F5B041]/20 text-[#F5B041] ring-1 ring-[#F5B041]/60'
                      : 'text-[#F5B041]/85 hover:text-[#F5B041] hover:bg-white/5'
                  }`}
                  aria-pressed={isSelected}
                >
                  {lang.native}
                </button>
                {idx < orderedLanguages.length - 1 && (
                  <span className="text-[#F5B041]/40 text-xs select-none" aria-hidden="true">
                    ·
                  </span>
                )}
              </React.Fragment>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onLanguageChange('auto')}
          className={`mt-2.5 text-[11px] font-medium px-3 py-1 rounded-full transition-colors cursor-pointer ${
            selectedLanguage === 'auto'
              ? 'bg-white/15 text-teal-200 border border-teal-300/30'
              : 'text-white/55 hover:text-white/85'
          }`}
        >
          {selectedLanguage === 'auto'
            ? 'Auto-detect language active'
            : 'Or use Auto-detect'}
        </button>
      </div>

      {/* Bottom Stage: Start Call CTA, Mic Readiness & Disclaimer */}
      <div className="w-full flex flex-col items-center gap-3 pb-2">
        {wasCallEnded && (
          <p className="text-xs font-medium text-teal-200/85">
            Previous call ended. Tap below to start a new call.
          </p>
        )}

        <button
          type="button"
          onClick={onStartCall}
          className="group relative flex h-16 w-16 sm:h-18 sm:w-18 items-center justify-center rounded-full bg-[#2BB673] hover:bg-[#25A265] text-white shadow-xl shadow-emerald-950/60 ring-4 ring-[#2BB673]/25 transition-all duration-200 hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#F5B041] cursor-pointer"
          aria-label="Start Call"
        >
          <Phone className="w-7 h-7 fill-white/15 transition-transform group-hover:rotate-6" />
        </button>

        <span className="text-sm font-semibold text-white tracking-wide">
          Tap to call
        </span>

        {/* Microphone Permission Readiness State */}
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-white/70">
          {voiceProviderUnavailable ? (
            <>
              <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span className="text-amber-200">
                Voice provider not configured (GNANI_API_KEY missing) — text chat remains available
              </span>
            </>
          ) : micReadiness === 'denied' ? (
            <>
              <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span className="text-rose-200">
                Microphone blocked in browser settings — allow access when prompted
              </span>
            </>
          ) : micReadiness === 'unsupported' ? (
            <>
              <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span className="text-amber-200">
                Browser audio recording unavailable — use Chrome, Edge, or Firefox
              </span>
            </>
          ) : micReadiness === 'granted' ? (
            <>
              <Mic className="w-3.5 h-3.5 text-[#2BB673] shrink-0" />
              <span className="text-emerald-200/90">Microphone ready</span>
            </>
          ) : (
            <>
              <Mic className="w-3.5 h-3.5 text-[#F5B041] shrink-0" />
              <span>Microphone permission requested when call starts</span>
            </>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="mt-1 inline-flex items-center gap-1.5 text-xs text-white/60 hover:text-white transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Switch to text chat</span>
          </button>
        )}

        <p className="mt-1 text-[11px] text-white/45">
          Simulated call · synthetic hospital data
        </p>
      </div>
    </div>
  );
};
