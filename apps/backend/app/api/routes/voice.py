import time
from typing import Optional
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from app.core.activity_log import activity_log
from app.models.manager import model_manager
from app.tts.service import tts_service
from app.voice.stt import STTRequestContext, stt_router
from app.core.logging import logger

router = APIRouter(prefix="/voice", tags=["voice"])


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, description="Text to synthesize into speech")
    voice: Optional[str] = Field("en-US-JennyNeural", description="Voice ID to use for speech generation")
    provider: Optional[str] = Field("auto", description="TTS provider: auto, edge_tts, piper, custom, macos_say")
    custom_url: Optional[str] = None
    custom_api_key: Optional[str] = None
    custom_voice_id: Optional[str] = None


class VoiceStatus(BaseModel):
    is_listening: bool
    is_speaking: bool
    stt_provider: str
    tts_provider: str


@router.get("/status")
async def voice_status():
    packs = model_manager.list_packs()
    return {
        "status": "idle",
        "stt_engine": "pluggable_stt_router",
        "tts_engine": "pluggable_tts_router",
        "wake_word": "Hey Kyro",
        "engines": model_manager.engine_status(),
        "installed_models": [p.id for p in packs if p.installed],
    }


@router.get("/voices")
async def get_available_voices():
    """Get Edge-TTS voices, installed local Piper voices, and macOS offline voices."""
    voices = await tts_service.get_voices()
    return {"voices": voices}


@router.post("/tts")
async def synthesize_speech(req: TTSRequest):
    """Synthesize text into audio using pluggable TTS providers (Edge-TTS, Piper, Custom, macOS say)."""
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    start = time.time()
    result = await tts_service.synthesize_with_details(
        req.text,
        voice=req.voice or "en-US-JennyNeural",
        provider=req.provider or "auto",
        custom_url=req.custom_url,
        custom_api_key=req.custom_api_key,
        custom_voice_id=req.custom_voice_id,
    )
    audio_bytes = result["data"]
    media_type = result["media_type"]
    actual_provider = result["provider"] or (req.provider or "auto")
    actual_voice = result["voice"] or (req.voice or "en-US-JennyNeural")
    fallback_from = result["fallback_from"]
    latency = (time.time() - start) * 1000
    if not audio_bytes:
        activity_log.record(
            category="tts",
            action="synthesize",
            summary=req.text.strip()[:140],
            provider=req.provider or "auto",
            status="error",
            latency_ms=latency,
            details={"voice": req.voice or "en-US-JennyNeural"},
        )
        raise HTTPException(status_code=500, detail="Failed to synthesize speech audio")

    details = {
        "voice": actual_voice,
        "requested_voice": req.voice or "en-US-JennyNeural",
        "requested_provider": req.provider or "auto",
        "bytes": len(audio_bytes),
        "media_type": media_type,
    }
    if fallback_from:
        details["fallback"] = True
        details["fallback_from"] = fallback_from
    activity_log.record(
        category="tts",
        action="synthesize",
        summary=req.text.strip()[:140],
        provider=actual_provider,
        status="ok",
        latency_ms=latency,
        details=details,
    )
    headers = {
        "X-TTS-Provider": actual_provider,
        "X-TTS-Voice": actual_voice,
        "Access-Control-Expose-Headers": "X-TTS-Provider, X-TTS-Voice, X-TTS-Fallback-From",
    }
    if fallback_from:
        headers["X-TTS-Fallback-From"] = fallback_from
    return Response(content=audio_bytes, media_type=media_type or "audio/mpeg", headers=headers)


@router.post("/transcribe")
async def transcribe_audio(request: Request):
    """Transcribe audio bytes using pluggable STT router (TinyASR local, Gemini, Groq, OpenAI, Custom)."""
    content_type = request.headers.get("content-type", "audio/webm")
    audio_bytes = await request.body()
    logger.info(f"[Voice STT] Received audio stream ({len(audio_bytes)} bytes), content-type: {content_type}")

    if not audio_bytes or len(audio_bytes) < 200:
        logger.warning(f"[Voice STT] Audio payload too small ({len(audio_bytes) if audio_bytes else 0} bytes). Ignoring.")
        return {"text": "", "success": False, "reason": "empty_audio"}

    mode = (request.headers.get("x-stt-mode") or "default").strip().lower()
    is_partial = (request.headers.get("x-stt-partial") or "").strip().lower() in ("1", "true", "yes")
    ctx = STTRequestContext(
        audio_bytes=audio_bytes,
        content_type=content_type,
        language=request.headers.get("x-stt-language") or "en-US",
        preferred_provider=request.headers.get("x-stt-provider") or "auto",
        preferred_model_pack=request.headers.get("x-stt-model-pack") or None,
        mode=mode,
        is_partial=is_partial,
        gemini_api_key=request.headers.get("x-gemini-api-key"),
        groq_api_key=request.headers.get("x-groq-api-key"),
        openai_api_key=request.headers.get("x-openai-api-key"),
        custom_url=request.headers.get("x-custom-stt-url"),
        custom_api_key=request.headers.get("x-custom-stt-key"),
        custom_model=request.headers.get("x-custom-stt-model"),
    )
    result = await stt_router.transcribe(ctx)
    if not ctx.is_partial:
        activity_log.record(
            category="stt",
            action="transcribe",
            summary=result.text[:160] if result.text else f"({result.message or 'silence'})",
            provider=result.engine or ctx.preferred_provider,
            status="ok" if result.success else "error",
            latency_ms=result.latency_ms,
            details={
                "language": result.language or ctx.language,
                "mode": ctx.mode,
                "audio_bytes": len(audio_bytes),
                "message": result.message,
            },
        )
    return result.model_dump()
