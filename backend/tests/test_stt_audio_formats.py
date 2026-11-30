import pytest

from app.services.speech.stt_service import SpeechServiceError, convert_audio_to_wav
from app.services.speech.tts_service import generate_synthetic_wav


def test_wav_bytes_passthrough_without_ffmpeg():
    wav = generate_synthetic_wav(0.2)
    out_bytes, filename, mime = convert_audio_to_wav(wav, "audio/wav")
    assert out_bytes == wav
    assert filename == "patient_recording.wav"
    assert mime == "audio/wav"


def test_supported_non_wav_preserves_extension_when_ffmpeg_unavailable(monkeypatch):
    monkeypatch.setitem(__import__("sys").modules, "imageio_ffmpeg", None)

    ogg_bytes = b"OggS" + b"\x00" * 100
    out_bytes, filename, mime = convert_audio_to_wav(ogg_bytes, "audio/ogg;codecs=opus")
    assert out_bytes == ogg_bytes
    assert filename == "patient_recording.ogg"
    assert mime == "audio/ogg"

    m4a_bytes = b"\x00\x00\x00\x20ftypM4A " + b"\x00" * 100
    out_m4a, m4a_name, m4a_mime = convert_audio_to_wav(m4a_bytes, "audio/mp4")
    assert out_m4a == m4a_bytes
    assert m4a_name == "patient_recording.m4a"
    assert m4a_mime == "audio/mp4"


def test_webm_without_ffmpeg_raises_clear_415_error(monkeypatch):
    monkeypatch.setitem(__import__("sys").modules, "imageio_ffmpeg", None)
    webm_bytes = b"\x1a\x45\xdf\xa3" + b"\x00" * 100

    with pytest.raises(SpeechServiceError) as exc_info:
        convert_audio_to_wav(webm_bytes, "audio/webm;codecs=opus")

    assert exc_info.value.code == "UNSUPPORTED_AUDIO_FORMAT"
    assert exc_info.value.status_code == 415
