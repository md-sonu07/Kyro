from fastapi.testclient import TestClient
from app.core.activity_log import ActivityLogService
from app.main import app


def test_activity_log_record_filter_redact_and_clear(tmp_path):
    log_file = tmp_path / "activity.jsonl"
    svc = ActivityLogService(log_file=log_file, maxlen=10)

    svc.record(
        category="chat",
        action="stream",
        summary="What is Kyro?",
        provider="gemini",
        status="ok",
        latency_ms=412.6,
        details={"api_key": "secret-123", "model": "gemini-flash-latest"},
    )
    svc.record(
        category="stt",
        action="transcribe",
        summary="Open Chrome",
        provider="tinyasr_en-es-it-pt",
        status="error",
        latency_ms=720.0,
        details={"error": "test err"},
    )

    entries = svc.list_entries()
    assert len(entries) == 2
    assert entries[0].category == "stt"  # newest first
    assert entries[1].details["api_key"] == "***"
    assert entries[1].details["model"] == "gemini-flash-latest"

    assert len(svc.list_entries(category="chat")) == 1
    assert len(svc.list_entries(status="error")) == 1
    assert len(svc.list_entries(query="tinyasr")) == 1

    # Reload from JSONL persistence
    reloaded = ActivityLogService(log_file=log_file, maxlen=10)
    assert reloaded.count() == 2

    svc.clear()
    assert svc.count() == 0
    assert log_file.read_text(encoding="utf-8") == ""


def test_logs_api_endpoint():
    client = TestClient(app)
    res = client.get("/api/logs?limit=5")
    assert res.status_code == 200
    body = res.json()
    assert "logs" in body and "total" in body
