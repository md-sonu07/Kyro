import time
from typing import Optional
import httpx
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel
from app.core.activity_log import activity_log
from app.models.manager import find_mithi_runtime, find_piper_binary, model_manager
from app.tts.service import MithiTTSProvider, PiperTTSProvider, tts_service
from app.voice.stt import STTRequestContext, TinyASRSTTProvider

router = APIRouter(prefix="/models", tags=["models"])


class CustomModelRequest(BaseModel):
    name: str
    category: str = "tts"
    engine: str = "custom"
    language: str = "en-US"
    model_ref: Optional[str] = None
    description: str = ""
    local_path: Optional[str] = None
    download_url: Optional[str] = None
    config_url: Optional[str] = None
    preview_url: Optional[str] = None


@router.get("")
async def list_models():
    """List all downloadable local STT/TTS/VAD model packs and install state."""
    packs = model_manager.list_packs()
    return {
        "models": [p.model_dump() for p in packs],
        "installed_total_mb": model_manager.installed_total_mb(),
        "engines": model_manager.engine_status(),
    }


@router.post("/custom")
async def add_custom_model(payload: CustomModelRequest):
    """Register a custom local model pack by disk path or download URL."""
    try:
        pack = model_manager.add_custom_pack(
            name=payload.name,
            category=payload.category,
            engine=payload.engine,
            language=payload.language,
            model_ref=payload.model_ref,
            description=payload.description,
            local_path=payload.local_path,
            download_url=payload.download_url,
            config_url=payload.config_url,
            preview_url=payload.preview_url,
        )
        return {"status": "added", "model": pack.model_dump()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{pack_id}/download")
async def download_model(pack_id: str):
    """Start downloading a local model pack in the background."""
    try:
        pack = await model_manager.start_download(pack_id)
        return {"status": "started" if pack.downloading else "installed", "model": pack.model_dump()}
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown model pack: {pack_id}")


@router.delete("/{pack_id}")
async def delete_model(pack_id: str):
    """Delete a downloaded local model pack from disk."""
    try:
        removed = model_manager.delete_pack(pack_id)
        return {"status": "deleted" if removed else "not_installed", "id": pack_id}
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Unknown model pack: {pack_id}")


@router.get("/{pack_id}/preview")
async def preview_model(pack_id: str):
    """Preview a TTS voice sample before/after download, or return STT sample metadata."""
    spec = model_manager.get_pack(pack_id)
    if not spec:
        raise HTTPException(status_code=404, detail=f"Unknown model pack: {pack_id}")

    if spec.category != "tts":
        return {
            "pack_id": spec.id,
            "sample_input": spec.sample_input,
            "sample_output": spec.sample_output,
            "sample_latency": spec.sample_latency,
        }

    sample_text = spec.sample_input or "Hello, I am Kyro."

    # 1. If installed locally with Piper CLI, synthesize live locally
    if spec.engine == "piper" and model_manager.is_installed(pack_id) and find_piper_binary():
        data, media_type = await PiperTTSProvider().synthesize(sample_text, spec.model_ref)
        if data:
            return Response(content=data, media_type=media_type or "audio/wav")

    if spec.engine == "mithi" and model_manager.is_installed(pack_id) and find_mithi_runtime():
        data, media_type = await MithiTTSProvider().synthesize(sample_text, f"{spec.id}:charvi")
        if data:
            return Response(content=data, media_type=media_type or "audio/wav")

    # 2. Remote official Piper preview sample MP3 (works BEFORE downloading)
    if spec.preview_url:
        try:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                res = await client.get(spec.preview_url)
                if res.status_code == 200 and res.content:
                    ctype = res.headers.get("content-type", "audio/mpeg").split(";")[0].strip()
                    return Response(content=res.content, media_type=ctype or "audio/mpeg")
        except Exception:
            pass

    # 3. Fallback sample synthesis with matching language voice
    if spec.language.startswith("hi"):
        fb_voice = "hi-IN-MadhurNeural"
    elif (spec.gender or "").lower() == "male":
        fb_voice = "en-US-GuyNeural"
    else:
        fb_voice = "en-US-JennyNeural"

    data, media_type = await tts_service.synthesize_with_meta(sample_text, voice=fb_voice, provider="auto")
    if data:
        return Response(content=data, media_type=media_type or "audio/mpeg")

    raise HTTPException(status_code=502, detail="Unable to load voice preview sample")


@router.post("/{pack_id}/test")
async def test_model(pack_id: str):
    """Run a quick live self-test on an installed local STT or TTS pack."""
    spec = model_manager.get_pack(pack_id)
    if not spec:
        raise HTTPException(status_code=404, detail=f"Unknown model pack: {pack_id}")
    if not model_manager.is_installed(pack_id):
        raise HTTPException(status_code=400, detail=f"Model pack '{pack_id}' is not installed")

    start = time.time()
    sample_text = spec.sample_input or "Hello, open Chrome."

    if spec.category == "stt" and spec.engine == "tinyasr":
        voice_id = "hi-IN-MadhurNeural" if spec.language.startswith("hi") else "en-US-GuyNeural"
        audio_bytes, media_type = await tts_service.synthesize_with_meta(
            sample_text,
            voice=voice_id,
            provider="auto",
        )
        if not audio_bytes:
            return {"ok": False, "pack_id": pack_id, "error": "Failed to generate test audio"}

        stt_ctx = STTRequestContext(
            audio_bytes=audio_bytes,
            content_type=media_type or "audio/mpeg",
            language=spec.language.split("/")[0],
            preferred_provider="tinyasr",
            preferred_model_pack=pack_id,
        )
        result = await TinyASRSTTProvider().transcribe(stt_ctx)
        if not result or not result.success:
            activity_log.record(
                category="model",
                action="test",
                summary=f"Test failed for {spec.name}",
                provider=spec.engine,
                status="error",
                details={"pack_id": pack_id},
            )
            return {"ok": False, "pack_id": pack_id, "error": "TinyASR failed to transcribe test clip"}

        activity_log.record(
            category="model",
            action="test",
            summary=f"Tested {spec.name}: {result.text[:120]}",
            provider=result.engine,
            status="ok",
            latency_ms=result.latency_ms,
            details={"pack_id": pack_id, "expected": sample_text},
        )
        return {
            "ok": True,
            "pack_id": pack_id,
            "engine": result.engine,
            "expected": sample_text,
            "transcript": result.text,
            "latency_ms": result.latency_ms,
        }

    if spec.category == "tts" and spec.engine == "piper":
        data, media_type = await PiperTTSProvider().synthesize(sample_text, spec.model_ref)
        latency = round((time.time() - start) * 1000, 1)
        if not data:
            return {"ok": False, "pack_id": pack_id, "error": "Piper CLI unavailable or synthesis failed"}
        activity_log.record(
            category="model",
            action="test",
            summary=f"Tested {spec.name} ({len(data)} bytes)",
            provider="piper",
            status="ok",
            latency_ms=latency,
            details={"pack_id": pack_id},
        )
        return {
            "ok": True,
            "pack_id": pack_id,
            "bytes": len(data),
            "media_type": media_type,
            "latency_ms": latency,
        }

    if spec.category == "tts" and spec.engine == "mithi":
        data, media_type = await MithiTTSProvider().synthesize(sample_text, f"{spec.id}:charvi")
        latency = round((time.time() - start) * 1000, 1)
        if not data:
            return {
                "ok": False,
                "pack_id": pack_id,
                "error": "Mithi Python runtime (torch, transformers, safetensors, soundfile) unavailable or synthesis failed",
            }
        activity_log.record(
            category="model",
            action="test",
            summary=f"Tested {spec.name} ({len(data)} bytes)",
            provider="mithi",
            status="ok",
            latency_ms=latency,
            details={"pack_id": pack_id},
        )
        return {
            "ok": True,
            "pack_id": pack_id,
            "bytes": len(data),
            "media_type": media_type,
            "latency_ms": latency,
        }

    return {"ok": True, "pack_id": pack_id, "note": "VAD pack verified on disk"}
