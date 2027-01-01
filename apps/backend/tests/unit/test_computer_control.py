"""Unit tests for virtual cursor behavior, click restore, pause/resume, and computer API routes."""
import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.computer import actions
from app.computer.agent import ComputerAgent
from app.main import app


def _make_fake_quartz():
    q = MagicMock()
    q.kCGEventMouseMoved = 5
    q.kCGEventLeftMouseDown = 1
    q.kCGEventLeftMouseUp = 2
    q.kCGEventRightMouseDown = 3
    q.kCGEventRightMouseUp = 4
    q.kCGEventLeftMouseDragged = 6
    q.kCGMouseButtonLeft = 0
    q.kCGMouseButtonRight = 1
    q.kCGHIDEventTap = 0
    q.kCGMouseEventClickState = 1
    q.kCGScrollEventUnitPixel = 0
    q.CGDisplayBounds.return_value = SimpleNamespace(
        size=SimpleNamespace(width=1440, height=900)
    )
    q.CGEventCreate.return_value = object()
    q.CGEventGetLocation.return_value = SimpleNamespace(x=200.0, y=300.0)
    q.CGEventCreateMouseEvent.return_value = MagicMock()
    return q


def test_move_mouse_virtual_does_not_move_real_cursor():
    fake_q = _make_fake_quartz()
    with patch.object(actions, "IS_MACOS", True), \
         patch.object(actions, "QUARTZ_AVAILABLE", True), \
         patch.object(actions, "Quartz", fake_q):
        res = actions.move_mouse(800, 500, smooth=True, move_real_mouse=False)
    assert res == {"ok": True, "x": 800, "y": 500, "virtual": True}
    fake_q.CGEventPost.assert_not_called()


def test_click_saves_and_restores_user_cursor_and_clears_synthetic_flag():
    fake_q = _make_fake_quartz()
    with patch.object(actions, "IS_MACOS", True), \
         patch.object(actions, "QUARTZ_AVAILABLE", True), \
         patch.object(actions, "Quartz", fake_q), \
         patch.object(actions, "is_accessibility_trusted", return_value=True), \
         patch.object(actions.time, "sleep", return_value=None):
        res = actions.click(640, 420, button="left", clicks=1)
    assert res["ok"] is True
    assert res["x"] == 640 and res["y"] == 420
    # Restored right back to original (200, 300)
    fake_q.CGWarpMouseCursorPosition.assert_called_once_with((200.0, 300.0))
    fake_q.CGAssociateMouseAndMouseCursorPosition.assert_called_once_with(True)
    # Guard is active right after click (inside grace window) and clears with 0s grace
    assert actions.is_synthetic_input_active(grace_sec=1.0) is True
    assert actions._synthetic_active is False


def test_computer_agent_pause_resume_and_stop_unblock():
    agent = ComputerAgent()
    assert agent.is_paused is False

    agent.pause("Paused — your cursor moved")
    assert agent.is_paused is True
    assert not agent._pause_event.is_set()

    agent.resume()
    assert agent.is_paused is False
    assert agent._pause_event.is_set()

    # stop() must unblock a paused agent cleanly
    agent.pause("Paused")
    assert agent.is_paused is True
    agent.stop()
    assert agent.is_paused is False
    assert agent._pause_event.is_set()
    assert agent._stop_event.is_set()

    async def _check_wait():
        q = asyncio.Queue()
        waited = await agent._wait_if_paused(q)
        assert waited is False

    asyncio.run(_check_wait())


def test_computer_api_status_pause_and_resume_routes():
    client = TestClient(app)
    r_status = client.get("/api/computer/status")
    assert r_status.status_code == 200
    data = r_status.json()
    assert "paused" in data

    r_pause = client.post("/api/computer/pause")
    assert r_pause.status_code == 200
    assert r_pause.json()["paused"] is True

    r_status_paused = client.get("/api/computer/status")
    assert r_status_paused.json()["paused"] is True

    r_resume = client.post("/api/computer/resume")
    assert r_resume.status_code == 200
    assert r_resume.json()["paused"] is False


def test_computer_agent_stop_cancels_active_run_and_route_replaces_without_409():
    from app.api.routes import computer as computer_routes

    agent = ComputerAgent()

    async def _exercise():
        async def _slow_steps(goal, max_steps, resolved_key, out_queue):
            await out_queue.put({"event": "start", "goal": goal})
            await asyncio.sleep(30.0)

        with patch.object(agent, "_run_steps", side_effect=_slow_steps), \
             patch.object(agent, "_watch_user_mouse", return_value=None):
            gen = agent.run("Open Chrome", max_steps=5, api_key="test-key")
            first = await gen.__anext__()
            assert first["event"] == "start"
            assert agent.is_running is True

            # Calling stop() must immediately unblock and cleanly finish the generator
            agent.stop()
            remaining = [evt async for evt in gen]
            assert remaining == []
            assert agent.is_running is False
            assert agent._active_steps_task is None
            assert agent._active_queue is None

    asyncio.run(_exercise())

    # POST /api/computer/run must replace a running agent instead of returning HTTP 409
    client = TestClient(app)
    stop_called = {"count": 0}

    def _fake_stop():
        stop_called["count"] += 1
        computer_routes.computer_agent._running = False

    async def _fake_run(goal, max_steps=16, api_key=None):
        yield {"event": "done", "step": 1, "summary": f"Handled {goal}"}

    computer_routes.computer_agent._running = True
    try:
        with patch.object(computer_routes.computer_agent, "stop", side_effect=_fake_stop), \
             patch.object(computer_routes.computer_agent, "run", side_effect=_fake_run):
            res = client.post("/api/computer/run", json={"goal": "Open Chrome", "api_key": "k"})
        assert res.status_code == 200
        assert stop_called["count"] == 1
        assert "Handled Open Chrome" in res.text
    finally:
        computer_routes.computer_agent._running = False
