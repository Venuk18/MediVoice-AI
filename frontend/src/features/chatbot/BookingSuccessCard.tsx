import React from 'react';
import { Check, Phone, PhoneOff } from 'lucide-react';
import { BookingDraftState, SupportedLanguage } from '../../types/api';

interface BookingSuccessCardProps {
  bookedAppointment: Record<string, any>;
  draft?: BookingDraftState | null;
  language: SupportedLanguage;
  callDurationLabel: string;
  onStartNewCall: () => void;
  onEndCall: () => void;
  formatDateTime: (dtStr?: string | null, lang?: SupportedLanguage) => string;
}

export const BookingSuccessCard: React.FC<BookingSuccessCardProps> = ({
  bookedAppointment,
  draft,
  language,
  callDurationLabel,
  onStartNewCall,
  onEndCall,
  formatDateTime,
}) => {
  const doctorName =
    bookedAppointment.doctor_name || draft?.doctor_name || draft?.selected_doctor_name || 'Doctor';
  const department =
    bookedAppointment.department_name ||
    draft?.specialty ||
    draft?.specialty_or_department ||
    'General Medicine';
  const startTime =
    bookedAppointment.appointment_start_time ||
    draft?.slot_start_time ||
    draft?.selected_slot_time;
  const formattedTime = startTime ? formatDateTime(startTime, language) : 'Confirmed slot';
  const referenceId = bookedAppointment.appointment_id || 'CONFIRMED';
  const patientName = bookedAppointment.patient_name || draft?.patient_name;
  const patientRef = bookedAppointment.patient_reference || draft?.patient_reference;

  return (
    <div className="relative flex flex-1 flex-col items-center justify-between py-4 sm:py-6 max-w-lg mx-auto w-full text-center">
      {/* Header: MediVoice · Call Timer */}
      <div className="w-full">
        <p className="text-xs font-medium text-white/75 tracking-wide font-mono tabular-nums">
          MediVoice · {callDurationLabel}
        </p>
      </div>

      {/* Center Stage: Green Success Animation + Confirmation Details */}
      <div className="w-full flex flex-col items-center my-auto py-5 gap-5">
        <div className="relative flex items-center justify-center">
          <span
            className="absolute h-24 w-24 rounded-full bg-[#2BB673]/25 animate-ping"
            style={{ animationDuration: '2.4s' }}
            aria-hidden="true"
          />
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-[#2BB673] text-white shadow-xl shadow-emerald-950/60 ring-4 ring-[#2BB673]/30">
            <Check className="w-9 h-9 stroke-[3]" />
          </div>
        </div>

        <div className="space-y-1.5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Booking confirmed
          </h2>
          <p className="text-xs sm:text-sm text-white/80 max-w-xs mx-auto leading-relaxed">
            Your appointment is booked. MediVoice has read it back to you.
          </p>
        </div>

        {/* Translucent Dark-Teal Appointment Summary Panel */}
        <div className="w-full rounded-2xl bg-[#0E363C]/95 border border-white/15 p-5 text-left shadow-xl space-y-2">
          <p className="text-[10px] font-bold tracking-[0.16em] uppercase text-teal-200/75">
            Appointment
          </p>

          <p className="text-base sm:text-lg font-bold text-white">
            {doctorName} <span className="font-medium text-white/80">· {department}</span>
          </p>

          <p className="text-xs sm:text-sm text-white/85">{formattedTime}</p>

          {(patientName || patientRef) && (
            <p className="text-xs text-white/75 pt-0.5">
              Patient: <span className="font-semibold text-white">{patientName || patientRef}</span>
              {patientName && patientRef && (
                <span className="ml-1.5 font-mono text-[11px] text-white/60">({patientRef})</span>
              )}
            </p>
          )}

          <p className="pt-1.5 text-xs sm:text-sm font-semibold text-[#F5B041] font-mono">
            Reference: {referenceId}
          </p>
        </div>
      </div>

      {/* Bottom Actions: End Call / Return to Portal + Start New Call */}
      <div className="w-full flex flex-col items-center gap-3 pb-1">
        <button
          type="button"
          onClick={onEndCall}
          className="w-full rounded-full bg-[#F5B041] hover:bg-[#E9A842] px-6 py-3.5 text-sm font-bold text-[#082226] shadow-lg transition-all hover:scale-[1.01] active:scale-95 cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <PhoneOff className="w-4 h-4" />
          <span>End call</span>
        </button>

        <button
          type="button"
          onClick={onStartNewCall}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/75 hover:text-white transition-colors py-1 cursor-pointer"
        >
          <Phone className="w-3.5 h-3.5 text-[#2BB673]" />
          <span>Start New Call</span>
        </button>

        <p className="text-[11px] text-white/45">
          Simulated call · synthetic hospital data
        </p>
      </div>
    </div>
  );
};
