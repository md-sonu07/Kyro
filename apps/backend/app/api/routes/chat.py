from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
import json
import time
from app.ai.discovery import discover_ai_endpoints, fetch_provider_models
from app.ai.providers.base import Message
from app.ai.providers.cloud import CloudProvider
from app.ai.providers.ollama import OllamaProvider
from app.ai.router import ai_router
from app.core.activity_log import activity_log
from app.core.logging import logger

router = APIRouter(prefix="/chat", tags=["chat"])

class ChatMessagePayload(BaseModel):
    role: str
    content: str

class ChatRequest(BaseModel):
    message: Optional[str] = None
    messages: Optional[List[ChatMessagePayload]] = None
    conversation_id: Optional[str] = None
    provider: Optional[str] = None
    system_prompt: Optional[str] = None
    model: Optional[str] = None
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    temperature: Optional[float] = None
    max_tokens: Optional[int] = None
    custom_headers: Optional[Dict[str, str]] = None
    voice_mode: Optional[bool] = False
    num_ctx: Optional[int] = None
    think: Optional[bool] = None
    keep_alive: Optional[str] = None

class WarmupRequest(BaseModel):
    provider: Optional[str] = "ollama"
    model: Optional[str] = None
    base_url: Optional[str] = None
    keep_alive: Optional[str] = "15m"

class FetchModelsRequest(BaseModel):
    provider: str
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    custom_headers: Optional[Dict[str, str]] = None


@router.get("/providers")
async def get_providers():
    """List all AI providers (Ollama local, Cloud, Fallback) and their live availability."""
    providers = await ai_router.list_available_providers()
    return {"providers": providers}


@router.get("/discover")
async def discover_endpoints():
    """Auto-discover running local AI servers, .env-configured providers, and free/custom endpoint suggestions."""
    return await discover_ai_endpoints()


@router.post("/models/fetch")
async def fetch_models(request: FetchModelsRequest):
    """Fetch live available models for a provider using caller key/base_url or backend .env (free/local sorted first)."""
    start = time.time()
    result = await fetch_provider_models(
        provider_id=request.provider,
        api_key=request.api_key,
        base_url=request.base_url,
        custom_headers=request.custom_headers,
    )
    latency = round((time.time() - start) * 1000, 1)
    activity_log.record(
        category="chat",
        action="fetch_models",
        summary=(
            f"Fetched {len(result['models'])} models for {result['provider']} ({result['free_count']} free)"
            if result["ok"]
            else f"Model fetch failed for {result['provider']}"
        ),
        provider=result["provider"],
        status="ok" if result["ok"] else "error",
        latency_ms=latency,
        details={"count": len(result["models"]), "free_count": result["free_count"], "error": result["error"]},
    )
    return result


@router.get("/ollama/models")
async def list_ollama_models(base_url: Optional[str] = Query(default=None)):
    """Detect locally installed models on an Ollama server."""
    ollama = ai_router.providers["ollama"]
    if not isinstance(ollama, OllamaProvider):
        return {"available": False, "base_url": base_url or "", "models": []}
    target = base_url or ollama.base_url
    available = await ollama.is_available(base_url=target)
    models = await ollama.list_models(base_url=target) if available else []
    return {"available": available, "base_url": target, "models": models}


@router.post("/warmup")
async def warmup_provider(request: WarmupRequest):
    """Preload a local Ollama model into RAM/GPU so the first voice reply is fast."""
    target_provider = (request.provider or "ollama").strip().lower()
    if target_provider != "ollama":
        return {"ok": True, "provider": target_provider, "skipped": True}
    ollama = ai_router.providers.get("ollama")
    if not isinstance(ollama, OllamaProvider):
        return {"ok": False, "provider": "ollama", "error": "Ollama provider unavailable"}
    start = time.time()
    available = await ollama.is_available(base_url=request.base_url)
    if not available:
        return {"ok": False, "provider": "ollama", "error": "Ollama not reachable"}
    res = await ollama.warmup(
        model=request.model,
        base_url=request.base_url,
        keep_alive=request.keep_alive or "15m",
    )
    res["latency_ms"] = round((time.time() - start) * 1000, 1)
    return res


@router.post("/test")
async def test_provider(request: ChatRequest):
    """Test a specific LLM provider directly without silently falling back to another provider."""
    provider_id = (request.provider or "").strip().lower()
    if provider_id not in ai_router.providers:
        raise HTTPException(status_code=400, detail=f"Unknown provider: {provider_id}")

    provider = ai_router.providers[provider_id]
    start = time.time()
    available_models: List[str] = []

    if isinstance(provider, OllamaProvider):
        avail = await provider.is_available(base_url=request.base_url)
        if not avail:
            latency = round((time.time() - start) * 1000, 1)
            activity_log.record(
                category="chat",
                action="test",
                summary=f"Ollama unreachable at {request.base_url or provider.base_url}",
                provider=provider_id,
                status="error",
                latency_ms=latency,
            )
            return {
                "ok": False,
                "provider": provider_id,
                "model": request.model or provider.model,
                "latency_ms": latency,
                "error": f"Ollama not reachable at {request.base_url or provider.base_url}",
                "available_models": [],
            }
        available_models = await provider.list_models(base_url=request.base_url)
    elif isinstance(provider, CloudProvider):
        if not provider.is_configured(api_key=request.api_key, base_url=request.base_url):
            latency = round((time.time() - start) * 1000, 1)
            return {
                "ok": False,
                "provider": provider_id,
                "model": request.model or provider.model,
                "latency_ms": latency,
                "error": f"API key or Base URL not configured for '{provider_id}'",
                "available_models": [],
            }

    kwargs: Dict[str, Any] = {
        "max_tokens": min(request.max_tokens or 32, 64),
        "timeout_s": 8.0,
        "max_models": 2,
    }
    if request.model:
        kwargs["model"] = request.model
    if request.api_key:
        kwargs["api_key"] = request.api_key
    if request.base_url:
        kwargs["base_url"] = request.base_url
    if request.temperature is not None:
        kwargs["temperature"] = request.temperature
    if request.custom_headers:
        kwargs["extra_headers"] = request.custom_headers

    try:
        reply = await provider.generate([Message(role="user", content="Reply with exactly: OK")], **kwargs)
        latency = round((time.time() - start) * 1000, 1)
        is_rate_msg = "rate-limited" in reply.lower() or "no api key" in reply.lower()
        activity_log.record(
            category="chat",
            action="test",
            summary=f"Tested {provider_id} ({request.model or getattr(provider, 'model', '')})",
            provider=provider.name,
            status="error" if is_rate_msg else "ok",
            latency_ms=latency,
            details={"reply": reply[:120]},
        )
        return {
            "ok": not is_rate_msg,
            "provider": provider_id,
            "model": request.model or getattr(provider, "model", None),
            "latency_ms": latency,
            "reply": reply.strip()[:120],
            "error": reply.strip()[:160] if is_rate_msg else None,
            "available_models": available_models,
        }
    except Exception as e:
        latency = round((time.time() - start) * 1000, 1)
        activity_log.record(
            category="chat",
            action="test",
            summary=f"Test failed for {provider_id}",
            provider=provider.name,
            status="error",
            latency_ms=latency,
            details={"error": str(e)},
        )
        return {
            "ok": False,
            "provider": provider_id,
            "model": request.model or getattr(provider, "model", None),
            "latency_ms": latency,
            "error": str(e)[:200],
            "available_models": available_models,
        }

@router.post("/send")
async def send_message(request: ChatRequest):
    """Generate a single complete response from the AI router."""
    msgs = []
    if request.messages:
        msgs = [{"role": m.role, "content": m.content} for m in request.messages]
    elif request.message:
        msgs = [{"role": "user", "content": request.message}]
    else:
        raise HTTPException(status_code=400, detail="No message or messages array provided")

    provider = await ai_router.get_active_provider(
        request.provider,
        api_key=request.api_key,
        base_url=request.base_url,
    )
    prepared = ai_router.prepare_messages(msgs, request.system_prompt)
    use_overrides = (not request.provider) or (
        provider.name == request.provider or provider.name == f"cloud_{request.provider}"
    )
    kwargs: Dict[str, Any] = {}
    if use_overrides:
        if request.model:
            kwargs["model"] = request.model
        if request.api_key:
            kwargs["api_key"] = request.api_key
        if request.base_url:
            kwargs["base_url"] = request.base_url
        if request.temperature is not None:
            kwargs["temperature"] = request.temperature
        if request.max_tokens is not None:
            kwargs["max_tokens"] = request.max_tokens
        if request.custom_headers:
            kwargs["extra_headers"] = request.custom_headers

    if provider.name == "ollama":
        kwargs["keep_alive"] = request.keep_alive or "15m"
        if request.num_ctx is not None:
            kwargs["num_ctx"] = request.num_ctx
        elif request.voice_mode:
            kwargs["num_ctx"] = 2048
        if request.think is not None:
            kwargs["think"] = request.think
        elif request.voice_mode:
            kwargs["think"] = False

    start = time.time()
    reply = await provider.generate(prepared, **kwargs)
    latency = (time.time() - start) * 1000
    last_user = next((m["content"] for m in reversed(msgs) if m["role"] == "user"), "")
    did_fallback = bool(request.provider) and not use_overrides
    send_details: Dict[str, Any] = {
        "model": request.model if use_overrides else getattr(provider, "model", None),
        "reply_chars": len(reply),
    }
    if did_fallback:
        send_details["requested_provider"] = request.provider
        send_details["fallback"] = True
        send_details["fallback_reason"] = f"'{request.provider}' is not configured or reachable"
    activity_log.record(
        category="chat",
        action="send",
        summary=last_user[:160],
        provider=provider.name,
        status="ok",
        latency_ms=latency,
        details=send_details,
    )
    return {
        "reply": reply,
        "provider": provider.name,
        "requested_provider": request.provider,
        "fallback": did_fallback,
        "conversation_id": request.conversation_id or "default-session",
        "status": "success",
    }

@router.post("/stream")
async def stream_message(request: ChatRequest):
    """Stream token chunks in real-time as Server-Sent Events (SSE)."""
    msgs = []
    if request.messages:
        msgs = [{"role": m.role, "content": m.content} for m in request.messages]
    elif request.message:
        msgs = [{"role": "user", "content": request.message}]
    else:
        raise HTTPException(status_code=400, detail="No message provided")

    async def event_generator():
        start = time.time()
        last_user = next((m["content"] for m in reversed(msgs) if m["role"] == "user"), "")
        used_provider = request.provider or "auto"
        used_model = request.model
        fallback_from: Optional[str] = None
        fallback_reason: Optional[str] = None
        chars = 0
        try:
            async for chunk in ai_router.stream_chat(
                messages=msgs,
                provider_name=request.provider,
                system_prompt=request.system_prompt,
                model=request.model,
                api_key=request.api_key,
                base_url=request.base_url,
                temperature=request.temperature,
                max_tokens=request.max_tokens,
                extra_headers=request.custom_headers,
                voice_mode=bool(request.voice_mode),
                num_ctx=request.num_ctx,
                think=request.think,
                keep_alive=request.keep_alive,
            ):
                if chunk.provider:
                    used_provider = chunk.provider
                if chunk.model:
                    used_model = chunk.model
                if chunk.meta and chunk.meta.get("fallback"):
                    fallback_from = chunk.meta.get("requested_provider")
                    fallback_reason = chunk.meta.get("fallback_reason")
                if chunk.content:
                    chars += len(chunk.content)
                payload = json.dumps(chunk.model_dump())
                yield f"data: {payload}\n\n"
            stream_details: Dict[str, Any] = {
                "model": used_model,
                "reply_chars": chars,
                "messages_count": len(msgs),
            }
            if fallback_from:
                stream_details["requested_provider"] = fallback_from
                stream_details["fallback"] = True
                stream_details["fallback_reason"] = fallback_reason
            activity_log.record(
                category="chat",
                action="stream",
                summary=last_user[:160],
                provider=used_provider,
                status="ok",
                latency_ms=(time.time() - start) * 1000,
                details=stream_details,
            )
        except Exception as e:
            logger.error(f"Error in chat stream generator: {e}")
            activity_log.record(
                category="chat",
                action="stream",
                summary=last_user[:160],
                provider=used_provider,
                status="error",
                latency_ms=(time.time() - start) * 1000,
                details={"error": str(e)},
            )
            err_payload = json.dumps({"error": str(e), "done": True})
            yield f"data: {err_payload}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )
