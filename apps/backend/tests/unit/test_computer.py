from fastapi.testclient import TestClient
from app.main import app
from app.computer.agent import _extract_json, computer_agent
from app.computer import actions


def test_computer_extract_json():
    parsed = _extract_json('```json\n{"action":"click","x":500,"y":250,"summary":"Click button"}\n```')
    assert parsed is not None
    assert parsed["action"] == "click"
    assert parsed["x"] == 500
    assert parsed["y"] == 250


def test_computer_status_endpoint():
    client = TestClient(app)
    res = client.get("/api/computer/status")
    assert res.status_code == 200
    data = res.json()
    assert "quartz_available" in data
    assert "accessibility_trusted" in data
    assert "screen_recording_allowed" in data
    assert data["display"]["width"] > 0
    assert data["display"]["height"] > 0


def test_computer_stop_endpoint():
    client = TestClient(app)
    res = client.post("/api/computer/stop")
    assert res.status_code == 200
    assert res.json()["status"] == "stopping"
    assert computer_agent.is_running is False


def test_screen_size_positive():
    w, h = actions.get_screen_size()
    assert w > 0 and h > 0
