import pytest
from app.ai.router import ai_router
from app.ai.providers.mock import MockKyroProvider
from app.ai.providers.base import Message
from app.ai.providers.cloud import _build_gemini_payload
from app.core.config import Settings

@pytest.mark.asyncio
async def test_ai_router_fallback():
    provider = await ai_router.get_active_provider("mock")
    assert provider.name == "kyro_simulator"
    
    messages = [Message(role="user", content="Hello Kyro")]
    reply = await provider.generate(messages)
    assert "Kyro" in reply

@pytest.mark.asyncio
async def test_ai_router_stream():
    chunks = []
    async for chunk in ai_router.stream_chat(
        messages=[{"role": "user", "content": "What is Kyro?"}],
        provider_name="mock"
    ):
        if chunk.content:
            chunks.append(chunk.content)
    
    full_text = "".join(chunks)
    assert len(full_text) > 0
    assert "Kyro" in full_text


def test_gemini_payload_separates_system_instruction():
    payload = _build_gemini_payload([
        Message(role="system", content="Be concise."),
        Message(role="user", content="Hi"),
        Message(role="assistant", content="Hello!"),
    ])
    assert payload["systemInstruction"] == {"parts": [{"text": "Be concise."}]}
    assert payload["contents"] == [
        {"role": "user", "parts": [{"text": "Hi"}]},
        {"role": "model", "parts": [{"text": "Hello!"}]},
    ]


def test_settings_accepts_kyro_prefix_aliases(monkeypatch):
    monkeypatch.setenv("KYRO_PORT", "9001")
    monkeypatch.setenv("KYRO_ENV", "production")
    cfg = Settings()
    assert cfg.port == 9001
    assert cfg.env == "production"


def test_chat_test_endpoint_exact_provider():
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)

    ok_res = client.post("/api/chat/test", json={"provider": "mock"})
    assert ok_res.status_code == 200
    assert ok_res.json()["ok"] is True

    # Unconfigured custom endpoint must return ok: False instead of falling back to mock
    bad_res = client.post("/api/chat/test", json={"provider": "custom"})
    assert bad_res.status_code == 200
    assert bad_res.json()["ok"] is False
