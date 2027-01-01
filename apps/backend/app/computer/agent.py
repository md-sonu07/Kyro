"""Autonomous Vision-Action macOS computer-use loop powered by Gemini Vision."""
import asyncio
import json
import math
import re
import time
from typing import Any, AsyncGenerator, Dict, List, Optional, Tuple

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
]

COMPUTER_SYSTEM_PROMPT = """You are Kyro, an autonomous macOS computer-use agent controlling a user's desktop using your own virtual arrow cursor.
You receive a screenshot of the current screen, the user's goal, and the history of actions you already took.
Decide the SINGLE next action needed to complete the goal.

Coordinate system:
- Provide x, y, to_x, to_y as integers in normalized [0, 1000] space:
  (0, 0) is top-left of the screen, (1000, 1000) is bottom-right.

Available actions (return STRICT JSON ONLY, no markdown fences):
{
  "thought": "short reasoning about what you see",
  "action": "click | double_click | right_click | click_type | hover | move | drag | scroll | type | key | hotkey | open_app | open_url | wait | done | fail",
  "x": 500,
  "y": 500,
  "to_x": 500,
  "to_y": 500,
  "text": "text to type or app name",
  "url": "https://... (for open_url)",
  "press_enter": true,
  "key": "return | escape | tab | cmd+l | cmd+c | cmd+v | cmd+space | ...",
  "scroll_y": -300,
  "summary": "short 3-7 word label shown next to Kyro's arrow cursor"
}

Rules:
- Never click passwords, banking/payment prompts, or delete user files unless explicitly asked.
- Prefer "open_app" to launch macOS apps (e.g. "Google Chrome", "Notes", "Finder") faster than hunting Dock icons.
- Prefer "open_url" for web navigation or YouTube playback (e.g. "https://www.youtube.com/results?search_query=lofi+beats").
- Prefer "click_type" with "press_enter": true when focusing a search bar, typing, and submitting in one step.
- "hover" and "move" move only Kyro's virtual cursor overlay (never the user's real pointer).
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
        self._pause_event = asyncio.Event()
        self._pause_event.set()
        self._paused = False
        self._pause_reason: Optional[str] = None
        self._running = False
        self._last_virtual_pos: Tuple[int, int] = (720, 450)
        self._active_steps_task: Optional[asyncio.Task] = None
        self._active_watcher_task: Optional[asyncio.Task] = None
        self._active_queue: Optional[asyncio.Queue] = None

    @property
    def is_running(self) -> bool:
        return self._running

    @property
    def is_paused(self) -> bool:
        return self._paused

    def pause(self, reason: str = "Paused by user") -> None:
        self._paused = True
        self._pause_reason = reason
        self._pause_event.clear()

    def resume(self) -> None:
        self._paused = False
        self._pause_reason = None
        self._pause_event.set()

    def stop(self) -> None:
        self._stop_event.set()
        # Unblock any paused run immediately so shutdown finishes cleanly
        self._paused = False
        self._pause_reason = None
        self._pause_event.set()
        if self._active_steps_task and not self._active_steps_task.done():
            self._active_steps_task.cancel()
        if self._active_watcher_task and not self._active_watcher_task.done():
            self._active_watcher_task.cancel()
        if self._active_queue is not None:
            try:
                self._active_queue.put_nowait(None)
            except Exception:
                pass

    async def _wait_if_paused(self, out_queue: asyncio.Queue) -> bool:
        """Block while paused. Return True if the run actually waited and then resumed."""
        if not self._paused:
            return False
        await self._pause_event.wait()
        if self._stop_event.is_set():
            return False
        await out_queue.put({"event": "resumed", "message": "Resuming..."})
        return True

    async def _watch_user_mouse(self, out_queue: asyncio.Queue) -> None:
        """Auto-pause immediately whenever the user moves their real mouse pointer."""
        baseline = actions.get_cursor_position()
        while not self._stop_event.is_set():
            await asyncio.sleep(0.04)
            if self._stop_event.is_set():
                return
            current = actions.get_cursor_position()
            if actions.is_synthetic_input_active(0.18) or self._paused:
                baseline = current
                continue
            bx, by = baseline
            cx, cy = current
            if math.hypot(cx - bx, cy - by) >= 18.0:
                baseline = current
                self.pause("Paused — your cursor moved")
                await out_queue.put(
                    {
                        "event": "paused",
                        "reason": "user_mouse_moved",
                        "message": "Paused — your cursor moved",
                        "x": self._last_virtual_pos[0],
                        "y": self._last_virtual_pos[1],
                    }
                )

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
                "maxOutputTokens": 1024,
                "responseMimeType": "application/json",
                "thinkingConfig": {"thinkingBudget": 0},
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
                    if res.status_code == 400 and "thinking" in res.text.lower():
                        fallback_payload = {
                            **payload,
                            "generationConfig": {
                                k: v
                                for k, v in payload["generationConfig"].items()
                                if k != "thinkingConfig"
                            },
                        }
                        res = await client.post(url, params={"key": api_key}, json=fallback_payload)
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

    async def _run_steps(
        self,
        goal: str,
        max_steps: int,
        resolved_key: str,
        out_queue: asyncio.Queue,
    ) -> None:
        history: List[str] = []
        started = time.time()

        await out_queue.put({"event": "start", "goal": goal, "max_steps": max_steps})

        if not resolved_key:
            await out_queue.put(
                {
                    "event": "error",
                    "message": "Gemini API key required for vision-based computer control.",
                }
            )
            return

        if not actions.is_accessibility_trusted():
            await out_queue.put(
                {
                    "event": "error",
                    "message": "macOS Accessibility permission is required. Enable it in System Settings → Privacy & Security → Accessibility.",
                    "needs_permission": "accessibility",
                }
            )
            return

        step = 1
        max_allowed = max(1, min(25, max_steps))
        while step <= max_allowed:
            if self._stop_event.is_set():
                await out_queue.put({"event": "interrupted", "step": step, "message": "Stopped by user."})
                return

            if await self._wait_if_paused(out_queue):
                continue
            if self._stop_event.is_set():
                await out_queue.put({"event": "interrupted", "step": step, "message": "Stopped by user."})
                return

            try:
                cap = await asyncio.wait_for(
                    asyncio.to_thread(capture_screen_jpeg, 1280, 75),
                    timeout=18.0,
                )
            except asyncio.TimeoutError:
                await out_queue.put(
                    {
                        "event": "error",
                        "message": "Screen capture timed out.",
                        "needs_permission": "screen_recording",
                    }
                )
                return
            if not cap.get("ok"):
                await out_queue.put(
                    {
                        "event": "error",
                        "message": cap.get("error", "Screen capture failed."),
                        "needs_permission": "screen_recording",
                    }
                )
                return

            lw, lh = cap["logical_w"], cap["logical_h"]
            try:
                decision = await asyncio.wait_for(
                    self._ask_vision(goal, cap["b64"], cap["mime"], history, resolved_key),
                    timeout=18.0,
                )
            except asyncio.TimeoutError:
                await out_queue.put(
                    {"event": "error", "message": "Vision model timed out."}
                )
                return
            if self._stop_event.is_set():
                await out_queue.put({"event": "interrupted", "step": step, "message": "Stopped by user."})
                return

            # If user moved their mouse while Vision was thinking, re-observe after resume
            if await self._wait_if_paused(out_queue):
                continue
            if self._stop_event.is_set():
                await out_queue.put({"event": "interrupted", "step": step, "message": "Stopped by user."})
                return

            if not decision:
                await out_queue.put({"event": "error", "message": "Vision model did not return a valid action."})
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
                await out_queue.put({"event": "done", "step": step, "summary": summary})
                return

            if action == "fail":
                await out_queue.put({"event": "error", "step": step, "message": summary})
                return

            coord_actions = {
                "click",
                "double_click",
                "right_click",
                "click_type",
                "drag",
                "scroll",
                "move",
                "hover",
            }
            if action in coord_actions:
                self._last_virtual_pos = (px, py)
                await out_queue.put(
                    {
                        "event": "cursor",
                        "step": step,
                        "action": action,
                        "x": px,
                        "y": py,
                        "clicking": action in ("click", "double_click", "right_click", "click_type"),
                        "label": summary,
                    }
                )
                # Give Kyro's virtual arrow overlay time to glide smoothly to (px, py) before acting
                await asyncio.sleep(0.26)
                if self._stop_event.is_set():
                    await out_queue.put({"event": "interrupted", "step": step, "message": "Stopped by user."})
                    return
                if await self._wait_if_paused(out_queue):
                    continue

            # Execute OS action on a worker thread (keeping user's real pointer untouched)
            if action in ("move", "hover"):
                result = await asyncio.to_thread(actions.move_mouse, px, py, True, 0.22, False)
            elif action == "click":
                result = await asyncio.to_thread(actions.click, px, py, "left", 1)
            elif action == "double_click":
                result = await asyncio.to_thread(actions.click, px, py, "left", 2)
            elif action == "right_click":
                result = await asyncio.to_thread(actions.click, px, py, "right", 1)
            elif action == "click_type":
                press_enter = bool(decision.get("press_enter", False))
                result = await asyncio.to_thread(
                    actions.click_and_type,
                    px,
                    py,
                    str(decision.get("text", "")),
                    press_enter,
                )
            elif action == "drag":
                ntx = float(decision.get("to_x", nx) or nx)
                nty = float(decision.get("to_y", ny) or ny)
                tx = int(round(max(0.0, min(1000.0, ntx)) / 1000.0 * lw))
                ty = int(round(max(0.0, min(1000.0, nty)) / 1000.0 * lh))
                self._last_virtual_pos = (tx, ty)
                result = await asyncio.to_thread(actions.drag, px, py, tx, ty, 0.35)
            elif action == "scroll":
                sy = int(decision.get("scroll_y", -300) or -300)
                result = await asyncio.to_thread(actions.scroll, px, py, sy, 0)
            elif action == "type":
                result = await asyncio.to_thread(actions.type_text, str(decision.get("text", "")))
            elif action in ("key", "hotkey"):
                result = await asyncio.to_thread(actions.press_key, str(decision.get("key", "")))
            elif action == "open_app":
                ok, msg, resolved = await launch_application(str(decision.get("text", "")))
                result = {"ok": ok, "message": msg, "app": resolved}
            elif action == "open_url":
                target_url = str(decision.get("url") or decision.get("text") or "")
                result = await asyncio.to_thread(actions.open_url, target_url)
            elif action == "wait":
                await asyncio.sleep(0.8)
                result = {"ok": True}
            else:
                result = {"ok": False, "error": f"Unknown action: {action}"}

            history.append(f"Step {step}: {action} ({summary}) -> ok={result.get('ok')}")
            await out_queue.put(
                {
                    "event": "step",
                    "step": step,
                    "action": action,
                    "summary": summary,
                    "x": px,
                    "y": py,
                    "ok": bool(result.get("ok")),
                    "model": decision.get("_model"),
                }
            )

            await asyncio.sleep(0.35)
            if await self._wait_if_paused(out_queue):
                continue
            step += 1

        await out_queue.put(
            {"event": "done", "step": max_allowed, "summary": f"Completed max steps ({max_allowed})."}
        )

    async def run(
        self,
        goal: str,
        max_steps: int = 16,
        api_key: Optional[str] = None,
    ) -> AsyncGenerator[Dict[str, Any], None]:
        self._stop_event.clear()
        self._paused = False
        self._pause_reason = None
        self._pause_event.set()
        self._running = True
        resolved_key = (api_key or settings.gemini_api_key or "").strip()

        out_queue: asyncio.Queue = asyncio.Queue()

        async def _steps_wrapper() -> None:
            try:
                await self._run_steps(goal, max_steps, resolved_key, out_queue)
            except Exception as exc:
                logger.exception(f"[ComputerAgent] run failed: {exc}")
                await out_queue.put({"event": "error", "message": str(exc)})
            finally:
                await out_queue.put(None)

        steps_task = asyncio.create_task(_steps_wrapper())
        watcher_task = asyncio.create_task(self._watch_user_mouse(out_queue))
        self._active_queue = out_queue
        self._active_steps_task = steps_task
        self._active_watcher_task = watcher_task

        try:
            while True:
                evt = await out_queue.get()
                if evt is None:
                    break
                yield evt
        finally:
            self._stop_event.set()
            self._pause_event.set()
            self._paused = False
            self._pause_reason = None
            watcher_task.cancel()
            if not steps_task.done():
                steps_task.cancel()
            await asyncio.gather(watcher_task, steps_task, return_exceptions=True)
            self._active_steps_task = None
            self._active_watcher_task = None
            self._active_queue = None
            self._running = False


computer_agent = ComputerAgent()
