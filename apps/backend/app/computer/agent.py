"""Autonomous Vision-Action macOS computer-use loop powered by Gemini Vision."""
import asyncio
import json
import re
import time
from typing import Any, AsyncGenerator, Dict, List, Optional

import httpx

from app.commands.handlers.apps import launch_application
from app.computer import actions
from app.computer.screenshot import capture_screen_jpeg
from app.core.activity_log import activity_log
from app.core.config import settings
from app.core.logging import logger

VISION_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-flash-latest",
]

COMPUTER_SYSTEM_PROMPT = """You are Cairo, an autonomous macOS computer-use agent controlling a user's desktop.
You receive a screenshot of the current screen, the user's goal, and the history of actions you already took.
Decide the SINGLE next action needed to complete the goal.

Coordinate system:
- Provide x, y, to_x, to_y as integers in normalized [0, 1000] space:
  (0, 0) is top-left of the screen, (1000, 1000) is bottom-right.

Available actions (return STRICT JSON ONLY, no markdown fences):
{
  "thought": "short reasoning about what you see",
  "action": "click | double_click | right_click | move | drag | scroll | type | key | open_app | wait | done | fail",
  "x": 500,
  "y": 500,
  "to_x": 500,
  "to_y": 500,
  "text": "text to type or app name",
  "key": "return | escape | tab | cmd+l | cmd+c | cmd+v | cmd+space | ...",
  "scroll_y": -300,
  "summary": "short 3-7 word label shown next to Cairo's arrow cursor"
}

Rules:
- Never click passwords, banking/payment prompts, or delete user files unless explicitly asked.
- Prefer "open_app" to launch macOS apps (e.g. "Google Chrome", "Notes", "Finder") faster than hunting Dock icons.
- After each action, inspect the next screenshot to verify whether the action worked before moving on.
- When the goal is clearly completed, respond with {"action": "done", "summary": "concise completion message"}.
- If blocked or impossible, respond with {"action": "fail", "summary": "why it could not be completed"}.
"""


def _extract_json(raw: str) -> Optional[Dict[str, Any]]:
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE).strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        match = re.search(r"\{[\s\S]*\}", cleaned)
        if match:
            try:
                parsed = json.loads(match.group(0))
                return parsed if isinstance(parsed, dict) else None
            except Exception:
                pass
    return None


class ComputerAgent:
    def __init__(self):
        self._stop_event = asyncio.Event()
        self._running = False

    @property
    def is_running(self) -> bool:
        return self._running

    def stop(self) -> None:
        self._stop_event.set()

    async def _ask_vision(
        self,
        goal: str,
        image_b64: str,
        image_mime: str,
        history: List[str],
        api_key: str,
    ) -> Optional[Dict[str, Any]]:
        history_text = "\n".join(history[-8:]) if history else "(none yet)"
        user_text = f"Goal: {goal}\n\nPrevious steps:\n{history_text}\n\nReturn the next JSON action."
        payload = {
            "system_instruction": {"parts": [{"text": COMPUTER_SYSTEM_PROMPT}]},
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": user_text},
                        {"inline_data": {"mime_type": image_mime, "data": image_b64}},
                    ],
                }
            ],
            "generationConfig": {
                "temperature": 0.1,
                "maxOutputTokens": 256,
                "responseMimeType": "application/json",
            },
        }
        timeout = httpx.Timeout(connect=6.0, read=12.0, write=10.0, pool=6.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            for model in VISION_MODELS:
                if self._stop_event.is_set():
                    return None
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                try:
                    res = await client.post(url, params={"key": api_key}, json=payload)
                    if res.status_code != 200:
                        logger.warning(f"[ComputerAgent] {model} HTTP {res.status_code}: {res.text[:160]}")
                        continue
                    data = res.json()
                    parts = (
                        data.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [])
                    )
                    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
                    parsed = _extract_json(text)
                    if parsed and parsed.get("action"):
                        parsed["_model"] = model
                        return parsed
                except Exception as e:
                    logger.warning(f"[ComputerAgent] {model} failed: {e}")
                    continue
        return None

    async def run(
        self,
        goal: str,
        max_steps: int = 12,
        api_key: Optional[str] = None,
    ) -> AsyncGenerator[Dict[str, Any], None]:
        self._stop_event.clear()
        self._running = True
        resolved_key = (api_key or settings.gemini_api_key or "").strip()
        history: List[str] = []
        started = time.time()

        yield {"event": "start", "goal": goal, "max_steps": max_steps}

        try:
            if not resolved_key:
                yield {
                    "event": "error",
                    "message": "Gemini API key required for vision-based computer control.",
                }
                return

            if not actions.is_accessibility_trusted():
                yield {
                    "event": "error",
                    "message": "macOS Accessibility permission is required. Enable it in System Settings → Privacy & Security → Accessibility.",
                    "needs_permission": "accessibility",
                }
                return

            for step in range(1, max(1, min(20, max_steps)) + 1):
                if self._stop_event.is_set():
                    yield {"event": "interrupted", "step": step, "message": "Stopped by user."}
                    return

                cap = await asyncio.to_thread(capture_screen_jpeg, 1280, 75)
                if not cap.get("ok"):
                    yield {
                        "event": "error",
                        "message": cap.get("error", "Screen capture failed."),
                        "needs_permission": "screen_recording",
                    }
                    return

                lw, lh = cap["logical_w"], cap["logical_h"]
                decision = await self._ask_vision(goal, cap["b64"], cap["mime"], history, resolved_key)
                if self._stop_event.is_set():
                    yield {"event": "interrupted", "step": step, "message": "Stopped by user."}
                    return
                if not decision:
                    yield {"event": "error", "message": "Vision model did not return a valid action."}
                    return

                action = str(decision.get("action", "")).lower().strip()
                summary = str(decision.get("summary") or action).strip()
                nx = float(decision.get("x", 500) or 500)
                ny = float(decision.get("y", 500) or 500)
                px = int(round(max(0.0, min(1000.0, nx)) / 1000.0 * lw))
                py = int(round(max(0.0, min(1000.0, ny)) / 1000.0 * lh))

                if action == "done":
                    activity_log.record(
                        category="computer",
                        action="done",
                        summary=goal[:140],
                        provider=decision.get("_model", "gemini_vision"),
                        status="ok",
                        latency_ms=(time.time() - started) * 1000,
                        details={"steps": step - 1, "message": summary},
                    )
                    yield {"event": "done", "step": step, "summary": summary}
                    return

                if action == "fail":
                    yield {"event": "error", "step": step, "message": summary}
                    return

                # Emit arrow cursor update BEFORE performing OS input so user watches Cairo's arrow move
                yield {
                    "event": "cursor",
                    "step": step,
                    "action": action,
                    "x": px,
                    "y": py,
                    "clicking": action in ("click", "double_click", "right_click"),
                    "label": summary,
                }

                # Execute real OS action on a worker thread
                if action == "move":
                    result = await asyncio.to_thread(actions.move_mouse, px, py, True, 0.22)
                elif action == "click":
                    result = await asyncio.to_thread(actions.click, px, py, "left", 1)
                elif action == "double_click":
                    result = await asyncio.to_thread(actions.click, px, py, "left", 2)
                elif action == "right_click":
                    result = await asyncio.to_thread(actions.click, px, py, "right", 1)
                elif action == "drag":
                    ntx = float(decision.get("to_x", nx) or nx)
                    nty = float(decision.get("to_y", ny) or ny)
                    tx = int(round(max(0.0, min(1000.0, ntx)) / 1000.0 * lw))
                    ty = int(round(max(0.0, min(1000.0, nty)) / 1000.0 * lh))
                    result = await asyncio.to_thread(actions.drag, px, py, tx, ty, 0.35)
                elif action == "scroll":
                    sy = int(decision.get("scroll_y", -300) or -300)
                    result = await asyncio.to_thread(actions.scroll, px, py, sy, 0)
                elif action == "type":
                    result = await asyncio.to_thread(actions.type_text, str(decision.get("text", "")))
                elif action == "key":
                    result = await asyncio.to_thread(actions.press_key, str(decision.get("key", "")))
                elif action == "open_app":
                    ok, msg, resolved = await launch_application(str(decision.get("text", "")))
                    result = {"ok": ok, "message": msg, "app": resolved}
                elif action == "wait":
                    await asyncio.sleep(0.8)
                    result = {"ok": True}
                else:
                    result = {"ok": False, "error": f"Unknown action: {action}"}

                history.append(f"Step {step}: {action} ({summary}) -> ok={result.get('ok')}")
                yield {
                    "event": "step",
                    "step": step,
                    "action": action,
                    "summary": summary,
                    "x": px,
                    "y": py,
                    "ok": bool(result.get("ok")),
                    "model": decision.get("_model"),
                }

                # Brief pause for UI to settle before next screenshot observation
                await asyncio.sleep(0.35)

            yield {"event": "done", "step": max_steps, "summary": f"Completed max steps ({max_steps})."}
        finally:
            self._running = False


computer_agent = ComputerAgent()
