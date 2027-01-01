import asyncio
import hashlib
import importlib.util
import json
import os
import platform
import re
import shutil
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Dict, List, Optional
from urllib.parse import urlparse
import httpx
from pydantic import BaseModel
from app.core.activity_log import activity_log
from app.core.logging import logger

REPO_ROOT = Path(__file__).resolve().parents[4]
PIPER_MODELS_DIR = REPO_ROOT / "data" / "models" / "piper"
MITHI_MODELS_DIR = REPO_ROOT / "data" / "models" / "mithi"
CUSTOM_MODELS_DIR = REPO_ROOT / "data" / "models" / "custom"
CUSTOM_PACKS_FILE = REPO_ROOT / "data" / "models" / "custom_packs.json"


def get_tinyasr_cache_dir() -> Path:
    system = platform.system()
    if system == "Darwin":
        return Path.home() / "Library" / "Caches" / "tinyasr"
    if system == "Windows":
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(local_app_data) / "tinyasr" / "Cache"
    xdg_cache = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(xdg_cache) / "tinyasr"


def _find_binary(name: str, extra_paths: List[Path]) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    for candidate in extra_paths:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def find_tinyasr_binary() -> Optional[str]:
    return _find_binary(
        "tinyasr",
        [
            Path.home() / ".local" / "bin" / "tinyasr",
            Path("/opt/homebrew/bin/tinyasr"),
            Path("/usr/local/bin/tinyasr"),
        ],
    )


def find_piper_binary() -> Optional[str]:
    return _find_binary(
        "piper",
        [
            Path(sys.executable).parent / "piper",
            Path.home() / ".local" / "bin" / "piper",
            Path("/opt/homebrew/bin/piper"),
            Path("/usr/local/bin/piper"),
        ],
    )


def find_mithi_runtime() -> bool:
    """Return True if core Mithi Python inference dependencies are available."""
    required = (
        "torch",
        "transformers",
        "safetensors",
        "soundfile",
        "misaki",
        "espeakng_loader",
        "phonemizer",
    )
    return all(importlib.util.find_spec(mod) is not None for mod in required)


def find_ffmpeg_binary() -> Optional[str]:
    return _find_binary(
        "ffmpeg",
        [
            Path("/opt/homebrew/bin/ffmpeg"),
            Path("/usr/local/bin/ffmpeg"),
        ],
    )


class PackAsset(BaseModel):
    filename: str
    url: str
    size_bytes: int = 0
    sha256: Optional[str] = None


class ModelPackSpec(BaseModel):
    id: str
    name: str
    category: str  # "stt" | "tts" | "vad"
    engine: str  # "tinyasr" | "piper"
    model_ref: str  # tinyasr model id or piper voice id
    language: str
    size_bytes: int
    description: str
    assets: List[PackAsset]
    gender: Optional[str] = None
    accent: Optional[str] = None
    preview_url: Optional[str] = None
    sample_input: Optional[str] = None
    sample_output: Optional[str] = None
    sample_latency: Optional[str] = None
    is_custom: bool = False
    local_path: Optional[str] = None
    hf_repo: Optional[str] = None


class ModelPackInfo(BaseModel):
    id: str
    name: str
    category: str
    engine: str
    model_ref: str
    language: str
    size_bytes: int
    size_mb: float
    description: str
    installed: bool
    downloading: bool
    progress: int
    error: Optional[str] = None
    engine_available: bool
    gender: Optional[str] = None
    accent: Optional[str] = None
    preview_url: Optional[str] = None
    sample_input: Optional[str] = None
    sample_output: Optional[str] = None
    sample_latency: Optional[str] = None
    is_custom: bool = False
    local_path: Optional[str] = None


def _mithi_fallback_assets(repo_id: str) -> List[PackAsset]:
    core_files = (
        "config.json",
        "chars.json",
        "run.py",
        "decoder.safetensors",
        "writer.safetensors",
        "word_encoder.safetensors",
        "voices.safetensors",
    )
    return [
        PackAsset(
            filename=fname,
            url=f"https://huggingface.co/{repo_id}/resolve/main/{fname}",
        )
        for fname in core_files
    ]


PACK_CATALOG: List[ModelPackSpec] = [
    ModelPackSpec(
        id="tinyasr-en",
        name="TinyASR English",
        category="stt",
        engine="tinyasr",
        model_ref="en-es-it-pt",
        language="en",
        size_bytes=32201841,
        description="EN / ES / IT / PT offline STT",
        sample_input="Open Chrome and set brightness to eighty percent.",
        sample_output="Open Chrome and set brightness to 80%.",
        sample_latency="~0.75s",
        assets=[
            PackAsset(
                filename="7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20.gz",
                url="https://raw.githubusercontent.com/dkaraush/tinyasr/b96f6cd1c8d98f86b74098f58cad70a89b64b7c6/models/en-es-it-pt.tzf.gz",
                size_bytes=32201841,
                sha256="7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20",
            )
        ],
    ),
    ModelPackSpec(
        id="tinyasr-hi",
        name="TinyASR Hindi",
        category="stt",
        engine="tinyasr",
        model_ref="hi-mr-ur",
        language="hi",
        size_bytes=31845599,
        description="HI / MR / UR offline STT",
        sample_input="नमस्ते! मैं कायरो हूँ। क्रोम खोलो और स्क्रीन की ब्राइटनेस अस्सी प्रतिशत कर दो।",
        sample_output="नमस्ते, मैं कायरो हूँ. क्रोम खोलो और स्क्रीन की ब्राइटनेस 80% कर दो.",
        sample_latency="~0.79s",
        assets=[
            PackAsset(
                filename="5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840.gz",
                url="https://raw.githubusercontent.com/dkaraush/tinyasr/b96f6cd1c8d98f86b74098f58cad70a89b64b7c6/models/hi-mr-ur.tzf.gz",
                size_bytes=31845599,
                sha256="5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840",
            )
        ],
    ),
    ModelPackSpec(
        id="tinyasr-indic-east",
        name="TinyASR Indic East",
        category="stt",
        engine="tinyasr",
        model_ref="gu-bn-pa-si-or-as",
        language="gu/bn/pa",
        size_bytes=38290793,
        description="GU / BN / PA / SI / OR / AS offline STT",
        sample_input="Regional Indic voice command sample",
        sample_output="Offline transcription ready",
        sample_latency="~0.8s",
        assets=[
            PackAsset(
                filename="5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d.gz",
                url="https://raw.githubusercontent.com/dkaraush/tinyasr/b96f6cd1c8d98f86b74098f58cad70a89b64b7c6/models/gu-bn-pa-si-or-as.tzf.gz",
                size_bytes=38290793,
                sha256="5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d",
            )
        ],
    ),
    ModelPackSpec(
        id="tinyasr-indic-south",
        name="TinyASR Indic South",
        category="stt",
        engine="tinyasr",
        model_ref="ta-te-kn-ml",
        language="ta/te/kn/ml",
        size_bytes=38749394,
        description="TA / TE / KN / ML offline STT",
        sample_input="South Indic voice command sample",
        sample_output="Offline transcription ready",
        sample_latency="~0.8s",
        assets=[
            PackAsset(
                filename="650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853.gz",
                url="https://raw.githubusercontent.com/dkaraush/tinyasr/b96f6cd1c8d98f86b74098f58cad70a89b64b7c6/models/ta-te-kn-ml.tzf.gz",
                size_bytes=38749394,
                sha256="650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853",
            )
        ],
    ),
    ModelPackSpec(
        id="tinyasr-vad",
        name="Silero VAD v6.3",
        category="vad",
        engine="tinyasr",
        model_ref="silero_vad",
        language="multi",
        size_bytes=1936861,
        description="Shared voice activity detector for TinyASR",
        assets=[
            PackAsset(
                filename="4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13.gz",
                url="https://raw.githubusercontent.com/dkaraush/tinyasr/b96f6cd1c8d98f86b74098f58cad70a89b64b7c6/models/silero_vad.onnx.gz",
                size_bytes=1936861,
                sha256="4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
            )
        ],
    ),
    ModelPackSpec(
        id="piper-en-lessac-low",
        name="Piper Lessac (Low)",
        category="tts",
        engine="piper",
        model_ref="en_US-lessac-low",
        language="en-US",
        size_bytes=20 * 1024 * 1024,
        description="Compact offline English voice",
        gender="Female",
        accent="US",
        preview_url="https://rhasspy.github.io/piper-samples/samples/en/en_US/lessac/low/speaker_0.mp3",
        sample_input="Hello, I am Kyro, running completely offline on your Mac.",
        assets=[
            PackAsset(
                filename="en_US-lessac-low.onnx",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/low/en_US-lessac-low.onnx",
            ),
            PackAsset(
                filename="en_US-lessac-low.onnx.json",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/low/en_US-lessac-low.onnx.json",
            ),
        ],
    ),
    ModelPackSpec(
        id="piper-en-ryan",
        name="Piper Ryan (Male)",
        category="tts",
        engine="piper",
        model_ref="en_US-ryan-medium",
        language="en-US",
        size_bytes=63 * 1024 * 1024,
        description="Natural offline English male voice",
        gender="Male",
        accent="US",
        preview_url="https://rhasspy.github.io/piper-samples/samples/en/en_US/ryan/medium/speaker_0.mp3",
        sample_input="Hello, I am Kyro. Tell me what task you want me to handle next.",
        assets=[
            PackAsset(
                filename="en_US-ryan-medium.onnx",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx",
            ),
            PackAsset(
                filename="en_US-ryan-medium.onnx.json",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json",
            ),
        ],
    ),
    ModelPackSpec(
        id="piper-hi-rohan",
        name="Piper Rohan (Hindi)",
        category="tts",
        engine="piper",
        model_ref="hi_IN-rohan-medium",
        language="hi-IN",
        size_bytes=63 * 1024 * 1024,
        description="Clear offline Hindi male voice",
        gender="Male",
        accent="IN",
        preview_url="https://rhasspy.github.io/piper-samples/samples/hi/hi_IN/rohan/medium/speaker_0.mp3",
        sample_input="नमस्ते! मैं कायरो हूँ, आपका पर्सनल एआई असिस्टेंट।",
        assets=[
            PackAsset(
                filename="hi_IN-rohan-medium.onnx",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx",
            ),
            PackAsset(
                filename="hi_IN-rohan-medium.onnx.json",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx.json",
            ),
        ],
    ),
    ModelPackSpec(
        id="piper-hi-pratham",
        name="Piper Pratham (Hindi)",
        category="tts",
        engine="piper",
        model_ref="hi_IN-pratham-medium",
        language="hi-IN",
        size_bytes=63 * 1024 * 1024,
        description="Alternative offline Hindi male voice",
        gender="Male",
        accent="IN",
        preview_url="https://rhasspy.github.io/piper-samples/samples/hi/hi_IN/pratham/medium/speaker_0.mp3",
        sample_input="नमस्ते! बताइए आज मैं आपके लिए कौन-सा काम करूँ?",
        assets=[
            PackAsset(
                filename="hi_IN-pratham-medium.onnx",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx",
            ),
            PackAsset(
                filename="hi_IN-pratham-medium.onnx.json",
                url="https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx.json",
            ),
        ],
    ),
    ModelPackSpec(
        id="mithi-tiny",
        name="Mithi Tiny (11 Indic + EN)",
        category="tts",
        engine="mithi",
        model_ref="mithi-tiny",
        language="hi/en/indic",
        size_bytes=10 * 1024 * 1024,
        description="Ultra-compact ~10 MB offline Indian + English TTS (2 voices: Satvik, Charvi)",
        gender="Multi",
        accent="IN",
        sample_input="नमस्ते! मैं कायरो हूँ, आपका पर्सनल एआई असिस्टेंट।",
        hf_repo="Oomni/mithi-tiny",
        assets=_mithi_fallback_assets("Oomni/mithi-tiny"),
    ),
    ModelPackSpec(
        id="mithi-v1-edge",
        name="Mithi v1 Edge (10 Voices · 11 Langs)",
        category="tts",
        engine="mithi",
        model_ref="mithi-v1-edge",
        language="hi/en/indic",
        size_bytes=39 * 1024 * 1024,
        description="Compact ~39 MB offline Indian + English TTS (10 voices: Charvi, Satvik, Ahana, Anirban & more)",
        gender="Multi",
        accent="IN",
        sample_input="नमस्ते! मैं कायरो हूँ, आपका पर्सनल एआई असिस्टेंट।",
        hf_repo="Oomni/mithi-v1-edge",
        assets=_mithi_fallback_assets("Oomni/mithi-v1-edge"),
    ),
]


class ModelManager:
    def __init__(
        self,
        catalog: Optional[List[ModelPackSpec]] = None,
        tinyasr_dir: Optional[Path] = None,
        piper_dir: Optional[Path] = None,
        mithi_dir: Optional[Path] = None,
        custom_dir: Optional[Path] = None,
        custom_packs_file: Optional[Path] = None,
    ):
        source_catalog = PACK_CATALOG if catalog is None else catalog
        self._catalog: Dict[str, ModelPackSpec] = {p.id: p for p in source_catalog}
        self._tinyasr_dir = tinyasr_dir
        self._piper_dir = piper_dir
        self._mithi_dir = mithi_dir
        self._custom_dir = custom_dir
        self._custom_packs_file: Optional[Path] = (
            custom_packs_file
            if custom_packs_file is not None
            else (CUSTOM_PACKS_FILE if catalog is None else None)
        )
        self._downloading: Dict[str, bool] = {}
        self._progress: Dict[str, int] = {}
        self._errors: Dict[str, Optional[str]] = {}
        self._tasks: Dict[str, asyncio.Task] = {}
        self._load_custom_packs()

    def _load_custom_packs(self) -> None:
        if not self._custom_packs_file or not self._custom_packs_file.is_file():
            return
        try:
            raw = json.loads(self._custom_packs_file.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                logger.warning(f"[ModelManager] Expected list in {self._custom_packs_file}")
                return
            for item in raw:
                spec = ModelPackSpec.model_validate(item)
                spec.is_custom = True
                self._catalog[spec.id] = spec
        except Exception as e:
            logger.warning(f"[ModelManager] Failed loading custom packs from {self._custom_packs_file}: {e}")

    def _save_custom_packs(self) -> None:
        if not self._custom_packs_file:
            return
        self._custom_packs_file.parent.mkdir(parents=True, exist_ok=True)
        payload = [p.model_dump() for p in self._catalog.values() if p.is_custom]
        self._custom_packs_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def _dir_for_engine(self, engine: str) -> Path:
        if engine == "tinyasr":
            return self._tinyasr_dir or get_tinyasr_cache_dir()
        if engine == "piper":
            return self._piper_dir or PIPER_MODELS_DIR
        if engine == "mithi":
            return self._mithi_dir or MITHI_MODELS_DIR
        return self._custom_dir or CUSTOM_MODELS_DIR

    def _pack_dir(self, spec: ModelPackSpec) -> Path:
        base = self._dir_for_engine(spec.engine)
        if spec.engine == "mithi":
            return base / spec.id
        return base

    def _asset_paths(self, spec: ModelPackSpec) -> List[Path]:
        base = self._pack_dir(spec)
        return [base / asset.filename for asset in spec.assets]

    def get_pack(self, pack_id: str) -> Optional[ModelPackSpec]:
        return self._catalog.get(pack_id)

    def get_mithi_model_dir(self, voice_or_ref: str) -> Optional[Path]:
        pack_key = (voice_or_ref or "").split(":", 1)[0].strip()
        if not pack_key:
            return None
        for spec in self._catalog.values():
            if spec.engine == "mithi" and (spec.id == pack_key or spec.model_ref == pack_key):
                if spec.local_path:
                    local = Path(spec.local_path).expanduser()
                    return local if local.exists() else None
                if self.is_installed(spec.id):
                    return self._pack_dir(spec)
        return None

    def get_piper_model_path(self, model_ref: str) -> Optional[Path]:
        for spec in self._catalog.values():
            if spec.engine == "piper" and (spec.model_ref == model_ref or spec.id == model_ref):
                if spec.local_path:
                    local = Path(spec.local_path).expanduser()
                    return local if local.is_file() else None
                piper_dir = self._dir_for_engine("piper")
                onnx_path = piper_dir / f"{spec.model_ref}.onnx"
                json_path = piper_dir / f"{spec.model_ref}.onnx.json"
                if onnx_path.is_file() and json_path.is_file():
                    return onnx_path
                for asset in spec.assets:
                    if asset.filename.endswith(".onnx"):
                        candidate = piper_dir / asset.filename
                        if candidate.is_file():
                            return candidate
        return None

    def is_installed(self, pack_id: str) -> bool:
        spec = self._catalog.get(pack_id)
        if not spec:
            return False
        if spec.local_path:
            return Path(spec.local_path).expanduser().exists()
        if spec.engine == "mithi":
            pack_dir = self._pack_dir(spec)
            marker = pack_dir / ".installed.json"
            if marker.is_file():
                try:
                    data = json.loads(marker.read_text(encoding="utf-8"))
                    files = data.get("files") if isinstance(data, dict) else None
                    if isinstance(files, list) and len(files) > 0:
                        return all((pack_dir / rel).is_file() for rel in files)
                except Exception:
                    return False
            return (pack_dir / "run.py").is_file() and any(pack_dir.glob("*.safetensors"))
        if not spec.assets:
            return False
        for asset, path in zip(spec.assets, self._asset_paths(spec)):
            if not path.is_file():
                return False
            if asset.size_bytes and path.stat().st_size != asset.size_bytes:
                return False
        return True

    def _actual_size_bytes(self, spec: ModelPackSpec) -> int:
        if spec.local_path:
            p = Path(spec.local_path).expanduser()
            if p.is_file():
                return p.stat().st_size
            if p.is_dir():
                return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())
            return spec.size_bytes
        if spec.engine == "mithi":
            pack_dir = self._pack_dir(spec)
            if pack_dir.is_dir():
                total = sum(
                    f.stat().st_size
                    for f in pack_dir.rglob("*")
                    if f.is_file() and f.name != ".installed.json" and not f.name.endswith(".part")
                )
                return total if total > 0 else spec.size_bytes
            return spec.size_bytes
        total = 0
        for path in self._asset_paths(spec):
            if path.is_file():
                total += path.stat().st_size
        return total if total > 0 else spec.size_bytes

    def list_packs(self) -> List[ModelPackInfo]:
        tinyasr_ok = find_tinyasr_binary() is not None
        piper_ok = find_piper_binary() is not None
        mithi_ok = find_mithi_runtime()
        items: List[ModelPackInfo] = []
        for spec in self._catalog.values():
            installed = self.is_installed(spec.id)
            size_bytes = self._actual_size_bytes(spec) if installed else spec.size_bytes
            engine_available = (
                tinyasr_ok
                if spec.engine == "tinyasr"
                else piper_ok
                if spec.engine == "piper"
                else mithi_ok
                if spec.engine == "mithi"
                else True
            )
            items.append(
                ModelPackInfo(
                    id=spec.id,
                    name=spec.name,
                    category=spec.category,
                    engine=spec.engine,
                    model_ref=spec.model_ref,
                    language=spec.language,
                    size_bytes=size_bytes,
                    size_mb=round(size_bytes / (1024 * 1024), 1),
                    description=spec.description,
                    installed=installed,
                    downloading=self._downloading.get(spec.id, False),
                    progress=100 if installed else self._progress.get(spec.id, 0),
                    error=self._errors.get(spec.id),
                    engine_available=engine_available,
                    gender=spec.gender,
                    accent=spec.accent,
                    preview_url=spec.preview_url,
                    sample_input=spec.sample_input,
                    sample_output=spec.sample_output,
                    sample_latency=spec.sample_latency,
                    is_custom=spec.is_custom,
                    local_path=spec.local_path,
                )
            )
        return items

    def _safe_filename_from_url(self, url: str, fallback: str) -> str:
        raw_name = Path(urlparse(url).path).name.strip()
        if not raw_name or raw_name in (".", "..") or "/" in raw_name or "\\" in raw_name:
            return fallback
        cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", raw_name).strip("._")
        return cleaned or fallback

    def add_custom_pack(
        self,
        *,
        name: str,
        category: str,
        engine: str = "custom",
        language: str = "en-US",
        model_ref: Optional[str] = None,
        description: str = "",
        local_path: Optional[str] = None,
        download_url: Optional[str] = None,
        config_url: Optional[str] = None,
        preview_url: Optional[str] = None,
    ) -> ModelPackInfo:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Model name is required")

        clean_cat = (category or "").strip().lower()
        if clean_cat not in {"stt", "tts", "vad"}:
            raise ValueError("Category must be 'stt', 'tts', or 'vad'")

        clean_engine = (engine or "custom").strip().lower()
        if clean_engine not in {"tinyasr", "piper", "mithi", "custom"}:
            raise ValueError("Engine must be 'tinyasr', 'piper', 'mithi', or 'custom'")

        clean_local = (local_path or "").strip() or None
        clean_url = (download_url or "").strip() or None
        clean_cfg_url = (config_url or "").strip() or None
        clean_preview_url = (preview_url or "").strip() or None

        if not clean_local and not clean_url:
            raise ValueError("Provide either a local file path or a download URL")

        slug = re.sub(r"[^a-z0-9]+", "-", clean_name.lower()).strip("-") or "model"
        pack_id = f"custom-{slug}"
        suffix = 2
        while pack_id in self._catalog:
            pack_id = f"custom-{slug}-{suffix}"
            suffix += 1

        ref = (model_ref or "").strip() or slug
        assets: List[PackAsset] = []
        size_bytes = 0
        resolved_local: Optional[str] = None

        if clean_local:
            p = Path(clean_local).expanduser().resolve()
            if not p.exists():
                raise ValueError(f"Local model path not found: {clean_local}")
            if p.is_file():
                size_bytes = p.stat().st_size
            elif p.is_dir():
                size_bytes = sum(f.stat().st_size for f in p.rglob("*") if f.is_file())
            resolved_local = str(p)
        else:
            assert clean_url is not None
            if not (clean_url.startswith("http://") or clean_url.startswith("https://")):
                raise ValueError("Download URL must start with http:// or https://")
            filename = self._safe_filename_from_url(clean_url, f"{ref}.bin")
            assets.append(PackAsset(filename=filename, url=clean_url))
            if clean_cfg_url:
                if not (clean_cfg_url.startswith("http://") or clean_cfg_url.startswith("https://")):
                    raise ValueError("Config URL must start with http:// or https://")
                cfg_filename = self._safe_filename_from_url(clean_cfg_url, f"{filename}.json")
                assets.append(PackAsset(filename=cfg_filename, url=clean_cfg_url))

        spec = ModelPackSpec(
            id=pack_id,
            name=clean_name,
            category=clean_cat,
            engine=clean_engine,
            model_ref=ref,
            language=(language or "en-US").strip() or "en-US",
            size_bytes=size_bytes,
            description=(description or "").strip() or f"Custom {clean_cat.upper()} model",
            assets=assets,
            preview_url=clean_preview_url,
            is_custom=True,
            local_path=resolved_local,
        )
        self._catalog[pack_id] = spec
        self._save_custom_packs()
        activity_log.record(
            category="model",
            action="add_custom",
            summary=f"Added custom model {spec.name}",
            provider=spec.engine,
            status="ok",
            details={"pack_id": pack_id, "category": clean_cat},
        )
        return next(p for p in self.list_packs() if p.id == pack_id)

    def engine_status(self) -> Dict[str, bool]:
        return {
            "tinyasr": find_tinyasr_binary() is not None,
            "piper": find_piper_binary() is not None,
            "mithi": find_mithi_runtime(),
            "ffmpeg": find_ffmpeg_binary() is not None,
        }

    def installed_total_mb(self) -> float:
        total = sum(p.size_bytes for p in self.list_packs() if p.installed)
        return round(total / (1024 * 1024), 1)

    async def start_download(self, pack_id: str) -> ModelPackInfo:
        spec = self._catalog.get(pack_id)
        if not spec:
            raise KeyError(pack_id)

        if self._downloading.get(pack_id):
            return next(p for p in self.list_packs() if p.id == pack_id)

        self._errors[pack_id] = None
        if self.is_installed(pack_id):
            self._progress[pack_id] = 100
            return next(p for p in self.list_packs() if p.id == pack_id)

        # Ensure Silero VAD is fetched alongside any TinyASR STT pack
        if spec.engine == "tinyasr" and spec.category == "stt" and "tinyasr-vad" in self._catalog:
            if not self.is_installed("tinyasr-vad") and not self._downloading.get("tinyasr-vad"):
                self._downloading["tinyasr-vad"] = True
                self._progress["tinyasr-vad"] = 0
                self._tasks["tinyasr-vad"] = asyncio.create_task(self._download_pack("tinyasr-vad"))

        self._downloading[pack_id] = True
        self._progress[pack_id] = 0
        self._tasks[pack_id] = asyncio.create_task(self._download_pack(pack_id))
        return next(p for p in self.list_packs() if p.id == pack_id)

    async def _fetch_hf_manifest_assets(
        self,
        client: httpx.AsyncClient,
        repo_id: str,
    ) -> List[PackAsset]:
        api_url = f"https://huggingface.co/api/models/{repo_id}/tree/main?recursive=true"
        allowed_suffixes = {
            ".safetensors",
            ".json",
            ".py",
            ".bin",
            ".model",
            ".pt",
            ".txt",
            ".spm",
            ".tiktoken",
            ".vocab",
        }
        skip_suffixes = {".md", ".wav", ".mp3", ".png", ".jpg", ".jpeg", ".gitattributes"}
        skip_names = {"LICENSE", "README", "README.md", ".gitattributes"}
        assets: List[PackAsset] = []
        try:
            res = await client.get(api_url, timeout=20.0)
            res.raise_for_status()
            entries = res.json()
            if not isinstance(entries, list):
                return []
            for entry in entries:
                if not isinstance(entry, dict) or entry.get("type") != "file":
                    continue
                rel_path = str(entry.get("path") or "").strip()
                if not rel_path or rel_path.startswith("/") or rel_path.startswith(".") or ".." in rel_path.split("/"):
                    continue
                if rel_path.startswith("onnx/"):
                    continue
                p = Path(rel_path)
                if p.name in skip_names or p.suffix.lower() in skip_suffixes:
                    continue
                if p.suffix.lower() not in allowed_suffixes:
                    continue
                size = int(entry.get("size") or 0)
                if not size and isinstance(entry.get("lfs"), dict):
                    size = int(entry["lfs"].get("size") or 0)
                assets.append(
                    PackAsset(
                        filename=rel_path,
                        url=f"https://huggingface.co/{repo_id}/resolve/main/{rel_path}",
                        size_bytes=size,
                    )
                )
        except Exception as e:
            logger.warning(f"[ModelManager] Failed fetching HF manifest for {repo_id}: {e}")
            return []
        return assets

    async def _download_pack(self, pack_id: str) -> None:
        spec = self._catalog[pack_id]
        target_dir = self._pack_dir(spec)
        target_dir.mkdir(parents=True, exist_ok=True)
        logger.info(f"[ModelManager] Downloading pack '{pack_id}' into {target_dir}")

        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=20.0), follow_redirects=True) as client:
                assets_to_download = list(spec.assets)
                if spec.hf_repo:
                    manifest_assets = await self._fetch_hf_manifest_assets(client, spec.hf_repo)
                    if manifest_assets:
                        assets_to_download = manifest_assets

                total_expected = sum(a.size_bytes for a in assets_to_download) or spec.size_bytes
                downloaded_all = 0

                for asset in assets_to_download:
                    dest = target_dir / asset.filename
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    tmp_path: Optional[Path] = None
                    try:
                        with NamedTemporaryFile(dir=dest.parent, delete=False, suffix=".part") as tmp:
                            tmp_path = Path(tmp.name)
                            sha = hashlib.sha256()
                            async with client.stream("GET", asset.url) as res:
                                res.raise_for_status()
                                content_len = int(res.headers.get("content-length") or 0)
                                denom = max(total_expected, downloaded_all + content_len, 1)
                                async for chunk in res.aiter_bytes(chunk_size=262144):
                                    tmp.write(chunk)
                                    sha.update(chunk)
                                    downloaded_all += len(chunk)
                                    pct = min(99, int((downloaded_all / denom) * 100))
                                    self._progress[pack_id] = pct

                        if asset.sha256 and sha.hexdigest() != asset.sha256:
                            raise ValueError(f"SHA-256 mismatch for {asset.filename}")
                        if asset.size_bytes and tmp_path.stat().st_size != asset.size_bytes:
                            raise ValueError(f"Size mismatch for {asset.filename}")

                        tmp_path.replace(dest)
                        tmp_path = None
                    finally:
                        if tmp_path is not None:
                            tmp_path.unlink(missing_ok=True)

            if spec.engine == "mithi":
                marker = target_dir / ".installed.json"
                marker.write_text(
                    json.dumps(
                        {
                            "hf_repo": spec.hf_repo,
                            "files": [a.filename for a in assets_to_download],
                        },
                        indent=2,
                    ),
                    encoding="utf-8",
                )

            self._progress[pack_id] = 100
            self._errors[pack_id] = None
            logger.info(f"[ModelManager] Pack '{pack_id}' installed successfully.")
            activity_log.record(
                category="model",
                action="download",
                summary=f"Downloaded {spec.name} ({round(self._actual_size_bytes(spec) / (1024 * 1024), 1)} MB)",
                provider=spec.engine,
                status="ok",
                details={"pack_id": pack_id, "language": spec.language},
            )
        except Exception as e:
            logger.error(f"[ModelManager] Download failed for '{pack_id}': {e}")
            self._errors[pack_id] = str(e)
            self._progress[pack_id] = 0
            activity_log.record(
                category="model",
                action="download",
                summary=f"Failed downloading {spec.name}",
                provider=spec.engine,
                status="error",
                details={"pack_id": pack_id, "error": str(e)},
            )
        finally:
            self._downloading[pack_id] = False
            self._tasks.pop(pack_id, None)

    def delete_pack(self, pack_id: str) -> bool:
        spec = self._catalog.get(pack_id)
        if not spec:
            raise KeyError(pack_id)

        task = self._tasks.pop(pack_id, None)
        if task and not task.done():
            task.cancel()
        self._downloading[pack_id] = False
        self._progress[pack_id] = 0
        self._errors[pack_id] = None

        removed_any = False
        if not spec.local_path:
            if spec.engine == "mithi":
                pack_dir = self._pack_dir(spec)
                if pack_dir.is_dir():
                    shutil.rmtree(pack_dir, ignore_errors=True)
                    removed_any = True
            else:
                for path in self._asset_paths(spec):
                    if path.is_file():
                        path.unlink(missing_ok=True)
                        removed_any = True

        if spec.is_custom:
            self._catalog.pop(pack_id, None)
            self._save_custom_packs()
            activity_log.record(
                category="model",
                action="remove_custom",
                summary=f"Removed custom model {spec.name}",
                provider=spec.engine,
                status="info",
                details={"pack_id": pack_id},
            )
            return True

        if removed_any:
            activity_log.record(
                category="model",
                action="delete",
                summary=f"Deleted {spec.name}",
                provider=spec.engine,
                status="info",
                details={"pack_id": pack_id},
            )
        return removed_any


model_manager = ModelManager()
