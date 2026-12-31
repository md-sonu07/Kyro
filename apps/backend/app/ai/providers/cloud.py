import asyncio
import json
import time
from typing import AsyncGenerator, Dict, List, Optional
import httpx
from app.ai.providers.base import AIResponseChunk, BaseAIProvider, Message
from app.core.config import settings
from app.core.logging import logger

GEMINI_FALLBACK_MODELS = [
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
]

_GEMINI_MODEL_COOLDOWN: Dict[str, float] = {}
_GEMINI_COOLDOWN_SEC = 120.0


def _ordered_gemini_models(preferred: str, max_models: Optional[int] = None) -> List[str]:
    now = time.time()
    unique = list(dict.fromkeys([preferred, *GEMINI_FALLBACK_MODELS]))
    healthy = [m for m in unique if _GEMINI_MODEL_COOLDOWN.get(m, 0.0) <= now]
    cooling = [m for m in unique if _GEMINI_MODEL_COOLDOWN.get(m, 0.0) > now]
    ordered = healthy + cooling
    if isinstance(max_models, int) and max_models > 0:
        return ordered[:max_models]
    return ordered

OPENAI_COMPAT_URLS: Dict[str, str] = {
    "openai": "https://api.openai.com/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "deepseek": "https://api.deepseek.com/v1/chat/completions",
    "together": "https://api.together.xyz/v1/chat/completions",
}

DEFAULT_MODELS: Dict[str, str] = {
    "openai": "gpt-4o-mini",
    "groq": "llama-3.3-70b-versatile",
    "deepseek": "deepseek-chat",
    "claude": "claude-3-5-sonnet-latest",
    "gemini": "gemini-flash-latest",
    "custom": "local-model",
}


def _resolve_chat_completions_url(provider_type: str, base_url: Optional[str]) -> str:
    if base_url and base_url.strip():
        cleaned = base_url.strip().rstrip("/")
        if cleaned.endswith("/chat/completions"):
            return cleaned
        return f"{cleaned}/chat/completions"
    return OPENAI_COMPAT_URLS.get(provider_type, "")


def _build_gemini_payload(
    messages: List[Message],
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
) -> dict:
    system_parts = []
    contents = []
    for m in messages:
        if m.role == "system":
            if m.content:
                system_parts.append({"text": m.content})
        else:
            role = "user" if m.role == "user" else "model"
            contents.append({"role": role, "parts": [{"text": m.content}]})
    payload: dict = {"contents": contents}
    if system_parts:
        payload["systemInstruction"] = {"parts": system_parts}
    gen_cfg: dict = {}
    if temperature is not None:
        gen_cfg["temperature"] = temperature
    if max_tokens is not None:
        gen_cfg["maxOutputTokens"] = max_tokens
    if gen_cfg:
        payload["generationConfig"] = gen_cfg
    return payload


def _build_claude_payload(
    messages: List[Message],
    model: str,
    stream: bool,
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
) -> dict:
    system_texts = [m.content for m in messages if m.role == "system" and m.content]
    chat_msgs = [
        {"role": "user" if m.role == "user" else "assistant", "content": m.content}
        for m in messages
        if m.role != "system"
    ]
    payload: dict = {
        "model": model,
        "messages": chat_msgs,
        "max_tokens": max_tokens or 2048,
        "stream": stream,
    }
    if system_texts:
        payload["system"] = "\n\n".join(system_texts)
    if temperature is not None:
        payload["temperature"] = temperature
    return payload


class CloudProvider(BaseAIProvider):
    def __init__(self, provider_type: str = "openai", api_key: Optional[str] = None, model: Optional[str] = None):
        super().__init__(name=f"cloud_{provider_type}")
        self.provider_type = provider_type
        env_field = "anthropic_api_key" if provider_type == "claude" else f"{provider_type}_api_key"
        self.api_key = api_key or getattr(settings, env_field, None)
        self.model = model or DEFAULT_MODELS.get(provider_type, "gemini-flash-latest")

    def _effective_key(self, override: Optional[str]) -> Optional[str]:
        val = (override or "").strip()
        return val if val else self.api_key

    async def is_available(self) -> bool:
        if self.provider_type == "custom":
            return False  # Only active when caller supplies a base_url override
        return bool(self.api_key and len(self.api_key.strip()) > 5)

    def is_configured(self, api_key: Optional[str] = None, base_url: Optional[str] = None) -> bool:
        if self.provider_type == "custom":
            return bool(base_url and base_url.strip())
        key = self._effective_key(api_key)
        return bool(key and len(key.strip()) > 5)

    async def generate(self, messages: List[Message], **kwargs) -> str:
        api_key = self._effective_key(kwargs.get("api_key"))
        model = (kwargs.get("model") or "").strip() or self.model
        base_url = kwargs.get("base_url")
        temperature = kwargs.get("temperature")
        max_tokens = kwargs.get("max_tokens")
        extra_headers = kwargs.get("extra_headers") or {}
        timeout_s = float(kwargs.get("timeout_s") or 30.0)
        max_models = kwargs.get("max_models")

        if not self.is_configured(api_key=kwargs.get("api_key"), base_url=base_url):
            if self.provider_type == "custom":
                return "[Custom LLM] No endpoint Base URL configured in Settings."
            return (
                f"[Cloud Provider: {self.provider_type}] No API key configured. "
                f"Please add {self.provider_type.upper()}_API_KEY to your .env file or Settings."
            )

        # OpenAI-compatible endpoints (OpenAI, Groq, DeepSeek, Together, Custom LMStudio/vLLM)
        if self.provider_type in OPENAI_COMPAT_URLS or self.provider_type == "custom":
            url = _resolve_chat_completions_url(self.provider_type, base_url)
            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            payload: dict = {
                "model": model,
                "messages": [{"role": m.role, "content": m.content} for m in messages],
                "stream": False,
            }
            if temperature is not None:
                payload["temperature"] = temperature
            if max_tokens is not None:
                payload["max_tokens"] = max_tokens

            async with httpx.AsyncClient(timeout=timeout_s if kwargs.get("timeout_s") else 60.0) as client:
                res = await client.post(url, headers=headers, json=payload)
                res.raise_for_status()
                data = res.json()
                return data["choices"][0]["message"]["content"]

        # Anthropic Claude
        if self.provider_type == "claude":
            cleaned = (base_url or "https://api.anthropic.com/v1").strip().rstrip("/")
            url = cleaned if cleaned.endswith("/messages") else f"{cleaned}/messages"
            headers = {
                "x-api-key": api_key or "",
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
                **extra_headers,
            }
            payload = _build_claude_payload(messages, model, stream=False, temperature=temperature, max_tokens=max_tokens)
            async with httpx.AsyncClient(timeout=timeout_s if kwargs.get("timeout_s") else 60.0) as client:
                res = await client.post(url, headers=headers, json=payload)
                res.raise_for_status()
                data = res.json()
                blocks = data.get("content", [])
                return "".join(b.get("text", "") for b in blocks if b.get("type") == "text")

        # Google Gemini
        if self.provider_type == "gemini":
            unique_models = _ordered_gemini_models(model, max_models=max_models)
            payload = _build_gemini_payload(messages, temperature=temperature, max_tokens=max_tokens)

            for model_name in unique_models:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
                try:
                    async with httpx.AsyncClient(timeout=timeout_s) as client:
                        res = await client.post(url, json=payload, headers=extra_headers)
                        if res.status_code == 200:
                            _GEMINI_MODEL_COOLDOWN.pop(model_name, None)
                            data = res.json()
                            return data["candidates"][0]["content"]["parts"][0]["text"]
                        if res.status_code in (404, 429, 503):
                            _GEMINI_MODEL_COOLDOWN[model_name] = time.time() + _GEMINI_COOLDOWN_SEC
                        logger.warning(f"Gemini {model_name} status {res.status_code}, trying next model...")
                except Exception as e:
                    _GEMINI_MODEL_COOLDOWN[model_name] = time.time() + _GEMINI_COOLDOWN_SEC
                    logger.warning(f"Gemini {model_name} error: {e}")

            return "All Gemini models currently rate-limited. Please retry shortly."

        return "Unsupported cloud provider type"

    async def stream(self, messages: List[Message], **kwargs) -> AsyncGenerator[AIResponseChunk, None]:
        api_key = self._effective_key(kwargs.get("api_key"))
        model = (kwargs.get("model") or "").strip() or self.model
        base_url = kwargs.get("base_url")
        temperature = kwargs.get("temperature")
        max_tokens = kwargs.get("max_tokens")
        extra_headers = kwargs.get("extra_headers") or {}
        timeout_s = float(kwargs.get("timeout_s") or 30.0)
        max_models = kwargs.get("max_models")

        if not self.is_configured(api_key=kwargs.get("api_key"), base_url=base_url):
            fallback_text = (
                f"Kyro provider ({self.provider_type}) requires configuration in Settings or .env. "
                "Switch to Local Ollama or add your key/endpoint."
            )
            for word in fallback_text.split(" "):
                await asyncio.sleep(0.03)
                yield AIResponseChunk(content=word + " ", done=False, model=model, provider=self.name)
            yield AIResponseChunk(content="", done=True, model=model, provider=self.name)
            return

        # Google Gemini streaming
        if self.provider_type == "gemini":
            unique_models = _ordered_gemini_models(model, max_models=max_models)
            payload = _build_gemini_payload(messages, temperature=temperature, max_tokens=max_tokens)
            stream_timeout = httpx.Timeout(connect=6.0, read=12.0, write=10.0, pool=6.0)

            for model_name in unique_models:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:streamGenerateContent?alt=sse&key={api_key}"
                try:
                    async with httpx.AsyncClient(timeout=stream_timeout) as client:
                        async with client.stream("POST", url, json=payload, headers=extra_headers) as response:
                            if response.status_code == 200:
                                _GEMINI_MODEL_COOLDOWN.pop(model_name, None)
                                async for line in response.aiter_lines():
                                    if not line or not line.startswith("data: "):
                                        continue
                                    data_str = line[6:].strip()
                                    try:
                                        data = json.loads(data_str)
                                        candidates = data.get("candidates", [])
                                        if candidates:
                                            parts = candidates[0].get("content", {}).get("parts", [])
                                            for p in parts:
                                                text = p.get("text", "")
                                                if text:
                                                    yield AIResponseChunk(content=text, done=False, model=model_name, provider=self.name)
                                    except Exception as e:
                                        logger.debug(f"Error parsing Gemini stream delta: {e}")
                                yield AIResponseChunk(content="", done=True, model=model_name, provider=self.name)
                                return
                            if response.status_code in (404, 429, 503):
                                _GEMINI_MODEL_COOLDOWN[model_name] = time.time() + _GEMINI_COOLDOWN_SEC
                            logger.warning(f"Gemini stream {model_name} returned {response.status_code}, trying fallback...")
                except Exception as e:
                    _GEMINI_MODEL_COOLDOWN[model_name] = time.time() + _GEMINI_COOLDOWN_SEC
                    logger.warning(f"Gemini stream error ({model_name}): {e}")

            yield AIResponseChunk(content="Gemini API is currently busy. Please try again in a moment.", done=True, model=model, provider=self.name)
            return

        # Anthropic Claude streaming
        if self.provider_type == "claude":
            cleaned = (base_url or "https://api.anthropic.com/v1").strip().rstrip("/")
            url = cleaned if cleaned.endswith("/messages") else f"{cleaned}/messages"
            headers = {
                "x-api-key": api_key or "",
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
                **extra_headers,
            }
            payload = _build_claude_payload(messages, model, stream=True, temperature=temperature, max_tokens=max_tokens)
            done_sent = False
            async with httpx.AsyncClient(timeout=120.0) as client:
                async with client.stream("POST", url, headers=headers, json=payload) as response:
                    response.raise_for_status()
                    async for line in response.aiter_lines():
                        if not line or not line.startswith("data: "):
                            continue
                        data_str = line[6:].strip()
                        try:
                            data = json.loads(data_str)
                            if data.get("type") == "content_block_delta":
                                text = data.get("delta", {}).get("text", "")
                                if text:
                                    yield AIResponseChunk(content=text, done=False, model=model, provider=self.name)
                            elif data.get("type") == "message_stop":
                                done_sent = True
                                yield AIResponseChunk(content="", done=True, model=model, provider=self.name)
                                break
                        except Exception as e:
                            logger.debug(f"Error parsing Claude stream delta: {e}")
            if not done_sent:
                yield AIResponseChunk(content="", done=True, model=model, provider=self.name)
            return

        # OpenAI-compatible streaming (OpenAI, Groq, DeepSeek, Together, Custom)
        if self.provider_type in OPENAI_COMPAT_URLS or self.provider_type == "custom":
            url = _resolve_chat_completions_url(self.provider_type, base_url)
            headers = {"Content-Type": "application/json", **extra_headers}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            payload = {
                "model": model,
                "messages": [{"role": m.role, "content": m.content} for m in messages],
                "stream": True,
            }
            if temperature is not None:
                payload["temperature"] = temperature
            if max_tokens is not None:
                payload["max_tokens"] = max_tokens

            done_sent = False
            async with httpx.AsyncClient(timeout=120.0) as client:
                async with client.stream("POST", url, headers=headers, json=payload) as response:
                    response.raise_for_status()
                    async for line in response.aiter_lines():
                        if not line or not line.startswith("data: "):
                            continue
                        data_str = line[6:].strip()
                        if data_str == "[DONE]":
                            done_sent = True
                            yield AIResponseChunk(content="", done=True, model=model, provider=self.name)
                            break
                        try:
                            data = json.loads(data_str)
                            delta = data["choices"][0]["delta"].get("content", "")
                            if delta:
                                yield AIResponseChunk(content=delta, done=False, model=model, provider=self.name)
                        except Exception as e:
                            logger.debug(f"Error parsing stream delta: {e}")
            if not done_sent:
                yield AIResponseChunk(content="", done=True, model=model, provider=self.name)
