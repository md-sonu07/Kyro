import httpx
import json
from typing import AsyncGenerator, List, Dict, Any, Optional
from app.ai.providers.base import BaseAIProvider, Message, AIResponseChunk
from app.core.config import settings
from app.core.logging import logger

class OllamaProvider(BaseAIProvider):
    def __init__(self, base_url: str = None, model: str = None):
        super().__init__(name="ollama")
        self.base_url = (base_url or settings.ollama_base_url).rstrip("/")
        self.model = model or settings.ollama_model

    async def is_available(self, base_url: Optional[str] = None) -> bool:
        """Check if local Ollama server is running and responding."""
        target_url = (base_url or self.base_url).rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=1.5) as client:
                res = await client.get(f"{target_url}/api/tags")
                return res.status_code == 200
        except Exception:
            return False

    async def list_models(self, base_url: Optional[str] = None) -> List[str]:
        """Fetch all installed models in local Ollama."""
        target_url = (base_url or self.base_url).rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                res = await client.get(f"{target_url}/api/tags")
                if res.status_code == 200:
                    data = res.json()
                    return [m.get("name") for m in data.get("models", [])]
        except Exception as e:
            logger.debug(f"Failed to list Ollama models: {e}")
        return []

    async def resolve_model(self, requested_model: Optional[str] = None, base_url: Optional[str] = None) -> str:
        if requested_model and requested_model.strip():
            return requested_model.strip()
        models = await self.list_models(base_url=base_url)
        if self.model in models:
            return self.model
        if models:
            return models[0]
        return self.model

    @staticmethod
    def _build_chat_payload(
        resolved_model: str,
        messages: List[Message],
        stream: bool,
        **kwargs,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "model": resolved_model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
            "stream": stream,
            "keep_alive": kwargs.get("keep_alive") or "15m",
        }
        options: Dict[str, Any] = {}
        if kwargs.get("temperature") is not None:
            options["temperature"] = kwargs["temperature"]
        if kwargs.get("max_tokens") is not None:
            options["num_predict"] = kwargs["max_tokens"]
        num_ctx = kwargs.get("num_ctx")
        if isinstance(num_ctx, int) and num_ctx > 0:
            options["num_ctx"] = num_ctx
        if options:
            payload["options"] = options
        if kwargs.get("think") is False:
            payload["think"] = False
        return payload

    async def warmup(
        self,
        model: Optional[str] = None,
        base_url: Optional[str] = None,
        keep_alive: str = "15m",
    ) -> Dict[str, Any]:
        """Preload Ollama model into RAM/GPU so the first voice turn starts immediately."""
        target_url = (base_url or self.base_url).rstrip("/")
        model_to_use = await self.resolve_model(model, base_url=target_url)
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(
                    f"{target_url}/api/chat",
                    json={
                        "model": model_to_use,
                        "messages": [],
                        "stream": False,
                        "keep_alive": keep_alive or "15m",
                    },
                )
                res.raise_for_status()
            return {"ok": True, "provider": "ollama", "model": model_to_use}
        except Exception as e:
            logger.debug(f"Ollama warmup skipped/failed ({model_to_use}): {e}")
            return {"ok": False, "provider": "ollama", "model": model_to_use, "error": str(e)}

    async def generate(self, messages: List[Message], **kwargs) -> str:
        target_url = (kwargs.get("base_url") or self.base_url).rstrip("/")
        model_to_use = await self.resolve_model(kwargs.get("model"), base_url=target_url)
        url = f"{target_url}/api/chat"
        payload = self._build_chat_payload(model_to_use, messages, stream=False, **kwargs)

        async with httpx.AsyncClient(timeout=60.0) as client:
            res = await client.post(url, json=payload)
            if res.status_code == 400 and "think" in payload:
                payload = {k: v for k, v in payload.items() if k != "think"}
                res = await client.post(url, json=payload)
            res.raise_for_status()
            data = res.json()
            return data.get("message", {}).get("content", "")

    async def stream(self, messages: List[Message], **kwargs) -> AsyncGenerator[AIResponseChunk, None]:
        target_url = (kwargs.get("base_url") or self.base_url).rstrip("/")
        model_to_use = await self.resolve_model(kwargs.get("model"), base_url=target_url)
        url = f"{target_url}/api/chat"
        payload = self._build_chat_payload(model_to_use, messages, stream=True, **kwargs)

        async with httpx.AsyncClient(timeout=120.0) as client:
            async with client.stream("POST", url, json=payload) as response:
                if response.status_code == 400 and "think" in payload:
                    retry_payload = {k: v for k, v in payload.items() if k != "think"}
                    async with client.stream("POST", url, json=retry_payload) as retry_resp:
                        retry_resp.raise_for_status()
                        async for line in retry_resp.aiter_lines():
                            if not line:
                                continue
                            try:
                                data = json.loads(line)
                                chunk_text = data.get("message", {}).get("content", "")
                                is_done = data.get("done", False)
                                yield AIResponseChunk(
                                    content=chunk_text,
                                    done=is_done,
                                    model=model_to_use,
                                    provider="ollama",
                                )
                                if is_done:
                                    break
                            except Exception as e:
                                logger.warning(f"Error parsing Ollama stream chunk: {e}")
                    return

                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line:
                        continue
                    try:
                        data = json.loads(line)
                        chunk_text = data.get("message", {}).get("content", "")
                        is_done = data.get("done", False)
                        yield AIResponseChunk(
                            content=chunk_text,
                            done=is_done,
                            model=model_to_use,
                            provider="ollama",
                        )
                        if is_done:
                            break
                    except Exception as e:
                        logger.warning(f"Error parsing Ollama stream chunk: {e}")
