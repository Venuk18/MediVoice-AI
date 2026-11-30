from app.agent.conversation_manager import ConversationManager
from app.agent.adapters import MockReasoningAdapter
from app.agent.language_resolver import resolve_adaptive_language_with_details
from app.agent.schemas import ConfirmationStatus, ConversationStep
from app.services.speech.tts_service import GnaniTimbreTTS, clear_greeting_cache, is_fixed_greeting


def test_short_english_acknowledgments_retain_english():
    for text, stt_lang in [
        ("yeah", "hi"),
        ("yes", "te"),
        ("okay", "ta"),
        ("no", "kn"),
        ("right", "hi"),
    ]:
        res = resolve_adaptive_language_with_details(
            text,
            current_session_language="en",
            language_mode="auto",
            stt_detected_language=stt_lang,
            stt_confidence=0.92,
        )
        assert res["resolved_language"] == "en", f"Expected 'en' for {text!r}, got {res}"


def test_stt_misrecognized_short_tokens_retain_english():
    for text, stt_lang in [
        ("या", "hi"),
        ("हाँ", "hi"),
        ("ओके", "hi"),
        ("యా", "te"),
        ("సరే", "te"),
        ("ஆம்", "ta"),
        ("ಸರಿ", "kn"),
    ]:
        res = resolve_adaptive_language_with_details(
            text,
            current_session_language="en",
            language_mode="auto",
            stt_detected_language=stt_lang,
            stt_confidence=0.88,
        )
        assert res["resolved_language"] == "en", f"Short token {text!r} flipped language: {res}"


def test_indic_acknowledgments_retain_existing_conversation_language():
    cases = [
        ("hi", "हाँ"),
        ("hi", "ठीक है"),
        ("te", "సరే"),
        ("te", "అవును"),
        ("ta", "சரி"),
        ("ta", "ஆம்"),
        ("kn", "ಸರಿ"),
        ("kn", "ಹೌದು"),
    ]
    for active_lang, ack in cases:
        res = resolve_adaptive_language_with_details(
            ack,
            current_session_language=active_lang,
            language_mode="auto",
            stt_detected_language="en",
        )
        assert res["resolved_language"] == active_lang, f"Expected {active_lang} for {ack!r}, got {res}"


def test_complete_telugu_and_hindi_utterances_switch_language():
    te_res = resolve_adaptive_language_with_details(
        "నాకు గుండె నొప్పిగా ఉంది",
        current_session_language="en",
        language_mode="auto",
    )
    assert te_res["resolved_language"] == "te"

    hi_res = resolve_adaptive_language_with_details(
        "मुझे सीने में दर्द है",
        current_session_language="en",
        language_mode="auto",
    )
    assert hi_res["resolved_language"] == "hi"


def test_genuine_code_switching_and_explicit_selection_work():
    code_switch = resolve_adaptive_language_with_details(
        "Dr. Rajesh Sharma గారితో appointment కావాలి",
        current_session_language="en",
        language_mode="auto",
    )
    assert code_switch["resolved_language"] == "te"

    explicit = resolve_adaptive_language_with_details(
        "speak in Tamil",
        current_session_language="en",
        language_mode="auto",
    )
    assert explicit["resolved_language"] == "ta"
    assert explicit["active_mode"] == "manual"


def test_short_acknowledgment_does_not_bypass_booking_confirmation(db_session):
    cm = ConversationManager(adapter=MockReasoningAdapter())
    sess_id = "test-phase1c-booking-safety"
    r1 = cm.process_message(db_session, "yeah", session_id=sess_id)
    assert r1.language == "en"
    assert r1.step != ConversationStep.BOOKED
    assert r1.confirmation_status != ConfirmationStatus.CONFIRMED
    assert r1.booked_appointment is None


def test_spoken_waiting_messages_are_statically_cached_for_tts():
    clear_greeting_cache()
    tts = GnaniTimbreTTS(api_key="")
    phrases = {
        "en": "Please wait while I process your request.",
        "te": "దయచేసి వేచి ఉండండి. మీ అభ్యర్థనను పరిశీలిస్తున్నాను.",
        "hi": "कृपया प्रतीक्षा करें। मैं आपकी बात समझकर प्रक्रिया कर रहा हूँ।",
        "ta": "தயவுசெய்து காத்திருக்கவும். உங்கள் கோரிக்கையை செயல்படுத்துகிறேன்.",
        "kn": "ದಯವಿಟ್ಟು ಕಾಯಿರಿ. ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಪ್ರಕ್ರಿಯೆಗೊಳಿಸುತ್ತಿದ್ದೇನೆ.",
    }
    for lang, phrase in phrases.items():
        assert is_fixed_greeting(phrase) is True
        audio1 = tts.synthesize(phrase, language=lang)
        audio2 = tts.synthesize(phrase, language=lang)
        assert len(audio1) > 44
        assert audio1 == audio2
