import pytest
from app.ai.providers.base import Message
from app.ai.providers.cloud import (
    CloudProvider,
    _build_claude_payload,
    _resolve_chat_completions_url,
)
from app.tts.service import strip_emojis_for_speech, tts_service
from app.voice.stt import STTRequestContext, stt_router


def test_stt_router_provider_order():
    auto_order = stt_router.get_provider_order("auto")
    assert auto_order[0] == "custom"
    assert auto_order[1] == "tinyasr"

    tiny_order = stt_router.get_provider_order("tinyasr")
    assert tiny_order[0] == "tinyasr"

    custom_order = stt_router.get_provider_order("custom")
    assert custom_order[0] == "custom"


def test_custom_stt_availability():
    custom = stt_router.providers["custom"]
    empty_ctx = STTRequestContext(audio_bytes=b"1234")
    assert custom.is_available(empty_ctx) is False

    url_ctx = STTRequestContext(audio_bytes=b"1234", custom_url="http://localhost:9000/v1")
    assert custom.is_available(url_ctx) is True


@pytest.mark.asyncio
async def test_tts_voices_include_hindi_and_multilingual():
    voices = await tts_service.get_voices()
    ids = {v["id"] for v in voices}
    assert "hi-IN-MadhurNeural" in ids
    assert "hi-IN-SwaraNeural" in ids
    assert "en-US-AvaMultilingualNeural" in ids


def test_cloud_provider_custom_url_and_claude_payload():
    assert _resolve_chat_completions_url("groq", None) == "https://api.groq.com/openai/v1/chat/completions"
    assert _resolve_chat_completions_url("deepseek", None) == "https://api.deepseek.com/v1/chat/completions"
    assert _resolve_chat_completions_url("custom", "http://localhost:1234/v1") == "http://localhost:1234/v1/chat/completions"
    assert _resolve_chat_completions_url("custom", "http://localhost:1234/v1/chat/completions") == "http://localhost:1234/v1/chat/completions"

    payload = _build_claude_payload(
        [
            Message(role="system", content="Stay brief."),
            Message(role="user", content="Hello"),
        ],
        model="claude-3-5-sonnet-latest",
        stream=False,
        temperature=0.3,
        max_tokens=512,
    )
    assert payload["system"] == "Stay brief."
    assert payload["messages"] == [{"role": "user", "content": "Hello"}]
    assert payload["temperature"] == 0.3
    assert payload["max_tokens"] == 512

    custom_p = CloudProvider(provider_type="custom")
    assert custom_p.is_configured(base_url=None) is False
    assert custom_p.is_configured(base_url="http://localhost:1234/v1") is True


def test_strip_emojis_for_speech():
    assert strip_emojis_for_speech("Hey! 👋 I'm Kyro. 🔋 Battery is at 80%.") == "Hey! I'm Kyro. Battery is at 80%."
    assert strip_emojis_for_speech("⚡🖥️ Hello!") == "Hello!"


def test_tinyasr_explicit_pack_resolution(monkeypatch):
    from app.voice import stt as stt_mod

    monkeypatch.setattr(
        stt_mod.model_manager,
        "is_installed",
        lambda pack_id: pack_id in {"tinyasr-vad", "tinyasr-en", "tinyasr-hi"},
    )
    provider = stt_mod.TinyASRSTTProvider()
    assert provider._resolve_pack("en-US", preferred_model_pack="tinyasr-hi") == ("hi-mr-ur", "hi")
    assert provider._resolve_pack("hi-IN", preferred_model_pack="tinyasr-en") == ("en-es-it-pt", "en")


def test_edge_tts_hindi_auto_voice_switch():
    from app.tts.service import EdgeTTSProvider

    assert EdgeTTSProvider._resolve_edge_voice("नमस्ते कायरो", "en-US-AnaNeural") == "en-US-AvaMultilingualNeural"
    assert EdgeTTSProvider._resolve_edge_voice("नमस्ते कायरो", "en-US-GuyNeural") == "en-US-AndrewMultilingualNeural"
    assert EdgeTTSProvider._resolve_edge_voice("नमस्ते कायरो", "hi-IN-MadhurNeural") == "hi-IN-MadhurNeural"


def test_multilingual_stt_provider_order_and_prompts():
    from app.voice.stt import _build_gemini_stt_prompt, _build_whisper_form_data

    # Default mode keeps existing local-first order
    assert stt_router.get_provider_order("auto") == ["custom", "tinyasr", "gemini", "groq", "openai"]
    # Live multilingual prioritizes cloud multilingual models with local fallback
    assert stt_router.get_provider_order("auto", mode="live_multilingual") == [
        "custom",
        "gemini",
        "groq",
        "openai",
        "tinyasr",
    ]
    # Explicit provider override still wins
    assert stt_router.get_provider_order("tinyasr", mode="live_multilingual")[0] == "tinyasr"

    multi_ctx = STTRequestContext(audio_bytes=b"1234", language="auto", mode="live_multilingual")
    prompt = _build_gemini_stt_prompt(multi_ctx)
    assert "Devanagari" in prompt
    assert "English" in prompt
    assert "Hinglish" in prompt

    whisper_multi = _build_whisper_form_data(multi_ctx, "whisper-large-v3-turbo")
    assert "language" not in whisper_multi
    assert "prompt" in whisper_multi
    assert "Hinglish" in whisper_multi["prompt"]

    hi_ctx = STTRequestContext(audio_bytes=b"1234", language="hi-IN", mode="default")
    whisper_hi = _build_whisper_form_data(hi_ctx, "whisper-1")
    assert whisper_hi["language"] == "hi"
    assert "prompt" not in whisper_hi


def test_pad_16k_mono_wav_fast(tmp_path):
    import io
    import wave
    from app.voice.stt import _pad_16k_mono_wav_fast

    def _make_wav(channels: int, rate: int, frames_count: int) -> bytes:
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(channels)
            wf.setsampwidth(2)
            wf.setframerate(rate)
            wf.writeframes(b"\x01\x00" * (frames_count * channels))
        return buf.getvalue()

    out_path = tmp_path / "padded.wav"
    valid = _make_wav(1, 16000, 1600)
    assert _pad_16k_mono_wav_fast(valid, out_path, lead_ms=180, trail_ms=250) is True
    with wave.open(str(out_path), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getframerate() == 16000
        assert wf.getnframes() == 1600 + 2880 + 4000

    # Non-16kHz, stereo, and invalid bytes should gracefully fall back to False
    assert _pad_16k_mono_wav_fast(_make_wav(1, 48000, 1600), tmp_path / "bad_rate.wav") is False
    assert _pad_16k_mono_wav_fast(_make_wav(2, 16000, 1600), tmp_path / "bad_ch.wav") is False
    assert _pad_16k_mono_wav_fast(b"not a wav", tmp_path / "bad.wav") is False


def test_ollama_voice_payload_tuning():
    from app.ai.providers.ollama import OllamaProvider

    msgs = [Message(role="user", content="Hi")]
    voice_payload = OllamaProvider._build_chat_payload(
        "qwen3:8b",
        msgs,
        stream=True,
        keep_alive="15m",
        num_ctx=2048,
        think=False,
        temperature=0.5,
        max_tokens=256,
    )
    assert voice_payload["keep_alive"] == "15m"
    assert voice_payload["think"] is False
    assert voice_payload["options"]["num_ctx"] == 2048
    assert voice_payload["options"]["temperature"] == 0.5
    assert voice_payload["options"]["num_predict"] == 256

    normal_payload = OllamaProvider._build_chat_payload("qwen3:8b", msgs, stream=False)
    assert normal_payload["keep_alive"] == "15m"
    assert "think" not in normal_payload
    assert "options" not in normal_payload

    # Regression: kwargs may already contain "model" when forwarded from ai_router
    with_kw_model = OllamaProvider._build_chat_payload(
        "qwen3:8b",
        msgs,
        stream=True,
        model="other-model",
    )
    assert with_kw_model["model"] == "qwen3:8b"


def test_consistent_bilingual_tts_fallback_and_provider_order():
    from app.tts.service import _consistent_bilingual_fallback, tts_service

    assert _consistent_bilingual_fallback("en-US-AndrewMultilingualNeural") == "hi-IN-MadhurNeural"
    assert _consistent_bilingual_fallback("en-US-GuyNeural") == "hi-IN-MadhurNeural"
    assert _consistent_bilingual_fallback("hi-IN-MadhurNeural") == "hi-IN-MadhurNeural"
    assert _consistent_bilingual_fallback("en-US-AvaMultilingualNeural") == "hi-IN-SwaraNeural"
    assert _consistent_bilingual_fallback("en-US-JennyNeural") == "hi-IN-SwaraNeural"
    assert _consistent_bilingual_fallback("hi-IN-SwaraNeural") == "hi-IN-SwaraNeural"

    assert tts_service._provider_order("Lekha", provider="piper") == [
        "piper",
        "macos_say",
        "edge_tts",
        "custom",
    ]


@pytest.mark.asyncio
async def test_edge_tts_skips_cooling_voice_and_reports_honest_voice(monkeypatch):
    from app.tts import service as tts_mod

    provider = tts_mod.EdgeTTSProvider()
    tts_mod._EDGE_VOICE_COOLDOWN.clear()
    tts_mod._mark_voice_cooling("en-US-AndrewMultilingualNeural")
    called = []

    async def fake_stream_once(text: str, voice_name: str, timeout_s: float):
        called.append(voice_name)
        return b"FAKE_MP3", "audio/mpeg"

    monkeypatch.setattr(provider, "_stream_once", fake_stream_once)
    data, media_type, used_voice = await provider.synthesize_with_voice(
        "Hello world",
        "en-US-AndrewMultilingualNeural",
    )
    tts_mod._EDGE_VOICE_COOLDOWN.clear()

    assert data == b"FAKE_MP3"
    assert media_type == "audio/mpeg"
    assert used_voice == "hi-IN-MadhurNeural"
    assert called == ["hi-IN-MadhurNeural"]


@pytest.mark.asyncio
async def test_edge_tts_retries_once_before_cooling(monkeypatch):
    from app.tts import service as tts_mod

    provider = tts_mod.EdgeTTSProvider()
    tts_mod._EDGE_VOICE_COOLDOWN.clear()
    attempts = []

    async def flaky_stream_once(text: str, voice_name: str, timeout_s: float):
        attempts.append(voice_name)
        if len(attempts) == 1:
            raise TimeoutError("transient handshake timeout")
        return b"RETRY_OK_MP3", "audio/mpeg"

    monkeypatch.setattr(provider, "_stream_once", flaky_stream_once)
    data, media_type, used_voice = await provider.synthesize_with_voice(
        "Hi, I am Ava.",
        "en-US-AvaMultilingualNeural",
    )

    assert data == b"RETRY_OK_MP3"
    assert media_type == "audio/mpeg"
    assert used_voice == "en-US-AvaMultilingualNeural"
    assert attempts == ["en-US-AvaMultilingualNeural", "en-US-AvaMultilingualNeural"]
    assert tts_mod._is_voice_cooling("en-US-AvaMultilingualNeural") is False
    tts_mod._EDGE_VOICE_COOLDOWN.clear()


@pytest.mark.asyncio
async def test_get_voices_gates_mithi_on_runtime_availability(monkeypatch):
    from app.models.manager import ModelPackInfo
    from app.tts import service as tts_mod

    fake_pack = ModelPackInfo(
        id="mithi-tiny",
        name="Mithi Tiny",
        category="tts",
        engine="mithi",
        model_ref="mithi-tiny",
        language="hi/en/indic",
        size_bytes=10 * 1024 * 1024,
        size_mb=10.0,
        description="Tiny",
        installed=True,
        downloading=False,
        progress=100,
        engine_available=False,
    )
    monkeypatch.setattr(tts_mod.model_manager, "list_packs", lambda: [fake_pack])

    monkeypatch.setattr(tts_mod, "find_mithi_runtime", lambda: False)
    voices_no_rt = await tts_mod.tts_service.get_voices()
    ids_no_rt = {v["id"] for v in voices_no_rt}
    assert "mithi-tiny:charvi" not in ids_no_rt
    assert "mithi-tiny:satvik" not in ids_no_rt

    monkeypatch.setattr(tts_mod, "find_mithi_runtime", lambda: True)
    voices_with_rt = await tts_mod.tts_service.get_voices()
    ids_with_rt = {v["id"] for v in voices_with_rt}
    assert "mithi-tiny:charvi" in ids_with_rt
    assert "mithi-tiny:satvik" in ids_with_rt
