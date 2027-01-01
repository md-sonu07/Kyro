from unittest.mock import patch
from fastapi.testclient import TestClient
from app.main import app
from app.ai.discovery import classify_model_tier, sort_models


client = TestClient(app)


class _FakeResponse:
    def __init__(self, status_code: int, payload):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


class _FakeAsyncClient:
    def __init__(self, responses: dict, **kwargs):
        self._responses = responses

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def get(self, url, params=None, headers=None):
        if url in self._responses:
            return self._responses[url]
        return _FakeResponse(404, {"error": "not found"})


def test_classify_and_sort_free_before_paid():
    assert classify_model_tier("ollama", "qwen3:8b") == "local"
    assert classify_model_tier("custom", "local-model", base_url="http://localhost:1234/v1") == "local"
    assert classify_model_tier("custom", "meta-llama/llama-3:free") == "free"
    assert (
        classify_model_tier(
            "custom",
            "acme/open-chat",
            raw={"pricing": {"prompt": "0", "completion": "0"}},
        )
        == "free"
    )
    assert classify_model_tier("gemini", "gemini-2.5-flash") == "free"
    assert classify_model_tier("openai", "gpt-4o") == "paid"

    ordered = sort_models(
        [
            {"id": "gpt-4o", "tier": "paid", "free": False},
            {"id": "qwen/qwen-free:free", "tier": "free", "free": True},
            {"id": "claude-3-5-sonnet", "tier": "paid", "free": False},
            {"id": "a-local", "tier": "local", "free": True},
        ]
    )
    assert [m["id"] for m in ordered] == [
        "a-local",
        "qwen/qwen-free:free",
        "claude-3-5-sonnet",
        "gpt-4o",
    ]


def test_fetch_models_openai_compatible_mixed_free_and_paid():
    fake_responses = {
        "https://openrouter.ai/api/v1/models": _FakeResponse(
            200,
            {
                "data": [
                    {"id": "openai/gpt-4o", "name": "GPT-4o", "pricing": {"prompt": "0.0025", "completion": "0.01"}},
                    {"id": "meta-llama/llama-3.3-70b-instruct:free", "name": "Llama 3.3 Free", "context_length": 131072},
                    {"id": "acme/zero-cost", "name": "Zero Cost", "pricing": {"prompt": "0", "completion": "0"}},
                    {"id": "openai/text-embedding-3-small", "name": "Embedding"},
                ]
            },
        )
    }

    with patch("app.ai.discovery.httpx.AsyncClient", lambda **kw: _FakeAsyncClient(fake_responses, **kw)):
        res = client.post(
            "/api/chat/models/fetch",
            json={
                "provider": "custom",
                "base_url": "https://openrouter.ai/api/v1",
                "api_key": "sk-or-test-key-123456",
            },
        )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["connected"] is True
    assert body["free_count"] == 2
    assert body["paid_count"] == 1
    assert [m["id"] for m in body["models"]] == [
        "acme/zero-cost",
        "meta-llama/llama-3.3-70b-instruct:free",
        "openai/gpt-4o",
    ]
    assert "sk-or-test-key" not in res.text


def test_fetch_models_gemini_generate_content():
    fake_responses = {
        "https://generativelanguage.googleapis.com/v1beta/models": _FakeResponse(
            200,
            {
                "models": [
                    {
                        "name": "models/gemini-2.5-pro",
                        "displayName": "Gemini 2.5 Pro",
                        "supportedGenerationMethods": ["generateContent"],
                        "inputTokenLimit": 1048576,
                    },
                    {
                        "name": "models/gemini-2.5-flash",
                        "displayName": "Gemini 2.5 Flash",
                        "supportedGenerationMethods": ["generateContent"],
                    },
                    {
                        "name": "models/text-embedding-004",
                        "displayName": "Embedding",
                        "supportedGenerationMethods": ["embedContent"],
                    },
                ]
            },
        )
    }

    with patch("app.ai.discovery.httpx.AsyncClient", lambda **kw: _FakeAsyncClient(fake_responses, **kw)):
        res = client.post(
            "/api/chat/models/fetch",
            json={"provider": "gemini", "api_key": "AIza-fake-key-123456"},
        )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert [m["id"] for m in body["models"]] == ["gemini-2.5-flash", "gemini-2.5-pro"]
    assert body["models"][0]["free"] is True
    assert body["models"][1]["free"] is False
    assert "AIza-fake-key" not in res.text


def test_fetch_models_unconfigured_returns_error():
    with patch("app.ai.discovery._effective_env_key", return_value=None):
        res = client.post("/api/chat/models/fetch", json={"provider": "openai"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False
    assert body["connected"] is False
    assert body["models"] == []


def test_discover_endpoints_free_first_no_secrets():
    with patch("app.ai.discovery.httpx.AsyncClient", lambda **kw: _FakeAsyncClient({}, **kw)):
        with patch("app.ai.discovery._effective_env_key", side_effect=lambda pid: "fake-secret-value" if pid == "gemini" else None):
            res = client.get("/api/chat/discover")
    assert res.status_code == 200
    body = res.json()
    assert "local_services" in body
    assert "env_configured" in body
    assert body["env_configured"]["gemini"] is True
    assert body["env_configured"]["openai"] is False
    assert "fake-secret-value" not in res.text
    suggestions = body["suggestions"]
    assert len(suggestions) >= 4
    seen_paid = False
    for s in suggestions:
        if not s["free_tier"]:
            seen_paid = True
        elif seen_paid:
            raise AssertionError("Free-tier suggestion appeared after paid suggestion")
