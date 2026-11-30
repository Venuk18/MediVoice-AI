import React from 'react';
import { Check, Edit3, Loader2, PhoneOff, Volume2 } from 'lucide-react';
import { BookingDraftState, SupportedLanguage } from '../../types/api';

interface AppointmentReadbackCardProps {
  draft: BookingDraftState;
  language: SupportedLanguage;
  callDurationLabel: string;
  isAssistantSpeaking: boolean;
  isSubmittingAction: boolean;
  waveformCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  isListening: boolean;
  onConfirmBooking: () => void;
  onChangeDetails: () => void;
  onEndCall: () => void;
  formatDateTime: (dtStr?: string | null, lang?: SupportedLanguage) => string;
}

export const AppointmentReadbackCard: React.FC<AppointmentReadbackCardProps> = ({
  draft,
  language,
  callDurationLabel,
  isAssistantSpeaking,
  isSubmittingAction,
  waveformCanvasRef,
  isListening,
  onConfirmBooking,
  onChangeDetails,
  onEndCall,
  formatDateTime,
}) => {
  const doctorName = draft.doctor_name || draft.selected_doctor_name || 'Assigned Specialist';
  const specialty = draft.specialty || draft.specialty_or_department || 'Consultation';
  const slotTime = draft.slot_start_time || draft.selected_slot_time;
  const formattedSlot = slotTime ? formatDateTime(slotTime, language) : 'Selected slot';
  const patientLabel = draft.patient_name || draft.patient_reference || 'Patient';

  return (
    <div className="relative flex flex-1 flex-col items-center justify-between py-4 sm:py-6 max-w-lg mx-auto w-full">
      {/* Header: MediVoice · Call Timer */}
      <div className="w-full text-center">
        <p className="text-xs font-medium text-white/75 tracking-wide font-mono tabular-nums">
          MediVoice · {callDurationLabel}
        </p>
      </div>

      {/* Center Stage: Spoken Status + White Appointment Card + Actions */}
      <div className="w-full flex flex-col items-center text-center my-auto py-4 gap-4">
        {/* Spoken Read-back Status */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2">
            {isAssistantSpeaking && (
              <Volume2 className="w-3.5 h-3.5 text-[#F5B041] animate-pulse" />
            )}
            <span className="text-xs font-bold tracking-[0.2em] uppercase text-[#F5B041]">
              {isAssistantSpeaking
                ? 'SPEAKING'
                : isSubmittingAction
                ? 'CONFIRMING'
                : 'AWAITING CONFIRMATION'}
            </span>
          </div>

          {/* Live Waveform when listening, or subtle speaking bars */}
          <div className="flex items-center justify-center min-h-[44px]">
            {isListening ? (
              <canvas
                ref={waveformCanvasRef}
                width={180}
                height={44}
                className="w-44 h-11"
                aria-label="Listening for confirmation"
                role="img"
              />
            ) : (
              <div className="flex items-center gap-1.5 h-10" aria-hidden="true">
                {[14, 24, 34, 22, 32, 26, 16].map((h, i) => (
                  <span
                    key={i}
                    className={`w-1.5 rounded-full bg-[#F5B041] ${
                      isAssistantSpeaking ? 'animate-pulse' : 'opacity-70'
                    }`}
                    style={{
                      height: `${h}px`,
                      animationDelay: `${i * 90}ms`,
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight leading-snug">
          Please confirm your booking
        </h2>

        {/* White Rounded Appointment Read-back Card */}
        <div className="w-full rounded-2xl bg-white text-[#102A30] p-5 sm:p-6 text-left shadow-2xl border border-slate-100 space-y-4">
          <div>
            <p className="text-[10px] font-bold tracking-[0.14em] uppercase text-slate-500">
              Doctor
            </p>
            <p className="mt-0.5 text-base sm:text-lg font-bold text-[#0B2B30]">
              {doctorName} <span className="font-medium text-slate-600">· {specialty}</span>
            </p>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <p className="text-[10px] font-bold tracking-[0.14em] uppercase text-slate-500">
              Date and Time
            </p>
            <p className="mt-0.5 text-sm sm:text-base font-bold text-[#0B2B30]">
              {formattedSlot}
            </p>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <p className="text-[10px] font-bold tracking-[0.14em] uppercase text-slate-500">
              Patient
            </p>
            <p className="mt-0.5 text-sm sm:text-base font-bold text-[#0B2B30]">
              {patientLabel}
              {draft.patient_name && draft.patient_reference && (
                <span className="ml-2 font-mono text-xs font-semibold text-slate-500">
                  ({draft.patient_reference})
                </span>
              )}
            </p>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-white/85">
          Say <span className="font-bold text-[#F5B041]">“Yes”</span> to confirm, or{' '}
          <span className="font-bold text-[#F5B041]">“Change”</span> to pick another slot.
        </p>

        {/* Explicit Confirmation & Change Actions */}
        <div className="w-full flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
          <button
            type="button"
            disabled={isSubmittingAction}
            onClick={onConfirmBooking}
            className="w-full sm:w-auto flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-[#2BB673] hover:bg-[#25A265] disabled:opacity-60 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-950/40 transition-all hover:scale-[1.02] active:scale-95 cursor-pointer"
          >
            {isSubmittingAction ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>Confirm Booking</span>
          </button>

          <button
            type="button"
            disabled={isSubmittingAction}
            onClick={onChangeDetails}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-60 px-5 py-3 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            <Edit3 className="w-4 h-4 text-[#F5B041]" />
            <span>Change Details</span>
          </button>
        </div>
      </div>

      {/* Bottom End Call Button */}
      <div className="w-full flex flex-col items-center pt-2">
        <button
          type="button"
          onClick={onEndCall}
          className="flex h-14 w-14 flex-col items-center justify-center rounded-full bg-[#D94A4A] hover:bg-[#C63D3D] text-white shadow-xl shadow-rose-950/50 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
          aria-label="End Call"
        >
          <PhoneOff className="w-4 h-4" />
          <span className="text-[10px] font-bold mt-0.5">End</span>
        </button>
      </div>
    </div>
  );
};
