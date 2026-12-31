import asyncio
import io
import platform
import re
import tempfile
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import edge_tts
import httpx
from app.core.logging import logger
from app.models.manager import find_ffmpeg_binary, find_piper_binary, model_manager

EDGE_VOICES: List[Dict[str, Any]] = [
    {
        "id": "en-US-JennyNeural",
        "name": "Jenny (Studio AI)",
        "gender": "Female",
        "language": "en-US",
        "accent": "US",
        "provider": "edge_tts",
        "description": "Warm, natural, crystal clear conversational tone",
        "isDefault": True,
    },
    {
        "id": "en-US-GuyNeural",
        "name": "Guy (Studio AI)",
        "gender": "Male",
        "language": "en-US",
        "accent": "US",
        "provider": "edge_tts",
        "description": "Deep, confident, friendly voice",
    },
    {
        "id": "hi-IN-MadhurNeural",
        "name": "Madhur (Hindi Male)",
        "gender": "Male",
        "language": "hi-IN",
        "accent": "IN",
        "provider": "edge_tts",
        "description": "Natural Hindi male voice (Edge-TTS)",
    },
    {
        "id": "hi-IN-SwaraNeural",
        "name": "Swara (Hindi Female)",
        "gender": "Female",
        "language": "hi-IN",
        "accent": "IN",
        "provider": "edge_tts",
        "description": "Clear, expressive Hindi female voice (Edge-TTS)",
    },
    {
        "id": "en-US-AvaMultilingualNeural",
        "name": "Ava (Hindi + English)",
        "gender": "Female",
        "language": "multilingual",
        "accent": "Multi",
        "provider": "edge_tts",
        "description": "Switches naturally between English and Hindi/Hinglish",
    },
    {
        "id": "en-US-AndrewMultilingualNeural",
        "name": "Andrew (Hindi + English Male)",
        "gender": "Male",
        "language": "multilingual",
        "accent": "Multi",
        "provider": "edge_tts",
        "description": "Natural male voice for English and Hindi/Hinglish",
    },
    {
        "id": "en-US-AriaNeural",
        "name": "Aria (Expressive)",
        "gender": "Female",
        "language": "en-US",
        "accent": "US",
        "provider": "edge_tts",
        "description": "Polished, professional, expressive delivery",
    },
    {
        "id": "en-US-ChristopherNeural",
        "name": "Christopher (Smooth)",
        "gender": "Male",
        "language": "en-US",
        "accent": "US",
        "provider": "edge_tts",
        "description": "Smooth, relaxed, storyteller voice",
    },
    {
        "id": "en-GB-SoniaNeural",
        "name": "Sonia (British)",
        "gender": "Female",
        "language": "en-GB",
        "accent": "UK",
        "provider": "edge_tts",
        "description": "Refined, articulate British accent",
    },
    {
        "id": "en-US-AnaNeural",
        "name": "Ana (Youthful)",
        "gender": "Female",
        "language": "en-US",
        "accent": "US",
        "provider": "edge_tts",
        "description": "Friendly, energetic, clear voice",
    },
]

# Backwards-compatible alias
AVAILABLE_VOICES = EDGE_VOICES

_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0000FE00-\U0000FE0F"
    "\U0000200D"
    "\U0001F1E6-\U0001F1FF"
    "]+",
    flags=re.UNICODE,
)


def strip_emojis_for_speech(text: str) -> str:
    """Remove emojis and collapse extra whitespace so TTS never reads emoji names."""
    cleaned = _EMOJI_RE.sub(" ", text)
    return re.sub(r"\s+", " ", cleaned).strip()


class BaseTTSProvider(ABC):
    def __init__(self, name: str):
        self.name = name

    @abstractmethod
    async def synthesize(
        self,
        text: str,
        voice: str,
        *,
        custom_url: Optional[str] = None,
        custom_api_key: Optional[str] = None,
        custom_voice_id: Optional[str] = None,
    ) -> Tuple[bytes, str]:
        """Return (audio_bytes, media_type), or (b'', '') on failure."""
        pass


class EdgeTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="edge_tts")

    @staticmethod
    def _resolve_edge_voice(text: str, voice: str) -> str:
        target = voice if (voice and "Neural" in voice) else "en-US-JennyNeural"
        has_devanagari = any("\u0900" <= ch <= "\u097f" for ch in text)
        if has_devanagari and not target.startswith("hi-IN") and "Multilingual" not in target:
            is_male = any(name in (voice or "") for name in ("Guy", "Christopher", "Andrew", "Madhur", "Rishi"))
            return "en-US-AndrewMultilingualNeural" if is_male else "en-US-AvaMultilingualNeural"
        return target

    async def synthesize(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str]:
        target_voice = self._resolve_edge_voice(text, voice)
        has_devanagari = any("\u0900" <= ch <= "\u097f" for ch in text)
        # Keep timeout snappy so Edge-TTS WebSocket stalls don't freeze voice for 40+ seconds
        timeout_s = max(8.0, min(20.0, 6.0 + len(text) * 0.08))
        for attempt in range(2):
            try:
                communicate = edge_tts.Communicate(text, target_voice)
                audio_buffer = io.BytesIO()

                async def _collect():
                    async for chunk in communicate.stream():
                        if chunk["type"] == "audio":
                            audio_buffer.write(chunk["data"])

                await asyncio.wait_for(_collect(), timeout=timeout_s)
                data = audio_buffer.getvalue()
                if data:
                    return data, "audio/mpeg"
            except TimeoutError:
                logger.warning(f"[TTS Edge] Timed out after {timeout_s:.1f}s ({target_voice}); skipping slow retry")
                break
            except Exception as e:
                logger.warning(f"[TTS Edge] Attempt {attempt + 1} failed ({target_voice}): {e}")
                if attempt == 0:
                    await asyncio.sleep(0.2)

        # If primary Edge-TTS voice stalls/fails, fall back consistently to a fast same-gender neural voice
        # (prevents random drops into offline macOS voices mid-conversation)
        is_male = any(name in target_voice for name in ("Andrew", "Brian", "Guy", "Christopher", "Madhur", "Rishi"))
        if has_devanagari:
            fallback_voice = "hi-IN-MadhurNeural" if is_male else "hi-IN-SwaraNeural"
        else:
            fallback_voice = "en-US-GuyNeural" if is_male else "en-US-JennyNeural"

        if fallback_voice != target_voice:
            try:
                communicate = edge_tts.Communicate(text, fallback_voice)
                audio_buffer = io.BytesIO()

                async def _collect_fb():
                    async for chunk in communicate.stream():
                        if chunk["type"] == "audio":
                            audio_buffer.write(chunk["data"])

                await asyncio.wait_for(_collect_fb(), timeout=10.0)
                data = audio_buffer.getvalue()
                if data:
                    logger.info(f"[TTS Edge] Consistent neural fallback: {target_voice} -> {fallback_voice}")
                    return data, "audio/mpeg"
            except Exception as e:
                logger.warning(f"[TTS Edge] Neural fallback failed ({fallback_voice}): {e}")
        return b"", ""


class PiperTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="piper")

    async def synthesize(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str]:
        piper_bin = find_piper_binary()
        model_path = model_manager.get_piper_model_path(voice)
        if not piper_bin or not model_path:
            return b"", ""

        with tempfile.TemporaryDirectory(prefix="kyro_piper_") as tmpdir:
            out_wav = Path(tmpdir) / "speech.wav"
            try:
                proc = await asyncio.create_subprocess_exec(
                    piper_bin, "--model", str(model_path), "--output_file", str(out_wav),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                _, stderr = await asyncio.wait_for(
                    proc.communicate(input=text.encode("utf-8")),
                    timeout=15.0,
                )
                if proc.returncode == 0 and out_wav.is_file():
                    return out_wav.read_bytes(), "audio/wav"
                logger.warning(f"[TTS Piper] Failed: {stderr.decode(errors='ignore').strip()}")
            except Exception as e:
                logger.warning(f"[TTS Piper] Error: {e}")
        return b"", ""


class CustomTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="custom")

    async def synthesize(
        self,
        text: str,
        voice: str,
        *,
        custom_url: Optional[str] = None,
        custom_api_key: Optional[str] = None,
        custom_voice_id: Optional[str] = None,
    ) -> Tuple[bytes, str]:
        url = (custom_url or "").strip()
        if not url:
            return b"", ""

        headers = {"Content-Type": "application/json"}
        if custom_api_key:
            headers["Authorization"] = f"Bearer {custom_api_key}"

        target_voice = (custom_voice_id or voice or "alloy").strip()
        is_openai_speech = url.lower().rstrip("/").endswith("/speech")
        payload = (
            {"model": "tts-1", "input": text, "voice": target_voice}
            if is_openai_speech
            else {"text": text, "voice": target_voice}
        )

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.post(url, headers=headers, json=payload)
                if res.status_code == 200 and res.content:
                    ctype = res.headers.get("content-type", "audio/mpeg").split(";")[0].strip()
                    return res.content, ctype or "audio/mpeg"
                logger.warning(f"[TTS Custom] {url} returned status {res.status_code}")
        except Exception as e:
            logger.warning(f"[TTS Custom] Request error: {e}")
        return b"", ""


class MacOSSayTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="macos_say")

    def _pick_voice(self, voice: str, text: str) -> str:
        has_devanagari = any("\u0900" <= ch <= "\u097f" for ch in text)
        if has_devanagari or voice.startswith("hi-IN") or voice.startswith("hi_IN"):
            return "Lekha"
        if voice in ("Lekha", "Rishi", "Samantha"):
            return voice
        if "en-IN" in voice or "Guy" in voice or "Christopher" in voice or "Andrew" in voice or "ryan" in voice:
            return "Rishi"
        return "Samantha"

    async def synthesize(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str]:
        if platform.system() != "Darwin":
            return b"", ""

        mac_voice = self._pick_voice(voice, text)
        with tempfile.TemporaryDirectory(prefix="kyro_say_") as tmpdir:
            aiff_path = Path(tmpdir) / "speech.aiff"
            wav_path = Path(tmpdir) / "speech.wav"
            try:
                proc = await asyncio.create_subprocess_exec(
                    "say", "-v", mac_voice, "-o", str(aiff_path), text,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                await asyncio.wait_for(proc.communicate(), timeout=15.0)
                if proc.returncode != 0 or not aiff_path.is_file():
                    return b"", ""

                ffmpeg_bin = find_ffmpeg_binary()
                if ffmpeg_bin:
                    conv = await asyncio.create_subprocess_exec(
                        ffmpeg_bin, "-y", "-loglevel", "error",
                        "-i", str(aiff_path), str(wav_path),
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                    )
                    await asyncio.wait_for(conv.communicate(), timeout=10.0)
                    if conv.returncode == 0 and wav_path.is_file():
                        return wav_path.read_bytes(), "audio/wav"

                return aiff_path.read_bytes(), "audio/aiff"
            except Exception as e:
                logger.warning(f"[TTS macOS say] Error: {e}")
        return b"", ""


class TTSService:
    def __init__(self):
        self.providers: Dict[str, BaseTTSProvider] = {
            "edge_tts": EdgeTTSProvider(),
            "piper": PiperTTSProvider(),
            "custom": CustomTTSProvider(),
            "macos_say": MacOSSayTTSProvider(),
        }

    async def get_voices(self) -> List[Dict[str, Any]]:
        """Return Edge-TTS voices, installed Piper local voices, and macOS offline voices."""
        voices = list(EDGE_VOICES)

        for pack in model_manager.list_packs():
            if pack.category == "tts" and pack.engine == "piper" and pack.installed:
                voices.append(
                    {
                        "id": pack.model_ref,
                        "name": f"{pack.name} (Local Offline)",
                        "gender": pack.gender or "Neutral",
                        "language": pack.language,
                        "accent": pack.accent or "",
                        "provider": "piper",
                        "installed": True,
                        "description": pack.description,
                    }
                )

        if platform.system() == "Darwin":
            voices.extend(
                [
                    {
                        "id": "Samantha",
                        "name": "Samantha (macOS English)",
                        "gender": "Female",
                        "language": "en-US",
                        "accent": "US",
                        "provider": "macos_say",
                        "installed": True,
                        "description": "Zero-download built-in macOS US English voice",
                    },
                    {
                        "id": "Lekha",
                        "name": "Lekha (macOS Hindi)",
                        "gender": "Female",
                        "language": "hi-IN",
                        "accent": "IN",
                        "provider": "macos_say",
                        "installed": True,
                        "description": "Zero-download built-in macOS Hindi voice",
                    },
                    {
                        "id": "Rishi",
                        "name": "Rishi (macOS Indian EN)",
                        "gender": "Male",
                        "language": "en-IN",
                        "accent": "IN",
                        "provider": "macos_say",
                        "installed": True,
                        "description": "Zero-download built-in macOS Indian English voice",
                    },
                ]
            )
        return voices

    def _provider_order(
        self,
        voice: str,
        provider: str = "auto",
        custom_url: Optional[str] = None,
    ) -> List[str]:
        pref = (provider or "auto").strip().lower()
        if pref in self.providers:
            rest = [p for p in ("piper", "edge_tts", "custom", "macos_say") if p != pref]
            return [pref] + rest

        order: List[str] = []
        if custom_url:
            order.append("custom")
        if model_manager.get_piper_model_path(voice) is not None:
            order.append("piper")
        if voice in ("Lekha", "Rishi", "Samantha"):
            order.append("macos_say")
        for p in ("edge_tts", "piper", "macos_say"):
            if p not in order:
                order.append(p)
        return order

    async def synthesize_with_details(
        self,
        text: str,
        voice: str = "en-US-JennyNeural",
        provider: str = "auto",
        custom_url: Optional[str] = None,
        custom_api_key: Optional[str] = None,
        custom_voice_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Synthesize text and return audio bytes plus actual provider/voice/fallback metadata."""
        clean_text = strip_emojis_for_speech(text)
        if not clean_text:
            return {"data": b"", "media_type": "", "provider": "", "voice": voice, "fallback_from": None}

        order = self._provider_order(voice, provider, custom_url)
        requested = (provider or "auto").strip().lower()
        for name in order:
            engine = self.providers[name]
            data, media_type = await engine.synthesize(
                clean_text,
                voice,
                custom_url=custom_url,
                custom_api_key=custom_api_key,
                custom_voice_id=custom_voice_id,
            )
            if data:
                actual_voice = voice
                if name == "macos_say" and isinstance(engine, MacOSSayTTSProvider):
                    actual_voice = engine._pick_voice(voice, clean_text)
                elif name == "edge_tts":
                    actual_voice = EdgeTTSProvider._resolve_edge_voice(clean_text, voice)
                fallback_from = requested if (requested in self.providers and name != requested) else None
                return {
                    "data": data,
                    "media_type": media_type,
                    "provider": name,
                    "voice": actual_voice,
                    "fallback_from": fallback_from,
                }

        # Local Voicebox fallback if running on default port
        if not custom_url:
            data, media_type = await self.providers["custom"].synthesize(
                clean_text,
                voice,
                custom_url="http://localhost:17493/api/tts",
            )
            if data:
                return {
                    "data": data,
                    "media_type": media_type,
                    "provider": "custom",
                    "voice": voice,
                    "fallback_from": requested if requested in self.providers else None,
                }

        return {"data": b"", "media_type": "", "provider": "", "voice": voice, "fallback_from": None}

    async def synthesize_with_meta(
        self,
        text: str,
        voice: str = "en-US-JennyNeural",
        provider: str = "auto",
        custom_url: Optional[str] = None,
        custom_api_key: Optional[str] = None,
        custom_voice_id: Optional[str] = None,
    ) -> Tuple[bytes, str]:
        """Synthesize text into (audio_bytes, media_type) using pluggable TTS providers."""
        res = await self.synthesize_with_details(
            text,
            voice=voice,
            provider=provider,
            custom_url=custom_url,
            custom_api_key=custom_api_key,
            custom_voice_id=custom_voice_id,
        )
        return res["data"], res["media_type"]

    async def synthesize(self, text: str, voice: str = "en-US-JennyNeural") -> bytes:
        """Backwards-compatible helper returning raw audio bytes."""
        data, _ = await self.synthesize_with_meta(text, voice)
        return data


tts_service = TTSService()
