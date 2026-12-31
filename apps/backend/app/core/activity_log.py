import json
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional
from pydantic import BaseModel, Field

REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_LOG_FILE = REPO_ROOT / "data" / "logs" / "activity.jsonl"
SENSITIVE_KEY_PARTS = ("key", "token", "secret", "password", "authorization")


def _sanitize_details(details: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not details:
        return {}
    clean: Dict[str, Any] = {}
    for k, v in details.items():
        if any(part in str(k).lower() for part in SENSITIVE_KEY_PARTS):
            clean[k] = "***"
        elif isinstance(v, (str, int, float, bool)) or v is None:
            clean[k] = v[:240] if isinstance(v, str) and len(v) > 240 else v
        else:
            clean[k] = str(v)[:240]
    return clean


class ActivityEntry(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    timestamp: float = Field(default_factory=lambda: round(time.time() * 1000))
    category: str  # "chat" | "command" | "stt" | "tts" | "model" | "system"
    action: str
    summary: str
    provider: Optional[str] = None
    status: str = "ok"  # "ok" | "error" | "info"
    latency_ms: Optional[float] = None
    details: Dict[str, Any] = Field(default_factory=dict)


class ActivityLogService:
    def __init__(self, log_file: Optional[Path] = None, maxlen: int = 500):
        self._log_file = log_file or DEFAULT_LOG_FILE
        self._entries: Deque[ActivityEntry] = deque(maxlen=maxlen)
        self._lock = threading.Lock()
        self._load_existing()

    def _load_existing(self) -> None:
        if not self._log_file.is_file():
            return
        try:
            lines = self._log_file.read_text(encoding="utf-8").splitlines()[-200:]
            for line in lines:
                if not line.strip():
                    continue
                try:
                    self._entries.append(ActivityEntry(**json.loads(line)))
                except Exception:
                    continue
        except Exception:
            pass

    def record(
        self,
        *,
        category: str,
        action: str,
        summary: str,
        provider: Optional[str] = None,
        status: str = "ok",
        latency_ms: Optional[float] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> ActivityEntry:
        entry = ActivityEntry(
            category=category,
            action=action,
            summary=summary[:300],
            provider=provider,
            status=status,
            latency_ms=round(latency_ms, 1) if latency_ms is not None else None,
            details=_sanitize_details(details),
        )
        with self._lock:
            self._entries.append(entry)
            try:
                self._log_file.parent.mkdir(parents=True, exist_ok=True)
                with self._log_file.open("a", encoding="utf-8") as f:
                    f.write(entry.model_dump_json() + "\n")
            except Exception:
                pass
        return entry

    def list_entries(
        self,
        *,
        category: Optional[str] = None,
        status: Optional[str] = None,
        query: Optional[str] = None,
        limit: int = 100,
    ) -> List[ActivityEntry]:
        with self._lock:
            items = list(reversed(self._entries))

        if category and category != "all":
            cat_l = category.lower()
            items = [e for e in items if e.category.lower() == cat_l]
        if status and status != "all":
            st_l = status.lower()
            items = [e for e in items if e.status.lower() == st_l]
        if query and query.strip():
            q = query.strip().lower()
            items = [
                e for e in items
                if q in e.summary.lower()
                or q in e.action.lower()
                or (e.provider and q in e.provider.lower())
                or q in e.category.lower()
            ]
        return items[: max(1, min(limit, 500))]

    def count(self) -> int:
        with self._lock:
            return len(self._entries)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            try:
                if self._log_file.is_file():
                    self._log_file.write_text("", encoding="utf-8")
            except Exception:
                pass


activity_log = ActivityLogService()
