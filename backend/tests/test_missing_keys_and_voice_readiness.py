import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent.adapters import MockReasoningAdapter, create_reasoning_adapter
from app.main import app
from app.services.speech.stt_service import GnaniPrismaSTT, SpeechServiceError
from app.services.speech.tts_service import GnaniTimbreTTS, generate_synthetic_wav


def test_missing_gnani_key_blocks_fake_stt_and_beep_tts_in_runtime(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("TESTING", raising=False)

    wav_bytes = (
        b"RIFF"
        + b"\x00" * 4
        + b"WAVEfmt "
        + b"\x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x80\x3e\x00\x00\x02\x00\x10\x00"
        + b"data"
        + b"\x00" * 100
    )

    stt = GnaniPrismaSTT(api_key="")
    with pytest.raises(SpeechServiceError) as stt_exc:
        stt.transcribe(wav_bytes, language="en", content_type="audio/wav")
    assert stt_exc.value.code == "STT_PROVIDER_NOT_CONFIGURED"
    assert stt_exc.value.status_code == 503

    tts = GnaniTimbreTTS(api_key="")
    with pytest.raises(SpeechServiceError) as tts_exc:
        tts.synthesize("Hello from Aarogya One", language="en")
    assert tts_exc.value.code == "TTS_PROVIDER_NOT_CONFIGURED"
    assert tts_exc.value.status_code == 503


def test_missing_gemini_key_falls_back_gracefully_in_development(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)

    adapter = create_reasoning_adapter(provider="auto", api_key="")
    assert isinstance(adapter, MockReasoningAdapter)


def test_tts_rejects_json_or_empty_payload_even_on_http_200():
    def mock_bad_tts(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=b'{"error":"not audio"}',
            headers={"Content-Type": "application/json"},
        )

    client = httpx.Client(transport=httpx.MockTransport(mock_bad_tts))
    tts = GnaniTimbreTTS(api_key="live-key", http_client=client)
    with pytest.raises(SpeechServiceError) as exc_info:
        tts.synthesize("Checking invalid audio payload", language="en")
    assert exc_info.value.code == "INVALID_PROVIDER_RESPONSE"
    assert exc_info.value.status_code == 502


def test_stt_provider_failure_raises_structured_error():
    def mock_fail_stt(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"detail": "Upstream STT down"})

    client = httpx.Client(transport=httpx.MockTransport(mock_fail_stt))
    stt = GnaniPrismaSTT(api_key="live-key", http_client=client)
    with pytest.raises(SpeechServiceError) as exc_info:
        stt.transcribe(generate_synthetic_wav(0.2), language="en", content_type="audio/wav")
    assert exc_info.value.code == "PROVIDER_ERROR"
    assert exc_info.value.status_code == 500


def test_tts_provider_failure_raises_structured_error():
    def mock_fail_tts(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, json={"detail": "Upstream TTS down"})

    client = httpx.Client(transport=httpx.MockTransport(mock_fail_tts))
    tts = GnaniTimbreTTS(api_key="live-key", http_client=client)
    with pytest.raises(SpeechServiceError) as exc_info:
        tts.synthesize("Testing TTS upstream error", language="en")
    assert exc_info.value.code == "PROVIDER_ERROR"
    assert exc_info.value.status_code == 502


def test_real_provider_stt_and_tts_responses_succeed():
    def mock_stt(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"full_transcript": "Need cardiology appointment", "language_code": "en-IN", "confidence": 0.96},
        )

    valid_wav = generate_synthetic_wav(0.5)

    def mock_tts(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        assert payload["language"] == "en-IN"
        return httpx.Response(200, content=valid_wav, headers={"Content-Type": "audio/wav"})

    stt = GnaniPrismaSTT(api_key="live-key", http_client=httpx.Client(transport=httpx.MockTransport(mock_stt)))
    stt_res = stt.transcribe(valid_wav, language="en", content_type="audio/wav")
    assert stt_res["transcript"] == "Need cardiology appointment"

    tts = GnaniTimbreTTS(api_key="live-key", http_client=httpx.Client(transport=httpx.MockTransport(mock_tts)))
    tts_res = tts.synthesize("Your appointment is confirmed.", language="en")
    assert tts_res == valid_wav


def test_backend_starts_and_reports_health_and_unconfigured_voice(monkeypatch):
    monkeypatch.setattr("app.api.v1.voice.settings.GNANI_API_KEY", "")
    client = TestClient(app)

    health_resp = client.get("/")
    assert health_resp.status_code == 200
    assert health_resp.json()["status"] == "healthy"

    cfg_resp = client.get("/api/v1/voice/config")
    assert cfg_resp.status_code == 200
    assert cfg_resp.json()["live_gnani_configured"] is False


def test_docker_configuration_has_safe_defaults_without_env():
    repo_root = Path(__file__).resolve().parents[2]
    compose_text = (repo_root / "docker-compose.yml").read_text(encoding="utf-8")
    assert "sqlite:////app/data/medivoice.db" in compose_text
    assert "GEMINI_ENABLE_FALLBACK: ${GEMINI_ENABLE_FALLBACK:-true}" in compose_text
    assert "AI_PROVIDER: ${AI_PROVIDER:-auto}" in compose_text
    assert "3000:80" in compose_text
    assert (repo_root / ".dockerignore").exists()
    assert (repo_root / "backend" / ".dockerignore").exists()
    assert (repo_root / "frontend" / ".dockerignore").exists()
