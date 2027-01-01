import asyncio
import re
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
import httpx
from app.core.config import settings

_NON_CHAT_PATTERNS = (
    "embedding",
    "text-embedding",
    "tts",
    "whisper",
    "dall-e",
    "moderation",
    "imagen",
    "veo",
    "aqa",
    "realtime",
    "transcribe",
    "babbage",
    "davinci",
)

_DEFAULT_MODELS_URLS: Dict[str, str] = {
    "openai": "https://api.openai.com/v1/models",
    "groq": "https://api.groq.com/openai/v1/models",
    "deepseek": "https://api.deepseek.com/v1/models",
    "together": "https://api.together.xyz/v1/models",
}

_LOCAL_PROBE_TARGETS = [
    {
        "id": "local-ollama",
        "name": "Ollama Local",
        "provider": "ollama",
        "base_url": "http://localhost:11434",
        "probe_path": "/api/tags",
        "kind": "ollama",
        "note": "Private local models running on your Mac",
    },
    {
        "id": "local-lmstudio",
        "name": "LM Studio",
        "provider": "custom",
        "base_url": "http://localhost:1234/v1",
        "probe_path": "/models",
        "kind": "openai",
        "note": "OpenAI-compatible local server",
    },
    {
        "id": "local-jan",
        "name": "Jan",
        "provider": "custom",
        "base_url": "http://localhost:1337/v1",
        "probe_path": "/models",
        "kind": "openai",
        "note": "OpenAI-compatible local assistant server",
    },
    {
        "id": "local-llamacpp",
        "name": "llama.cpp Server",
        "provider": "custom",
        "base_url": "http://localhost:8080/v1",
        "probe_path": "/models",
        "kind": "openai",
        "note": "Fast local GGUF server",
    },
    {
        "id": "local-vllm",
        "name": "vLLM / LocalAI",
        "provider": "custom",
        "base_url": "http://localhost:8001/v1",
        "probe_path": "/models",
        "kind": "openai",
        "note": "Local OpenAI-compatible inference endpoint",
    },
]

_ENDPOINT_SUGGESTIONS: List[Dict[str, Any]] = [
    {
        "id": "suggest-openrouter-free",
        "name": "OpenRouter Free",
        "provider": "custom",
        "base_url": "https://openrouter.ai/api/v1",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Aggregates dozens of :free models with one API key",
        "requires_key": True,
    },
    {
        "id": "suggest-gemini",
        "name": "Google Gemini Free",
        "provider": "gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Generous free tier on Gemini Flash & Gemma models",
        "requires_key": True,
    },
    {
        "id": "suggest-groq",
        "name": "Groq Free",
        "provider": "groq",
        "base_url": "https://api.groq.com/openai/v1",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Ultra-fast free tier for Llama, Gemma, Mixtral & Qwen",
        "requires_key": True,
    },
    {
        "id": "suggest-github-models",
        "name": "GitHub Models",
        "provider": "custom",
        "base_url": "https://models.inference.ai.azure.com",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Free prototyping with GitHub Personal Access Token",
        "requires_key": True,
    },
    {
        "id": "suggest-cerebras",
        "name": "Cerebras",
        "provider": "custom",
        "base_url": "https://api.cerebras.ai/v1",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Very high-speed free tier inference",
        "requires_key": True,
    },
    {
        "id": "suggest-nvidia-nim",
        "name": "NVIDIA NIM",
        "provider": "custom",
        "base_url": "https://integrate.api.nvidia.com/v1",
        "available": False,
        "free_tier": True,
        "local": False,
        "models": [],
        "note": "Free trial credits for open-weight models",
        "requires_key": True,
    },
    {
        "id": "suggest-deepseek",
        "name": "DeepSeek",
        "provider": "deepseek",
        "base_url": "https://api.deepseek.com/v1",
        "available": False,
        "free_tier": False,
        "local": False,
        "models": [],
        "note": "Low-cost reasoning and chat models",
        "requires_key": True,
    },
    {
        "id": "suggest-together",
        "name": "Together AI",
        "provider": "custom",
        "base_url": "https://api.together.xyz/v1",
        "available": False,
        "free_tier": False,
        "local": False,
        "models": [],
        "note": "Wide open-source model catalog",
        "requires_key": True,
    },
]


def _is_local_url(base_url: Optional[str]) -> bool:
    if not base_url:
        return False
    try:
        host = (urlparse(base_url.strip()).hostname or "").lower()
    except Exception:
        return False
    return host in ("localhost", "127.0.0.1", "0.0.0.0", "::1")


def _is_zero_price(val: Any) -> bool:
    if val is None:
        return False
    try:
        return float(str(val).strip()) == 0.0
    except (TypeError, ValueError):
        return False


def _is_chat_model(provider_id: str, model_id: str) -> bool:
    low = (model_id or "").strip().lower()
    if not low:
        return False
    if provider_id == "ollama":
        return not any(p in low for p in ("embed", "nomic-embed", "mxbai-embed", "bge-"))
    return not any(p in low for p in _NON_CHAT_PATTERNS)


def classify_model_tier(
    provider_id: str,
    model_id: str,
    base_url: Optional[str] = None,
    raw: Optional[Dict[str, Any]] = None,
) -> str:
    pid = (provider_id or "").strip().lower()
    low = (model_id or "").strip().lower()
    if pid == "ollama" or _is_local_url(base_url):
        return "local"
    if ":free" in low or low.endswith("-free"):
        return "free"
    if isinstance(raw, dict):
        pricing = raw.get("pricing")
        if isinstance(pricing, dict) and _is_zero_price(pricing.get("prompt")) and _is_zero_price(pricing.get("completion")):
            return "free"
    if pid == "gemini" and any(k in low for k in ("flash", "gemma", "lite")):
        return "free"
    if pid == "groq" and any(k in low for k in ("llama", "gemma", "mixtral", "qwen", "deepseek")):
        return "free"
    return "paid"


def sort_models(models: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    tier_rank = {"local": 0, "free": 0, "paid": 1}
    return sorted(
        models,
        key=lambda m: (tier_rank.get(m.get("tier", "paid"), 1), str(m.get("id", "")).lower()),
    )


def _effective_env_key(provider_id: str) -> Optional[str]:
    env_map = {
        "openai": settings.openai_api_key,
        "gemini": settings.gemini_api_key,
        "claude": settings.anthropic_api_key,
        "groq": settings.groq_api_key,
    }
    val = env_map.get(provider_id)
    if isinstance(val, str) and len(val.strip()) > 5:
        return val.strip()
    return None


def _derive_models_url(provider_id: str, base_url: Optional[str]) -> str:
    if base_url and base_url.strip():
        cleaned = base_url.strip().rstrip("/")
        cleaned = re.sub(r"/chat/completions$", "", cleaned)
        if cleaned.endswith("/models"):
            return cleaned
        return f"{cleaned}/models"
    return _DEFAULT_MODELS_URLS.get(provider_id, "")


def _format_model_entry(
    provider_id: str,
    model_id: str,
    name: Optional[str] = None,
    base_url: Optional[str] = None,
    raw: Optional[Dict[str, Any]] = None,
    context_length: Optional[int] = None,
) -> Dict[str, Any]:
    tier = classify_model_tier(provider_id, model_id, base_url=base_url, raw=raw)
    entry: Dict[str, Any] = {
        "id": model_id,
        "name": (name or model_id).strip() or model_id,
        "tier": tier,
        "free": tier in ("free", "local"),
    }
    if isinstance(context_length, int) and context_length > 0:
        entry["context_length"] = context_length
    return entry


def _build_result(
    provider_id: str,
    models: List[Dict[str, Any]],
    ok: bool = True,
    error: Optional[str] = None,
) -> Dict[str, Any]:
    seen = set()
    unique: List[Dict[str, Any]] = []
    for m in models:
        mid = m.get("id")
        if not mid or mid in seen:
            continue
        seen.add(mid)
        unique.append(m)
    ordered = sort_models(unique)
    free_count = sum(1 for m in ordered if m.get("free"))
    paid_count = len(ordered) - free_count
    return {
        "ok": ok,
        "provider": provider_id,
        "connected": bool(ok),
        "models": ordered,
        "free_count": free_count,
        "paid_count": paid_count,
        "error": error,
    }


async def fetch_provider_models(
    provider_id: str,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    custom_headers: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    pid = (provider_id or "").strip().lower()
    if not pid:
        return _build_result(pid, [], ok=False, error="Provider is required")

    override_key = (api_key or "").strip() or None
    effective_key = override_key or _effective_env_key(pid)
    extra_headers = dict(custom_headers) if isinstance(custom_headers, dict) else {}

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            if pid == "ollama":
                target = (base_url or settings.ollama_base_url or "http://localhost:11434").strip().rstrip("/")
                resp = await client.get(f"{target}/api/tags", headers=extra_headers)
                if resp.status_code != 200:
                    return _build_result(pid, [], ok=False, error=f"Ollama returned HTTP {resp.status_code}")
                data = resp.json()
                raw_models = data.get("models") if isinstance(data, dict) else []
                parsed: List[Dict[str, Any]] = []
                for item in raw_models or []:
                    mid = item.get("name") if isinstance(item, dict) else None
                    if not mid or not _is_chat_model(pid, mid):
                        continue
                    parsed.append(_format_model_entry(pid, mid, name=mid, base_url=target, raw=item))
                return _build_result(pid, parsed, ok=True)

            if pid == "gemini":
                if not effective_key:
                    return _build_result(pid, [], ok=False, error="API key not configured for Gemini")
                target_base = (base_url or "https://generativelanguage.googleapis.com/v1beta").strip().rstrip("/")
                url = f"{target_base}/models"
                resp = await client.get(url, params={"key": effective_key, "pageSize": 100}, headers=extra_headers)
                if resp.status_code != 200:
                    return _build_result(pid, [], ok=False, error=f"Gemini returned HTTP {resp.status_code}")
                data = resp.json()
                raw_models = data.get("models") if isinstance(data, dict) else []
                parsed = []
                for item in raw_models or []:
                    if not isinstance(item, dict):
                        continue
                    methods = item.get("supportedGenerationMethods") or []
                    if "generateContent" not in methods:
                        continue
                    raw_name = str(item.get("name") or "")
                    mid = raw_name.removeprefix("models/").strip()
                    if not mid or not _is_chat_model(pid, mid):
                        continue
                    ctx = item.get("inputTokenLimit")
                    parsed.append(
                        _format_model_entry(
                            pid,
                            mid,
                            name=item.get("displayName") or mid,
                            base_url=target_base,
                            raw=item,
                            context_length=ctx if isinstance(ctx, int) else None,
                        )
                    )
                return _build_result(pid, parsed, ok=True)

            if pid == "claude":
                if not effective_key:
                    return _build_result(pid, [], ok=False, error="API key not configured for Claude")
                target_base = (base_url or "https://api.anthropic.com/v1").strip().rstrip("/")
                url = target_base if target_base.endswith("/models") else f"{target_base}/models"
                headers = {
                    "x-api-key": effective_key,
                    "anthropic-version": "2023-06-01",
                    **extra_headers,
                }
                resp = await client.get(url, headers=headers)
                if resp.status_code != 200:
                    return _build_result(pid, [], ok=False, error=f"Claude returned HTTP {resp.status_code}")
                data = resp.json()
                raw_models = data.get("data") if isinstance(data, dict) else []
                parsed = []
                for item in raw_models or []:
                    if not isinstance(item, dict):
                        continue
                    mid = str(item.get("id") or "").strip()
                    if not mid or not _is_chat_model(pid, mid):
                        continue
                    parsed.append(
                        _format_model_entry(
                            pid,
                            mid,
                            name=item.get("display_name") or mid,
                            base_url=target_base,
                            raw=item,
                        )
                    )
                return _build_result(pid, parsed, ok=True)

            # OpenAI-compatible providers: openai, groq, deepseek, together, custom
            target_url = _derive_models_url(pid, base_url)
            if not target_url:
                return _build_result(pid, [], ok=False, error=f"Base URL required for '{pid}'")
            is_local = _is_local_url(base_url or target_url)
            if not effective_key and not is_local and pid != "custom":
                return _build_result(pid, [], ok=False, error=f"API key not configured for '{pid}'")

            headers = {"Accept": "application/json", **extra_headers}
            if effective_key:
                headers["Authorization"] = f"Bearer {effective_key}"
            resp = await client.get(target_url, headers=headers)
            if resp.status_code != 200:
                return _build_result(pid, [], ok=False, error=f"Endpoint returned HTTP {resp.status_code}")
            data = resp.json()
            raw_models = data.get("data") if isinstance(data, dict) else (data if isinstance(data, list) else [])
            parsed = []
            for item in raw_models or []:
                if isinstance(item, str):
                    mid = item.strip()
                    if mid and _is_chat_model(pid, mid):
                        parsed.append(_format_model_entry(pid, mid, name=mid, base_url=base_url or target_url))
                    continue
                if not isinstance(item, dict):
                    continue
                mid = str(item.get("id") or item.get("name") or "").strip()
                if not mid or not _is_chat_model(pid, mid):
                    continue
                ctx = item.get("context_length")
                if not isinstance(ctx, int):
                    ctx = item.get("max_model_len") if isinstance(item.get("max_model_len"), int) else None
                parsed.append(
                    _format_model_entry(
                        pid,
                        mid,
                        name=item.get("name") or mid,
                        base_url=base_url or target_url,
                        raw=item,
                        context_length=ctx,
                    )
                )
            return _build_result(pid, parsed, ok=True)
    except httpx.TimeoutException:
        return _build_result(pid, [], ok=False, error=f"Connection timed out for '{pid}'")
    except Exception as exc:
        # Avoid leaking URLs containing query keys
        safe_msg = re.sub(r"key=[^&\s]+", "key=***", str(exc))[:180]
        return _build_result(pid, [], ok=False, error=safe_msg or "Failed to fetch models")


async def _probe_local_target(client: httpx.AsyncClient, target: Dict[str, Any]) -> Dict[str, Any]:
    url = f"{target['base_url'].rstrip('/')}{target['probe_path']}"
    models: List[Dict[str, Any]] = []
    available = False
    try:
        resp = await client.get(url)
        if resp.status_code == 200:
            available = True
            data = resp.json()
            if target["kind"] == "ollama":
                for item in (data.get("models") if isinstance(data, dict) else []) or []:
                    mid = item.get("name") if isinstance(item, dict) else None
                    if mid and _is_chat_model("ollama", mid):
                        models.append(_format_model_entry("ollama", mid, name=mid, base_url=target["base_url"], raw=item))
            else:
                raw_list = data.get("data") if isinstance(data, dict) else (data if isinstance(data, list) else [])
                for item in raw_list or []:
                    mid = item.get("id") if isinstance(item, dict) else (item if isinstance(item, str) else None)
                    if mid and _is_chat_model("custom", str(mid)):
                        models.append(
                            _format_model_entry("custom", str(mid), name=str(mid), base_url=target["base_url"], raw=item if isinstance(item, dict) else None)
                        )
    except Exception:
        available = False

    return {
        "id": target["id"],
        "name": target["name"],
        "provider": target["provider"],
        "base_url": target["base_url"],
        "available": available,
        "free_tier": True,
        "local": True,
        "models": sort_models(models),
        "note": target["note"],
        "requires_key": False,
    }


async def discover_ai_endpoints() -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=0.7) as client:
        local_results = await asyncio.gather(
            *[_probe_local_target(client, t) for t in _LOCAL_PROBE_TARGETS]
        )

    env_configured = {
        "gemini": bool(_effective_env_key("gemini")),
        "openai": bool(_effective_env_key("openai")),
        "claude": bool(_effective_env_key("claude")),
        "groq": bool(_effective_env_key("groq")),
    }

    suggestions = sorted(
        [dict(item, available=bool(env_configured.get(item["provider"], False))) for item in _ENDPOINT_SUGGESTIONS],
        key=lambda s: (0 if s.get("free_tier") else 1, s.get("name", "").lower()),
    )

    return {
        "local_services": list(local_results),
        "env_configured": env_configured,
        "suggestions": suggestions,
    }
