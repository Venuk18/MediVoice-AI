import threading
import time
import httpx
import pytest

from app.services.speech.stt_service import SpeechServiceError
from app.services.speech.tts_service import (
    GnaniTimbreTTS,
    clear_dynamic_tts_cache,
    clear_greeting_cache,
    generate_synthetic_wav,
)


@pytest.fixture(autouse=True)
def _reset_tts_caches():
    clear_greeting_cache()
    clear_dynamic_tts_cache()
    yield
    clear_greeting_cache()
    clear_dynamic_tts_cache()


class _FakeHttpClient:
    def __init__(self, handler):
        self._handler = handler
        self.calls = 0
        self._lock = threading.Lock()

    def post(self, url, headers=None, json=None, timeout=None):
        with self._lock:
            self.calls += 1
            idx = self.calls
        return self._handler(idx, url, headers, json)


def test_upstream_429_retries_once_and_succeeds(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr("app.services.speech.tts_service.time.sleep", lambda s: sleep_calls.append(s))
    wav = generate_synthetic_wav(duration_seconds=0.5)

    def handler(idx, _url, _headers, _json):
        if idx == 1:
            return httpx.Response(429, headers={"Retry-After": "0.2"}, text="rate limited")
        return httpx.Response(200, content=wav)

    client = _FakeHttpClient(handler)
    tts = GnaniTimbreTTS(api_key="test-key", http_client=client)
    out = tts.synthesize("Your appointment is confirmed for tomorrow morning.", language="en")

    assert out == wav
    assert client.calls == 2
    assert len(sleep_calls) == 1
    assert sleep_calls[0] == pytest.approx(0.2, abs=0.05)


def test_repeated_429_stops_after_one_retry(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr("app.services.speech.tts_service.time.sleep", lambda s: sleep_calls.append(s))

    client = _FakeHttpClient(lambda _idx, _u, _h, _j: httpx.Response(429, text="too many requests"))
    tts = GnaniTimbreTTS(api_key="test-key", http_client=client)

    with pytest.raises(SpeechServiceError) as exc_info:
        tts.synthesize("Please confirm your slot.", language="en")

    assert exc_info.value.code == "RATE_LIMIT_EXCEEDED"
    assert exc_info.value.status_code == 429
    assert client.calls == 2
    assert len(sleep_calls) == 1


def test_permanent_quota_429_does_not_retry(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr("app.services.speech.tts_service.time.sleep", lambda s: sleep_calls.append(s))

    client = _FakeHttpClient(
        lambda _idx, _u, _h, _j: httpx.Response(429, text='{"error":"insufficient_quota"}')
    )
    tts = GnaniTimbreTTS(api_key="test-key", http_client=client)

    with pytest.raises(SpeechServiceError) as exc_info:
        tts.synthesize("Checking doctor availability.", language="en")

    assert exc_info.value.code == "RATE_LIMIT_EXCEEDED"
    assert client.calls == 1
    assert sleep_calls == []


def test_dynamic_tts_cache_hit_and_language_voice_separation():
    wav_en = generate_synthetic_wav(duration_seconds=0.4, frequency=440.0)
    wav_te = generate_synthetic_wav(duration_seconds=0.4, frequency=520.0)

    def handler(_idx, _url, _headers, payload):
        if payload["language"] == "te-IN":
            return httpx.Response(200, content=wav_te)
        return httpx.Response(200, content=wav_en)

    client = _FakeHttpClient(handler)
    tts = GnaniTimbreTTS(api_key="test-key", http_client=client)

    # First call hits upstream, second identical call hits cache
    out1 = tts.synthesize("Dr. Kavitha Reddy is available at 10 AM.", language="en")
    out2 = tts.synthesize("Dr. Kavitha Reddy is available at 10 AM.", language="en")
    assert out1 == wav_en
    assert out2 == wav_en
    assert client.calls == 1

    # Different language misses English cache and hits upstream separately
    out_te = tts.synthesize("Dr. Kavitha Reddy is available at 10 AM.", language="te")
    assert out_te == wav_te
    assert client.calls == 2

    # Different voice misses default voice cache
    _ = tts.synthesize("Dr. Kavitha Reddy is available at 10 AM.", language="en", voice="CustomVoice")
    assert client.calls == 3


def test_concurrent_identical_requests_deduplicated():
    wav = generate_synthetic_wav(duration_seconds=0.5)
    entered = threading.Event()
    release = threading.Event()

    def handler(_idx, _url, _headers, _payload):
        entered.set()
        release.wait(timeout=2.0)
        return httpx.Response(200, content=wav)

    client = _FakeHttpClient(handler)
    tts = GnaniTimbreTTS(api_key="test-key", http_client=client)

    results = []
    errors = []

    def worker():
        try:
            results.append(tts.synthesize("Concurrent identical response.", language="en"))
        except Exception as exc:
            errors.append(exc)

    t1 = threading.Thread(target=worker)
    t2 = threading.Thread(target=worker)
    t1.start()
    assert entered.wait(timeout=2.0)
    t2.start()
    time.sleep(0.05)
    release.set()
    t1.join(timeout=2.0)
    t2.join(timeout=2.0)

    assert not errors
    assert results == [wav, wav]
    assert client.calls == 1
