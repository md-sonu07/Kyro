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
