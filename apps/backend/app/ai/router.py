from typing import Dict, List, Optional, AsyncGenerator, Any
from app.ai.providers.base import BaseAIProvider, Message, AIResponseChunk
from app.ai.providers.ollama import OllamaProvider
from app.ai.providers.cloud import CloudProvider
from app.ai.providers.mock import MockKyroProvider
from app.ai.prompts.system import KYRO_SYSTEM_PROMPT
from app.core.config import settings
from app.core.logging import logger

class AIRouter:
    def __init__(self):
        self.providers: Dict[str, BaseAIProvider] = {
            "ollama": OllamaProvider(),
            "gemini": CloudProvider(provider_type="gemini", model="gemini-flash-latest"),
            "openai": CloudProvider(provider_type="openai"),
            "claude": CloudProvider(provider_type="claude"),
            "groq": CloudProvider(provider_type="groq"),
            "deepseek": CloudProvider(provider_type="deepseek"),
            "custom": CloudProvider(provider_type="custom"),
            "mock": MockKyroProvider(),
        }
        self.default_provider = "gemini"

    async def get_active_provider(
        self,
        requested: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
    ) -> BaseAIProvider:
        """Find the best available provider based on request, per-request overrides, or availability."""
        if requested and requested in self.providers:
            provider = self.providers[requested]
            if isinstance(provider, CloudProvider) and provider.is_configured(api_key=api_key, base_url=base_url):
                return provider
            if isinstance(provider, OllamaProvider) and await provider.is_available(base_url=base_url):
                return provider
            if await provider.is_available():
                return provider
            logger.info(f"Requested provider '{requested}' is not reachable. Falling back.")

        # Check Gemini Cloud
        gemini_p = self.providers["gemini"]
        if await gemini_p.is_available():
            return gemini_p

        # Check local Ollama
        ollama_p = self.providers["ollama"]
        if await ollama_p.is_available():
            return ollama_p

        # Check Cloud OpenAI / Groq
        for key in ("openai", "groq"):
            if await self.providers[key].is_available():
                return self.providers[key]

        # Fallback to Mock Kyro Provider for instant zero-config response
        return self.providers["mock"]

    async def list_available_providers(self) -> List[Dict[str, Any]]:
        result = []
        for name, provider in self.providers.items():
            avail = await provider.is_available()
            models = []
            if name == "ollama" and avail:
                models = await provider.list_models()
            result.append({
                "name": name,
                "available": avail,
                "models": models,
            })
        return result

    def prepare_messages(self, user_messages: List[Dict[str, str]], system_prompt: Optional[str] = None) -> List[Message]:
        msgs = [Message(role="system", content=system_prompt or KYRO_SYSTEM_PROMPT)]
        for m in user_messages:
            msgs.append(Message(role=m.get("role", "user"), content=m.get("content", "")))
        return msgs

    async def stream_chat(
        self,
        messages: List[Dict[str, str]],
        provider_name: Optional[str] = None,
        system_prompt: Optional[str] = None,
        model: Optional[str] = None,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        temperature: Optional[float] = None,
        max_tokens: Optional[int] = None,
        extra_headers: Optional[Dict[str, str]] = None,
        voice_mode: bool = False,
        num_ctx: Optional[int] = None,
        think: Optional[bool] = None,
        keep_alive: Optional[str] = None,
    ) -> AsyncGenerator[AIResponseChunk, None]:
        provider = await self.get_active_provider(
            provider_name,
            api_key=api_key,
            base_url=base_url,
        )
        # Apply overrides only when resolved provider matches the requested provider
        use_overrides = (not provider_name) or (
            provider.name == provider_name or provider.name == f"cloud_{provider_name}"
        )
        kwargs: Dict[str, Any] = {}
        if use_overrides:
            if model:
                kwargs["model"] = model
            if api_key:
                kwargs["api_key"] = api_key
            if base_url:
                kwargs["base_url"] = base_url
            if temperature is not None:
                kwargs["temperature"] = temperature
            if max_tokens is not None:
                kwargs["max_tokens"] = max_tokens
            if extra_headers:
                kwargs["extra_headers"] = extra_headers

        if provider.name == "ollama":
            kwargs["keep_alive"] = keep_alive or "15m"
            if num_ctx is not None:
                kwargs["num_ctx"] = num_ctx
            elif voice_mode:
                kwargs["num_ctx"] = 2048
            if think is not None:
                kwargs["think"] = think
            elif voice_mode:
                kwargs["think"] = False

        prepared = self.prepare_messages(messages, system_prompt)
        did_fallback = bool(provider_name) and not use_overrides
        logger.info(
            f"Routing chat stream to provider: {provider.name}"
            + (f" (fallback from '{provider_name}')" if did_fallback else "")
        )
        fallback_meta = (
            {
                "requested_provider": provider_name,
                "fallback": True,
                "fallback_reason": f"'{provider_name}' is not configured or reachable",
            }
            if did_fallback
            else None
        )
        async for chunk in provider.stream(prepared, **kwargs):
            if fallback_meta:
                chunk.meta = {**(chunk.meta or {}), **fallback_meta}
            yield chunk

ai_router = AIRouter()
