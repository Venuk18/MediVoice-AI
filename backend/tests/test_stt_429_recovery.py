import json
from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.services.speech.stt_service import GnaniPrismaSTT, SpeechServiceError


def _make_response(status_code: int, payload: dict | None = None, headers: dict | None = None, text: str | None = None) -> httpx.Response:
    content = json.dumps(payload).encode("utf-8") if payload is not None else (text or "").encode("utf-8")
    return httpx.Response(
        status_code=status_code,
        headers=headers or {},
        content=content,
        request=httpx.Request("POST", "https://api.vachana.ai/stt/v3"),
    )


def test_stt_transient_429_retries_once_and_succeeds():
    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.side_effect = [
        _make_response(429, {"detail": "Too many requests"}, headers={"Retry-After": "0.35"}),
        _make_response(200, {"full_transcript": "Book cardiology", "language_code": "en-IN", "confidence": 0.94}),
    ]
    stt = GnaniPrismaSTT(api_key="test-key", http_client=mock_client)

    with patch("app.services.speech.stt_service.time.sleep") as mock_sleep:
        result = stt.transcribe(b"RIFF" + b"\x00" * 1600, content_type="audio/wav", language="en")

    assert result["transcript"] == "Book cardiology"
    assert mock_client.post.call_count == 2
    mock_sleep.assert_called_once_with(0.35)


def test_stt_consecutive_429s_stop_after_one_retry():
    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.side_effect = [
        _make_response(429, {"detail": "Rate limit exceeded"}),
        _make_response(429, {"detail": "Still rate limited"}),
    ]
    stt = GnaniPrismaSTT(api_key="test-key", http_client=mock_client)

    with patch("app.services.speech.stt_service.time.sleep") as mock_sleep, pytest.raises(SpeechServiceError) as exc_info:
        stt.transcribe(b"RIFF" + b"\x00" * 1600, content_type="audio/wav", language="en")

    assert exc_info.value.status_code == 429
    assert exc_info.value.code == "RATE_LIMIT_EXCEEDED"
    assert mock_client.post.call_count == 2
    mock_sleep.assert_called_once()
    delay = mock_sleep.call_args[0][0]
    assert 0.6 <= delay <= 1.0


def test_stt_permanent_quota_429_is_not_retried():
    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.return_value = _make_response(429, {"error": "insufficient_quota: billing limit reached"})
    stt = GnaniPrismaSTT(api_key="test-key", http_client=mock_client)

    with patch("app.services.speech.stt_service.time.sleep") as mock_sleep, pytest.raises(SpeechServiceError) as exc_info:
        stt.transcribe(b"RIFF" + b"\x00" * 1600, content_type="audio/wav", language="en")

    assert exc_info.value.status_code == 429
    assert exc_info.value.code == "RATE_LIMIT_EXCEEDED"
    assert mock_client.post.call_count == 1
    mock_sleep.assert_not_called()


@pytest.mark.parametrize("status_code", [401, 403])
def test_stt_auth_failure_not_retried(status_code: int):
    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.return_value = _make_response(status_code, {"detail": "Unauthorized"})
    stt = GnaniPrismaSTT(api_key="bad-key", http_client=mock_client)

    with patch("app.services.speech.stt_service.time.sleep") as mock_sleep, pytest.raises(SpeechServiceError) as exc_info:
        stt.transcribe(b"RIFF" + b"\x00" * 1600, content_type="audio/wav", language="en")

    assert exc_info.value.status_code == status_code
    assert exc_info.value.code == "AUTHENTICATION_FAILURE"
    assert mock_client.post.call_count == 1
    mock_sleep.assert_not_called()


def test_stt_retry_after_clamped_to_bounds():
    low = _make_response(429, headers={"Retry-After": "0.05"})
    high = _make_response(429, headers={"Retry-After": "12.0"})
    invalid = _make_response(429, headers={"Retry-After": "not-a-number"})

    assert GnaniPrismaSTT._compute_stt_429_retry_delay(low) == 0.3
    assert GnaniPrismaSTT._compute_stt_429_retry_delay(high) == 2.5
    fallback_delay = GnaniPrismaSTT._compute_stt_429_retry_delay(invalid)
    assert 0.6 <= fallback_delay <= 1.0


def test_stt_persistent_client_reused_and_closed():
    stt = GnaniPrismaSTT(api_key="test-key")
    c1 = stt._get_client()
    c2 = stt._get_client()
    assert c1 is c2
    assert c1.is_closed is False

    stt.close()
    assert c1.is_closed is True
    assert stt._persistent_client is None
