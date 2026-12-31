import json
import platform
import subprocess
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.computer import actions
from app.computer.agent import computer_agent
from app.computer.screenshot import check_screen_recording_permission
from app.core.config import settings

router = APIRouter(prefix="/computer", tags=["computer"])


class ComputerRunRequest(BaseModel):
    goal: str = Field(..., min_length=1)
    max_steps: int = Field(12, ge=1, le=20)
    api_key: Optional[str] = None


class MoveCursorRequest(BaseModel):
    x: float
    y: float
    smooth: bool = True


class OpenSettingsRequest(BaseModel):
    pane: str = Field("accessibility", description="accessibility | screen_recording")


@router.get("/status")
async def computer_status():
    w, h = actions.get_screen_size()
    cx, cy = actions.get_cursor_position()
    return {
        "platform": platform.system(),
        "quartz_available": actions.QUARTZ_AVAILABLE,
        "accessibility_trusted": actions.is_accessibility_trusted(),
        "screen_recording_allowed": check_screen_recording_permission(),
        "display": {"width": w, "height": h},
        "cursor": {"x": cx, "y": cy},
        "vision_available": bool(settings.gemini_api_key),
        "running": computer_agent.is_running,
    }


@router.post("/move")
async def move_cursor(req: MoveCursorRequest):
    return actions.move_mouse(req.x, req.y, smooth=req.smooth)


@router.post("/stop")
async def stop_computer_run():
    computer_agent.stop()
    return {"status": "stopping"}


@router.post("/open-settings")
async def open_macos_privacy_settings(req: OpenSettingsRequest):
    if platform.system() != "Darwin":
        raise HTTPException(status_code=400, detail="Only supported on macOS")
    anchor = (
        "Privacy_ScreenCapture"
        if req.pane == "screen_recording"
        else "Privacy_Accessibility"
    )
    subprocess.Popen(["open", f"x-apple.systempreferences:com.apple.preference.security?{anchor}"])
    return {"status": "opened", "pane": req.pane}


@router.post("/run")
async def run_computer_task(req: ComputerRunRequest):
    if computer_agent.is_running:
        raise HTTPException(status_code=409, detail="Computer control task already running")

    async def event_stream():
        async for evt in computer_agent.run(req.goal, max_steps=req.max_steps, api_key=req.api_key):
            yield f"data: {json.dumps(evt)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
