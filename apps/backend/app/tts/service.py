import asyncio
import atexit
from collections import deque
import io
import json
import os
import platform
import re
import signal
import sys
import tempfile
import time
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple
import edge_tts
import httpx
from app.core.logging import logger
from app.models.manager import (
    find_ffmpeg_binary,
    find_mithi_runtime,
    find_piper_binary,
    model_manager,
)

MITHI_TINY_VOICES: List[Tuple[str, str, str]] = [
    ("charvi", "Charvi", "Female"),
    ("satvik", "Satvik", "Male"),
]
MITHI_EDGE_VOICES: List[Tuple[str, str, str]] = [
    ("charvi", "Charvi", "Female"),
    ("satvik", "Satvik", "Male"),
    ("ahana", "Ahana", "Female"),
    ("anirban", "Anirban", "Male"),
    ("vaidehi", "Vaidehi", "Female"),
    ("nakul", "Nakul", "Male"),
    ("malini", "Malini", "Female"),
    ("vasant", "Vasant", "Male"),
    ("jahnavi", "Jahnavi", "Female"),
    ("siddhant", "Siddhant", "Male"),
]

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


_EDGE_VOICE_COOLDOWN: Dict[str, float] = {}
_EDGE_COOLDOWN_SEC = 25.0


def _is_voice_cooling(voice: str) -> bool:
    return _EDGE_VOICE_COOLDOWN.get(voice, 0.0) > time.time()


def _mark_voice_cooling(voice: str) -> None:
    if voice:
        _EDGE_VOICE_COOLDOWN[voice] = time.time() + _EDGE_COOLDOWN_SEC


def _consistent_bilingual_fallback(voice: str) -> str:
    """Return one consistent bilingual neural voice per gender so English and Hindi never switch speakers."""
    is_male = any(name in (voice or "") for name in ("Andrew", "Brian", "Guy", "Christopher", "Madhur", "Rishi"))
    return "hi-IN-MadhurNeural" if is_male else "hi-IN-SwaraNeural"


class EdgeTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="edge_tts")
        self._sem_loop_id: Optional[int] = None
        self._sem: Optional[asyncio.Semaphore] = None

    def _get_semaphore(self) -> asyncio.Semaphore:
        loop_id = id(asyncio.get_running_loop())
        if self._sem is None or self._sem_loop_id != loop_id:
            self._sem_loop_id = loop_id
            self._sem = asyncio.Semaphore(4)
        return self._sem

    @staticmethod
    def _resolve_edge_voice(text: str, voice: str) -> str:
        target = voice if (voice and "Neural" in voice) else "en-US-JennyNeural"
        has_devanagari = any("\u0900" <= ch <= "\u097f" for ch in text)
        if has_devanagari and not target.startswith("hi-IN") and "Multilingual" not in target:
            is_male = any(name in (voice or "") for name in ("Guy", "Christopher", "Andrew", "Madhur", "Rishi"))
            return "en-US-AndrewMultilingualNeural" if is_male else "en-US-AvaMultilingualNeural"
        return target

    async def _stream_once(self, text: str, voice_name: str, timeout_s: float) -> Tuple[bytes, str]:
        communicate = edge_tts.Communicate(text, voice_name)
        audio_buffer = io.BytesIO()

        async def _collect():
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_buffer.write(chunk["data"])

        await asyncio.wait_for(_collect(), timeout=timeout_s)
        data = audio_buffer.getvalue()
        if data:
            return data, "audio/mpeg"
        return b"", ""

    async def synthesize_with_voice(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str, str]:
        target_voice = self._resolve_edge_voice(text, voice)
        fallback_voice = _consistent_bilingual_fallback(target_voice)
        primary_timeout = max(7.0, min(14.0, 6.5 + len(text) * 0.03))
        fallback_timeout = max(6.5, min(12.0, 6.0 + len(text) * 0.03))

        candidates: List[Tuple[str, float]] = []
        if not _is_voice_cooling(target_voice):
            candidates.append((target_voice, primary_timeout))
        else:
            logger.info(f"[TTS Edge] Skipping cooling voice {target_voice}; using {fallback_voice}")
        if fallback_voice != target_voice and not _is_voice_cooling(fallback_voice):
            candidates.append((fallback_voice, fallback_timeout))

        sem = self._get_semaphore()
        async with sem:
            for candidate_voice, timeout_s in candidates:
                for attempt in range(2):
                    try:
                        data, media_type = await self._stream_once(text, candidate_voice, timeout_s)
                        if data:
                            if candidate_voice != target_voice:
                                logger.info(f"[TTS Edge] Consistent neural fallback: {target_voice} -> {candidate_voice}")
                            return data, media_type, candidate_voice
                        if attempt == 0:
                            await asyncio.sleep(0.15)
                            continue
                        _mark_voice_cooling(candidate_voice)
                    except TimeoutError:
                        if attempt == 0:
                            await asyncio.sleep(0.15)
                            continue
                        _mark_voice_cooling(candidate_voice)
                        logger.warning(f"[TTS Edge] Timed out after {timeout_s:.1f}s ({candidate_voice}); cooling for {int(_EDGE_COOLDOWN_SEC)}s")
                    except Exception as e:
                        if attempt == 0:
                            await asyncio.sleep(0.15)
                            continue
                        _mark_voice_cooling(candidate_voice)
                        logger.warning(f"[TTS Edge] Failed ({candidate_voice}): {e}")
        return b"", "", target_voice

    async def synthesize(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str]:
        data, media_type, _ = await self.synthesize_with_voice(text, voice, **kwargs)
        return data, media_type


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


_MITHI_WORKER_SCRIPT = Path(__file__).with_name("mithi_worker.py")
_MITHI_WORKER_PIDS: set[int] = set()


def _cleanup_mithi_workers() -> None:
    for pid in list(_MITHI_WORKER_PIDS):
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    _MITHI_WORKER_PIDS.clear()


atexit.register(_cleanup_mithi_workers)


class _MithiWorkerHandle:
    """Manages one persistent Mithi worker subprocess for a single model pack."""

    def __init__(self, pack_dir: Path):
        self.pack_dir = pack_dir
        self.proc: Optional[asyncio.subprocess.Process] = None
        self.loop_id: Optional[int] = None
        self.lock: Optional[asyncio.Lock] = None
        self._stderr_tail: Deque[str] = deque(maxlen=30)
        self._stderr_task: Optional[asyncio.Task] = None

    def _get_lock(self) -> asyncio.Lock:
        loop_id = id(asyncio.get_running_loop())
        if self.lock is None or self.loop_id != loop_id:
            if self.loop_id is not None and self.loop_id != loop_id:
                self._terminate_now()
            self.loop_id = loop_id
            self.lock = asyncio.Lock()
        return self.lock

    def _terminate_now(self) -> None:
        proc = self.proc
        self.proc = None
        if self._stderr_task and not self._stderr_task.done():
            self._stderr_task.cancel()
        self._stderr_task = None
        if proc is None:
            return
        if proc.pid:
            _MITHI_WORKER_PIDS.discard(proc.pid)
        if proc.returncode is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    async def _close(self) -> None:
        proc = self.proc
        self.proc = None
        stderr_task = self._stderr_task
        self._stderr_task = None
        if proc is not None:
            if proc.pid:
                _MITHI_WORKER_PIDS.discard(proc.pid)
            if proc.returncode is None:
                try:
                    proc.terminate()
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except (ProcessLookupError, TimeoutError):
                    try:
                        proc.kill()
                        await asyncio.wait_for(proc.wait(), timeout=2.0)
                    except Exception:
                        pass
                except Exception:
                    pass
        if stderr_task and not stderr_task.done():
            stderr_task.cancel()

    async def _drain_stderr(self, stream: Optional[asyncio.StreamReader]) -> None:
        if stream is None:
            return
        try:
            while True:
                line = await stream.readline()
                if not line:
                    break
                text = line.decode("utf-8", errors="replace").strip()
                if text:
                    self._stderr_tail.append(text)
        except asyncio.CancelledError:
            pass
        except Exception:
            pass

    async def _ensure_ready(self) -> asyncio.subprocess.Process:
        if (
            self.proc is not None
            and self.proc.returncode is None
            and self.proc.stdin is not None
            and self.proc.stdout is not None
        ):
            return self.proc

        await self._close()
        self._stderr_tail.clear()
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            str(_MITHI_WORKER_SCRIPT),
            str(self.pack_dir),
            cwd=str(self.pack_dir),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=4 * 1024 * 1024,
        )
        self.proc = proc
        if proc.pid:
            _MITHI_WORKER_PIDS.add(proc.pid)
        self._stderr_task = asyncio.create_task(self._drain_stderr(proc.stderr))

        try:
            assert proc.stdout is not None
            ready_line = await asyncio.wait_for(proc.stdout.readline(), timeout=60.0)
            if not ready_line:
                detail = " | ".join(list(self._stderr_tail)[-4:])
                raise RuntimeError(f"Mithi worker exited during startup ({detail or 'no output'})")
            msg = json.loads(ready_line.decode("utf-8", errors="replace"))
            if not isinstance(msg, dict) or not msg.get("ready"):
                err = msg.get("error") if isinstance(msg, dict) else str(msg)
                detail = " | ".join(list(self._stderr_tail)[-4:])
                raise RuntimeError(f"Mithi worker startup failed: {err or detail}")
            logger.info(f"[TTS Mithi] Persistent worker ready for {self.pack_dir.name}")
            return proc
        except Exception:
            await self._close()
            raise

    async def synthesize(self, text: str, lang: str, voice: str, out_wav: Path) -> bool:
        lock = self._get_lock()
        async with lock:
            last_error: Optional[Exception] = None
            for attempt in range(2):
                try:
                    proc = await self._ensure_ready()
                    assert proc.stdin is not None and proc.stdout is not None
                    req = json.dumps(
                        {"text": text, "lang": lang, "voice": voice, "out": str(out_wav)},
                        ensure_ascii=False,
                    )
                    proc.stdin.write((req + "\n").encode("utf-8"))
                    await proc.stdin.drain()
                    resp_line = await asyncio.wait_for(proc.stdout.readline(), timeout=30.0)
                    if not resp_line:
                        detail = " | ".join(list(self._stderr_tail)[-4:])
                        raise RuntimeError(f"Mithi worker closed pipe ({detail or 'EOF'})")
                    msg = json.loads(resp_line.decode("utf-8", errors="replace"))
                    if isinstance(msg, dict) and msg.get("ok") and out_wav.is_file() and out_wav.stat().st_size > 44:
                        return True
                    err = msg.get("error") if isinstance(msg, dict) else str(msg)
                    raise RuntimeError(err or "Mithi synthesis returned empty audio")
                except Exception as exc:
                    last_error = exc
                    logger.warning(
                        f"[TTS Mithi] Worker attempt {attempt + 1} failed ({self.pack_dir.name}): {exc}"
                    )
                    await self._close()
            if last_error:
                logger.warning(f"[TTS Mithi] Giving up on {self.pack_dir.name}: {last_error}")
            return False


_MITHI_WORKERS: Dict[str, _MithiWorkerHandle] = {}


def _get_mithi_worker(pack_dir: Path) -> _MithiWorkerHandle:
    key = str(pack_dir.resolve())
    handle = _MITHI_WORKERS.get(key)
    if handle is None:
        handle = _MithiWorkerHandle(pack_dir.resolve())
        _MITHI_WORKERS[key] = handle
    return handle


class MithiTTSProvider(BaseTTSProvider):
    def __init__(self):
        super().__init__(name="mithi")

    async def _synthesize_oneshot(
        self,
        pack_dir: Path,
        text: str,
        lang: str,
        speaker: str,
        out_wav: Path,
    ) -> Tuple[bytes, str]:
        try:
            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                str(pack_dir / "run.py"),
                "--device",
                "cpu",
                "--lang",
                lang,
                "--voice",
                speaker,
                "--text",
                text,
                "--out",
                str(out_wav),
                cwd=str(pack_dir),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            _, stderr = await asyncio.wait_for(proc.communicate(), timeout=60.0)
            if proc.returncode == 0 and out_wav.is_file() and out_wav.stat().st_size > 44:
                return out_wav.read_bytes(), "audio/wav"
            logger.warning(f"[TTS Mithi] One-shot failed: {stderr.decode(errors='ignore').strip()[:300]}")
        except Exception as e:
            logger.warning(f"[TTS Mithi] One-shot error: {e}")
        return b"", ""

    async def synthesize(self, text: str, voice: str, **kwargs) -> Tuple[bytes, str]:
        if ":" in (voice or ""):
            pack_key, speaker = voice.split(":", 1)
        else:
            pack_key, speaker = (voice or "mithi-tiny"), "charvi"

        if not find_mithi_runtime():
            return b"", ""
        pack_dir = model_manager.get_mithi_model_dir(pack_key)
        if not pack_dir or not (pack_dir / "run.py").is_file():
            return b"", ""

        lang = "hi" if any("\u0900" <= ch <= "\u097f" for ch in text) else "en"
        speaker_name = (speaker or "charvi").strip() or "charvi"
        with tempfile.TemporaryDirectory(prefix="kyro_mithi_") as tmpdir:
            out_wav = Path(tmpdir) / "speech.wav"
            if _MITHI_WORKER_SCRIPT.is_file():
                ok = await _get_mithi_worker(pack_dir).synthesize(text, lang, speaker_name, out_wav)
                if ok and out_wav.is_file():
                    return out_wav.read_bytes(), "audio/wav"
                return b"", ""
            return await self._synthesize_oneshot(pack_dir, text, lang, speaker_name, out_wav)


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
        if (
            "en-IN" in voice
            or "Guy" in voice
            or "Christopher" in voice
            or "Andrew" in voice
            or "ryan" in voice
            or any(m in (voice or "").lower() for m in ("satvik", "anirban", "nakul", "vasant", "siddhant"))
        ):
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
                # Fast path: write standard PCM16 WAV directly without spawning ffmpeg
                direct_proc = await asyncio.create_subprocess_exec(
                    "say", "-v", mac_voice, "-o", str(wav_path),
                    "--data-format=LEI16@22050", text,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                await asyncio.wait_for(direct_proc.communicate(), timeout=10.0)
                if direct_proc.returncode == 0 and wav_path.is_file() and wav_path.stat().st_size > 44:
                    return wav_path.read_bytes(), "audio/wav"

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
            "mithi": MithiTTSProvider(),
            "custom": CustomTTSProvider(),
            "macos_say": MacOSSayTTSProvider(),
        }

    async def get_voices(self) -> List[Dict[str, Any]]:
        """Return Edge-TTS voices, installed Piper/Mithi local voices, and macOS offline voices."""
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
            elif pack.category == "tts" and pack.engine == "mithi" and pack.installed and find_mithi_runtime():
                voice_rows = MITHI_EDGE_VOICES if "edge" in pack.id else MITHI_TINY_VOICES
                tag = "Mithi Edge" if "edge" in pack.id else "Mithi Tiny"
                for key, label, gender in voice_rows:
                    voices.append(
                        {
                            "id": f"{pack.id}:{key}",
                            "name": f"{label} ({tag})",
                            "gender": gender,
                            "language": "multilingual",
                            "accent": "IN",
                            "provider": "mithi",
                            "installed": True,
                            "description": f"Offline 11-language Indian + English voice ({pack.name})",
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
            if pref == "mithi":
                return ["mithi", "piper", "edge_tts", "custom", "macos_say"]
            if voice in ("Lekha", "Rishi", "Samantha"):
                base_rest = ("macos_say", "edge_tts", "piper", "custom")
            else:
                base_rest = ("piper", "edge_tts", "custom", "macos_say")
            rest = [p for p in base_rest if p != pref]
            return [pref] + rest

        order: List[str] = []
        if custom_url:
            order.append("custom")
        if model_manager.get_piper_model_path(voice) is not None:
            order.append("piper")
        if (voice or "").startswith("mithi-") or model_manager.get_mithi_model_dir(voice) is not None:
            order.append("mithi")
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
            actual_voice = voice
            if name == "edge_tts" and isinstance(engine, EdgeTTSProvider):
                data, media_type, actual_voice = await engine.synthesize_with_voice(
                    clean_text,
                    voice,
                    custom_url=custom_url,
                    custom_api_key=custom_api_key,
                    custom_voice_id=custom_voice_id,
                )
            else:
                data, media_type = await engine.synthesize(
                    clean_text,
                    voice,
                    custom_url=custom_url,
                    custom_api_key=custom_api_key,
                    custom_voice_id=custom_voice_id,
                )
            if data:
                if name == "macos_say" and isinstance(engine, MacOSSayTTSProvider):
                    actual_voice = engine._pick_voice(voice, clean_text)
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
