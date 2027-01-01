import asyncio
import base64
import io
import json
import os
import tempfile
import time
import wave
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Dict, List, Optional
import httpx
from pydantic import BaseModel
from app.core.config import settings
from app.core.logging import logger
from app.models.manager import find_ffmpeg_binary, find_tinyasr_binary, model_manager


class STTRequestContext(BaseModel):
    audio_bytes: bytes
    content_type: str = "audio/webm"
    language: str = "en-US"
    preferred_provider: str = "auto"
    preferred_model_pack: Optional[str] = None
    mode: str = "default"
    is_partial: bool = False
    gemini_api_key: Optional[str] = None
    groq_api_key: Optional[str] = None
    openai_api_key: Optional[str] = None
    custom_url: Optional[str] = None
    custom_api_key: Optional[str] = None
    custom_model: Optional[str] = None


_GEMINI_STT_COOLDOWN: Dict[str, float] = {}
_GEMINI_STT_COOLDOWN_SEC = 60.0
_GEMINI_STT_MODELS = [
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.5-flash-lite",
]


def _is_multilingual_request(ctx: STTRequestContext) -> bool:
    if (ctx.mode or "").strip().lower() == "live_multilingual":
        return True
    return (ctx.language or "").strip().lower() in ("auto", "multi", "hinglish")


def _build_gemini_stt_prompt(ctx: STTRequestContext) -> str:
    if _is_multilingual_request(ctx):
        return (
            "Transcribe the spoken audio verbatim into plain text with automatic detection across English, Hindi, and Hinglish:\n"
            "- If spoken purely in English, output natural English in Latin script.\n"
            "- If spoken purely in Hindi, output natural Hindi in Devanagari script (हिंदी).\n"
            "- If mixing Hindi and English (Hinglish), output natural Romanized Hinglish in Latin script "
            "(keep English words in English and Hindi words in natural Hinglish spelling, e.g. \"isme dark mode add kar do\").\n"
            "Output ONLY the transcribed text with natural punctuation. No labels, timestamps, quotes, or commentary. "
            "If there is no speech or only silence/background noise, output nothing."
        )
    return (
        "Transcribe the spoken speech in this audio verbatim into plain text. "
        "Output ONLY the transcription. If there is no speech or only silence/background noise, output nothing."
    )


def _build_whisper_form_data(ctx: STTRequestContext, model: str) -> Dict[str, str]:
    data: Dict[str, str] = {"model": model}
    if _is_multilingual_request(ctx):
        data["prompt"] = (
            "Multilingual dictation in English, हिंदी (Hindi), and Romanized Hinglish "
            "(for example: isme dark mode add kar do)."
        )
    elif ctx.language:
        data["language"] = ctx.language.split("-")[0].lower()
    return data


def _ordered_gemini_stt_models() -> List[str]:
    now = time.time()
    healthy = [m for m in _GEMINI_STT_MODELS if _GEMINI_STT_COOLDOWN.get(m, 0.0) <= now]
    cooling = [m for m in _GEMINI_STT_MODELS if _GEMINI_STT_COOLDOWN.get(m, 0.0) > now]
    return healthy + cooling


class STTResult(BaseModel):
    text: str = ""
    success: bool = False
    engine: Optional[str] = None
    language: Optional[str] = None
    latency_ms: float = 0.0
    message: Optional[str] = None


class BaseSTTProvider(ABC):
    def __init__(self, name: str):
        self.name = name

    @abstractmethod
    def is_available(self, ctx: STTRequestContext) -> bool:
        pass

    @abstractmethod
    async def transcribe(self, ctx: STTRequestContext) -> Optional[STTResult]:
        """Return STTResult on handled response, or None to fall through to next provider."""
        pass


def _pad_16k_mono_wav_fast(
    wav_bytes: bytes,
    out_path: Path,
    lead_ms: int = 180,
    trail_ms: int = 250,
) -> bool:
    """Fast pure-Python padding for 16kHz mono PCM16 WAV — bypasses ffmpeg subprocess."""
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as src:
            if (
                src.getnchannels() != 1
                or src.getsampwidth() != 2
                or src.getframerate() != 16000
                or src.getcomptype() != "NONE"
            ):
                return False
            frames = src.readframes(src.getnframes())
        lead_pad = b"\x00\x00" * int(16000 * lead_ms / 1000)
        trail_pad = b"\x00\x00" * int(16000 * trail_ms / 1000)
        with wave.open(str(out_path), "wb") as dst:
            dst.setnchannels(1)
            dst.setsampwidth(2)
            dst.setframerate(16000)
            dst.writeframes(lead_pad + frames + trail_pad)
        return out_path.is_file()
    except Exception:
        return False


class TinyASRSTTProvider(BaseSTTProvider):
    def __init__(self):
        super().__init__(name="tinyasr")

    def _resolve_pack(
        self,
        language: str,
        preferred_model_pack: Optional[str] = None,
    ) -> Optional[tuple[str, str]]:
        """Return (model_ref, lang_code) for an installed TinyASR pack."""
        if not model_manager.is_installed("tinyasr-vad"):
            return None

        if preferred_model_pack and preferred_model_pack != "auto":
            spec = model_manager.get_pack(preferred_model_pack)
            if spec and spec.engine == "tinyasr" and spec.category == "stt" and model_manager.is_installed(spec.id):
                return spec.model_ref, spec.language.split("/")[0]

        lang_raw = (language or "en").strip().lower()
        lang_prefix = lang_raw.split("-")[0]
        if lang_prefix == "auto":
            candidates = [("tinyasr-en", "en-es-it-pt", "en"), ("tinyasr-hi", "hi-mr-ur", "hi")]
        elif lang_prefix in ("hi", "mr", "ur"):
            candidates = [("tinyasr-hi", "hi-mr-ur", "hi"), ("tinyasr-en", "en-es-it-pt", "en")]
        else:
            candidates = [("tinyasr-en", "en-es-it-pt", "en"), ("tinyasr-hi", "hi-mr-ur", "hi")]
        for pack_id, model_ref, lang_code in candidates:
            if model_manager.is_installed(pack_id):
                return model_ref, lang_code
        for spec in model_manager.list_packs():
            if spec.engine == "tinyasr" and spec.category == "stt" and spec.installed:
                return spec.model_ref, spec.language.split("/")[0]
        return None

    def is_available(self, ctx: STTRequestContext) -> bool:
        return (
            find_tinyasr_binary() is not None
            and self._resolve_pack(ctx.language, ctx.preferred_model_pack) is not None
        )

    async def transcribe(self, ctx: STTRequestContext) -> Optional[STTResult]:
        tinyasr_bin = find_tinyasr_binary()
        resolved = self._resolve_pack(ctx.language, ctx.preferred_model_pack)
        if not tinyasr_bin or not resolved:
            return None

        model_ref, lang_code = resolved
        start = time.time()
        audio_mime = ctx.content_type.split(";")[0].strip().lower()
        ext = ".wav" if "wav" in audio_mime else ".webm"

        with tempfile.TemporaryDirectory(prefix="kyro_stt_") as tmpdir:
            src_path = Path(tmpdir) / f"input{ext}"
            wav_path = Path(tmpdir) / "audio_16k.wav"
            src_path.write_bytes(ctx.audio_bytes)

            target_wav = src_path
            if ext == ".wav" and _pad_16k_mono_wav_fast(ctx.audio_bytes, wav_path):
                target_wav = wav_path
            else:
                ffmpeg_bin = find_ffmpeg_binary()
                if ffmpeg_bin:
                    conv = await asyncio.create_subprocess_exec(
                        ffmpeg_bin, "-y", "-loglevel", "error",
                        "-i", str(src_path),
                        "-af", "adelay=180|180,apad=pad_dur=0.25",
                        "-ac", "1", "-ar", "16000",
                        str(wav_path),
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                    )
                    _, conv_err = await conv.communicate()
                    if conv.returncode == 0 and wav_path.is_file():
                        target_wav = wav_path
                    elif ext != ".wav":
                        logger.warning(f"[Voice STT] ffmpeg conversion failed: {conv_err.decode(errors='ignore').strip()}")
                        return None
                elif ext != ".wav":
                    logger.warning("[Voice STT] ffmpeg not found; cannot decode non-WAV audio for TinyASR.")
                    return None

            async def _run_tinyasr(m_ref: str, l_code: str) -> Optional[str]:
                proc = await asyncio.create_subprocess_exec(
                    tinyasr_bin, "transcribe", str(target_wav),
                    "--model", m_ref,
                    "--language", l_code,
                    "--offline", "--json",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout, stderr = await proc.communicate()
                if proc.returncode != 0:
                    logger.warning(f"[Voice STT] TinyASR failed ({m_ref}): {stderr.decode(errors='ignore').strip()}")
                    return None
                try:
                    data = json.loads(stdout.decode("utf-8"))
                    return (data.get("text") or "").strip()
                except Exception as e:
                    logger.warning(f"[Voice STT] TinyASR JSON parse error: {e}")
                    return None

            text = await _run_tinyasr(model_ref, lang_code)
            if text is None:
                return None

            # Fallback to the alternate installed TinyASR pack if primary returned empty text
            if not text and (not ctx.preferred_model_pack or ctx.preferred_model_pack == "auto"):
                alt_pack = (
                    ("tinyasr-en", "en-es-it-pt", "en")
                    if lang_code in ("hi", "mr", "ur")
                    else ("tinyasr-hi", "hi-mr-ur", "hi")
                )
                if model_manager.is_installed(alt_pack[0]):
                    alt_text = await _run_tinyasr(alt_pack[1], alt_pack[2])
                    if alt_text:
                        text = alt_text
                        model_ref, lang_code = alt_pack[1], alt_pack[2]

            latency = round((time.time() - start) * 1000, 1)
            logger.info(f"[Voice STT] TinyASR ({model_ref}/{lang_code}, {latency}ms): '{text}'")
            return STTResult(
                text=text,
                success=True,
                engine=f"tinyasr_{model_ref}",
                language=lang_code,
                latency_ms=latency,
            )


class GeminiSTTProvider(BaseSTTProvider):
    def __init__(self):
        super().__init__(name="gemini")

    def _api_key(self, ctx: STTRequestContext) -> Optional[str]:
        return ctx.gemini_api_key or settings.gemini_api_key or os.getenv("GEMINI_API_KEY")

    def is_available(self, ctx: STTRequestContext) -> bool:
        key = self._api_key(ctx)
        return bool(key and len(key.strip()) > 5)

    async def transcribe(self, ctx: STTRequestContext) -> Optional[STTResult]:
        key = self._api_key(ctx)
        if not key:
            return None

        audio_mime = ctx.content_type.split(";")[0].strip() or "audio/webm"
        b64_audio = base64.b64encode(ctx.audio_bytes).decode("utf-8")
        prompt_text = _build_gemini_stt_prompt(ctx)
        timeout_sec = 6.0 if ctx.is_partial else 10.0
        models_to_try = _ordered_gemini_stt_models()
        start = time.time()

        filtered_phrases = (
            "transcribe",
            "verbatim",
            "romanized",
            "devanagari",
            "00:00",
            "no speech",
            "[silence]",
            "(silence)",
        )

        for model_name in models_to_try:
            try:
                logger.info(f"[Voice STT] Transcribing via Google Gemini ({model_name})...")
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                payload = {
                    "contents": [{
                        "parts": [
                            {"inline_data": {"mime_type": audio_mime, "data": b64_audio}},
                            {"text": prompt_text},
                        ]
                    }],
                    "generationConfig": {"temperature": 0.0, "maxOutputTokens": 300},
                }
                async with httpx.AsyncClient(timeout=timeout_sec) as client:
                    res = await client.post(url, json=payload)
                    if res.status_code == 200:
                        data = res.json()
                        candidates = data.get("candidates", [])
                        if candidates:
                            parts = candidates[0].get("content", {}).get("parts", [])
                            if parts:
                                text = parts[0].get("text", "").strip()
                                latency = round((time.time() - start) * 1000, 1)
                                low_text = text.lower()
                                if (
                                    any(p in low_text for p in filtered_phrases)
                                    or len(text) < 2
                                ):
                                    logger.info(f"[Voice STT] Silence/hallucination filtered: '{text}'")
                                    return STTResult(text="", success=True, engine="gemini_filtered", latency_ms=latency)
                                logger.info(f"[Voice STT] Gemini transcript ({model_name}, {latency}ms): '{text}'")
                                return STTResult(text=text, success=True, engine=f"gemini_{model_name}", latency_ms=latency)
                    else:
                        if res.status_code in (404, 429):
                            _GEMINI_STT_COOLDOWN[model_name] = time.time() + _GEMINI_STT_COOLDOWN_SEC
                        logger.warning(f"[Voice STT] Gemini {model_name} returned status {res.status_code}")
            except Exception as e:
                logger.warning(f"[Voice STT] Gemini {model_name} transcription error: {e}")
        return None


class _OpenAICompatSTTProvider(BaseSTTProvider):
    def __init__(self, name: str, default_url: str, default_model: str):
        super().__init__(name=name)
        self.default_url = default_url
        self.default_model = default_model

    def _resolve_config(self, ctx: STTRequestContext) -> tuple[Optional[str], Optional[str], str]:
        if self.name == "groq":
            return self.default_url, (ctx.groq_api_key or settings.groq_api_key or os.getenv("GROQ_API_KEY")), self.default_model
        if self.name == "openai":
            return self.default_url, (ctx.openai_api_key or settings.openai_api_key or os.getenv("OPENAI_API_KEY")), self.default_model
        url = (ctx.custom_url or "").strip() or None
        if url and not url.endswith("/audio/transcriptions"):
            url = url.rstrip("/") + "/audio/transcriptions"
        return url, ctx.custom_api_key, (ctx.custom_model or self.default_model)

    def is_available(self, ctx: STTRequestContext) -> bool:
        url, key, _ = self._resolve_config(ctx)
        if self.name == "custom":
            return bool(url)
        return bool(url and key and len(key.strip()) > 5)

    async def transcribe(self, ctx: STTRequestContext) -> Optional[STTResult]:
        url, key, model = self._resolve_config(ctx)
        if not url or (self.name != "custom" and not key):
            return None

        audio_mime = ctx.content_type.split(";")[0].strip() or "audio/webm"
        ext = "wav" if "wav" in audio_mime else "webm"
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        data = _build_whisper_form_data(ctx, model)
        timeout_sec = 8.0 if ctx.is_partial else 15.0

        start = time.time()
        try:
            logger.info(f"[Voice STT] Transcribing via {self.name} ({model})...")
            async with httpx.AsyncClient(timeout=timeout_sec) as client:
                files = {"file": (f"audio.{ext}", ctx.audio_bytes, audio_mime)}
                res = await client.post(url, headers=headers, files=files, data=data)
                if res.status_code == 200:
                    text = res.json().get("text", "").strip()
                    latency = round((time.time() - start) * 1000, 1)
                    logger.info(f"[Voice STT] {self.name} transcript ({latency}ms): '{text}'")
                    return STTResult(text=text, success=True, engine=f"{self.name}_whisper", latency_ms=latency)
                logger.warning(f"[Voice STT] {self.name} returned status {res.status_code}: {res.text[:200]}")
        except Exception as e:
            logger.warning(f"[Voice STT] {self.name} error: {e}")
        return None


class STTRouter:
    def __init__(self):
        self.providers: Dict[str, BaseSTTProvider] = {
            "tinyasr": TinyASRSTTProvider(),
            "gemini": GeminiSTTProvider(),
            "groq": _OpenAICompatSTTProvider(
                name="groq",
                default_url="https://api.groq.com/openai/v1/audio/transcriptions",
                default_model="whisper-large-v3-turbo",
            ),
            "openai": _OpenAICompatSTTProvider(
                name="openai",
                default_url="https://api.openai.com/v1/audio/transcriptions",
                default_model="whisper-1",
            ),
            "custom": _OpenAICompatSTTProvider(
                name="custom",
                default_url="",
                default_model="whisper-1",
            ),
        }

    def get_provider_order(self, preferred: str = "auto", mode: str = "default") -> List[str]:
        if (mode or "").strip().lower() == "live_multilingual":
            default_order = ["custom", "gemini", "groq", "openai", "tinyasr"]
        else:
            default_order = ["custom", "tinyasr", "gemini", "groq", "openai"]
        pref = (preferred or "auto").strip().lower()
        if pref in self.providers:
            return [pref] + [p for p in default_order if p != pref]
        return default_order

    async def transcribe(self, ctx: STTRequestContext) -> STTResult:
        attempted_available = False
        for name in self.get_provider_order(ctx.preferred_provider, mode=ctx.mode):
            provider = self.providers[name]
            if not provider.is_available(ctx):
                continue
            attempted_available = True
            result = await provider.transcribe(ctx)
            if result is not None:
                return result

        if attempted_available:
            logger.warning(f"[Voice STT] All configured STT providers failed for chunk ({len(ctx.audio_bytes)} bytes).")
            return STTResult(text="", success=False, message="stt_provider_error")

        logger.info(f"[Voice STT] Audio chunk received ({len(ctx.audio_bytes)} bytes) with no local/cloud STT ready.")
        return STTResult(text="", success=True, message="no_stt_provider_configured")


stt_router = STTRouter()
