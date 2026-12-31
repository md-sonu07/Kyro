"""Native macOS CoreGraphics input & cursor control engine (Quartz / ApplicationServices)."""
import math
import platform
import time
from typing import Dict, Optional, Tuple

IS_MACOS = platform.system() == "Darwin"

try:
    import Quartz
    import ApplicationServices
    QUARTZ_AVAILABLE = True
except Exception:
    Quartz = None
    ApplicationServices = None
    QUARTZ_AVAILABLE = False


# macOS virtual key codes for common control & navigation keys
MAC_KEY_CODES: Dict[str, int] = {
    "return": 36,
    "enter": 36,
    "tab": 48,
    "space": 49,
    "delete": 51,
    "backspace": 51,
    "escape": 53,
    "esc": 53,
    "left": 123,
    "right": 124,
    "down": 125,
    "up": 126,
    "home": 115,
    "end": 119,
    "pageup": 116,
    "pagedown": 121,
    "a": 0, "b": 11, "c": 8, "d": 2, "e": 14, "f": 3, "g": 5, "h": 4,
    "i": 34, "j": 38, "k": 40, "l": 37, "m": 46, "n": 45, "o": 31, "p": 35,
    "q": 12, "r": 15, "s": 1, "t": 17, "u": 32, "v": 9, "w": 13, "x": 7,
    "y": 16, "z": 6,
    "0": 29, "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26,
    "8": 28, "9": 25,
}


def is_accessibility_trusted() -> bool:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return False
    try:
        return bool(ApplicationServices.AXIsProcessTrusted())
    except Exception:
        return False


def get_screen_size() -> Tuple[int, int]:
    if IS_MACOS and QUARTZ_AVAILABLE:
        try:
            bounds = Quartz.CGDisplayBounds(Quartz.CGMainDisplayID())
            return int(bounds.size.width), int(bounds.size.height)
        except Exception:
            pass
    return 1440, 900


def get_cursor_position() -> Tuple[int, int]:
    if IS_MACOS and QUARTZ_AVAILABLE:
        try:
            evt = Quartz.CGEventCreate(None)
            loc = Quartz.CGEventGetLocation(evt)
            return int(round(loc.x)), int(round(loc.y))
        except Exception:
            pass
    return 0, 0


def _clamp_point(x: float, y: float) -> Tuple[float, float]:
    w, h = get_screen_size()
    return max(0.0, min(float(w - 1), float(x))), max(0.0, min(float(h - 1), float(y)))


def move_mouse(x: float, y: float, smooth: bool = True, duration: float = 0.22) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    tx, ty = _clamp_point(x, y)
    if smooth and duration > 0:
        sx, sy = get_cursor_position()
        steps = max(4, min(20, int(duration / 0.015)))
        for i in range(1, steps + 1):
            # Cubic ease-out for fluid natural arrow motion
            t = i / steps
            eased = 1.0 - math.pow(1.0 - t, 3)
            cx = sx + (tx - sx) * eased
            cy = sy + (ty - sy) * eased
            ev = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventMouseMoved, (cx, cy), Quartz.kCGMouseButtonLeft)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
            time.sleep(duration / steps)
    else:
        ev = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventMouseMoved, (tx, ty), Quartz.kCGMouseButtonLeft)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
    return {"ok": True, "x": int(round(tx)), "y": int(round(ty))}


def click(x: float, y: float, button: str = "left", clicks: int = 1) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    if not is_accessibility_trusted():
        return {"ok": False, "error": "Accessibility permission required"}
    tx, ty = _clamp_point(x, y)
    move_mouse(tx, ty, smooth=True, duration=0.18)

    if button == "right":
        down_t, up_t, btn = Quartz.kCGEventRightMouseDown, Quartz.kCGEventRightMouseUp, Quartz.kCGMouseButtonRight
    else:
        down_t, up_t, btn = Quartz.kCGEventLeftMouseDown, Quartz.kCGEventLeftMouseUp, Quartz.kCGMouseButtonLeft

    for c in range(1, max(1, min(3, clicks)) + 1):
        ev_down = Quartz.CGEventCreateMouseEvent(None, down_t, (tx, ty), btn)
        Quartz.CGEventSetIntegerValueField(ev_down, Quartz.kCGMouseEventClickState, c)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_down)
        time.sleep(0.03)
        ev_up = Quartz.CGEventCreateMouseEvent(None, up_t, (tx, ty), btn)
        Quartz.CGEventSetIntegerValueField(ev_up, Quartz.kCGMouseEventClickState, c)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_up)
        if c < clicks:
            time.sleep(0.05)

    return {"ok": True, "x": int(round(tx)), "y": int(round(ty)), "button": button, "clicks": clicks}


def drag(x1: float, y1: float, x2: float, y2: float, duration: float = 0.35) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    if not is_accessibility_trusted():
        return {"ok": False, "error": "Accessibility permission required"}
    sx, sy = _clamp_point(x1, y1)
    tx, ty = _clamp_point(x2, y2)
    move_mouse(sx, sy, smooth=True, duration=0.16)

    ev_down = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseDown, (sx, sy), Quartz.kCGMouseButtonLeft)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_down)
    time.sleep(0.04)

    steps = max(6, min(24, int(duration / 0.016)))
    for i in range(1, steps + 1):
        t = i / steps
        cx = sx + (tx - sx) * t
        cy = sy + (ty - sy) * t
        ev_drag = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseDragged, (cx, cy), Quartz.kCGMouseButtonLeft)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_drag)
        time.sleep(duration / steps)

    ev_up = Quartz.CGEventCreateMouseEvent(None, Quartz.kCGEventLeftMouseUp, (tx, ty), Quartz.kCGMouseButtonLeft)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_up)
    return {"ok": True, "x": int(round(tx)), "y": int(round(ty))}


def scroll(x: float, y: float, scroll_y: int = -300, scroll_x: int = 0) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    if not is_accessibility_trusted():
        return {"ok": False, "error": "Accessibility permission required"}
    move_mouse(x, y, smooth=False)
    # Break scroll into smooth smaller ticks
    ticks = 5
    step_y = int(round(scroll_y / ticks))
    step_x = int(round(scroll_x / ticks))
    for _ in range(ticks):
        ev = Quartz.CGEventCreateScrollWheelEvent(
            None, Quartz.kCGScrollEventUnitPixel, 2, step_y, step_x
        )
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev)
        time.sleep(0.02)
    return {"ok": True, "scroll_y": scroll_y, "scroll_x": scroll_x}


def type_text(text: str) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    if not is_accessibility_trusted():
        return {"ok": False, "error": "Accessibility permission required"}
    if not text:
        return {"ok": True, "chars": 0}
    # Chunk Unicode strings for reliable macOS event delivery
    for i in range(0, len(text), 20):
        chunk = text[i : i + 20]
        ev_down = Quartz.CGEventCreateKeyboardEvent(None, 0, True)
        Quartz.CGEventKeyboardSetUnicodeString(ev_down, len(chunk), chunk)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_down)
        ev_up = Quartz.CGEventCreateKeyboardEvent(None, 0, False)
        Quartz.CGEventKeyboardSetUnicodeString(ev_up, len(chunk), chunk)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_up)
        time.sleep(0.015)
    return {"ok": True, "chars": len(text)}


def press_key(combo: str) -> Dict[str, object]:
    if not (IS_MACOS and QUARTZ_AVAILABLE):
        return {"ok": False, "error": "Quartz not available"}
    if not is_accessibility_trusted():
        return {"ok": False, "error": "Accessibility permission required"}
    parts = [p.strip().lower() for p in combo.split("+") if p.strip()]
    if not parts:
        return {"ok": False, "error": "Empty key combo"}

    flags = 0
    key_name: Optional[str] = None
    for part in parts:
        if part in ("cmd", "command", "meta", "super"):
            flags |= Quartz.kCGEventFlagMaskCommand
        elif part in ("ctrl", "control"):
            flags |= Quartz.kCGEventFlagMaskControl
        elif part in ("alt", "option", "opt"):
            flags |= Quartz.kCGEventFlagMaskAlternate
        elif part == "shift":
            flags |= Quartz.kCGEventFlagMaskShift
        else:
            key_name = part

    if not key_name or key_name not in MAC_KEY_CODES:
        return {"ok": False, "error": f"Unsupported key: {key_name}"}

    code = MAC_KEY_CODES[key_name]
    ev_down = Quartz.CGEventCreateKeyboardEvent(None, code, True)
    if flags:
        Quartz.CGEventSetFlags(ev_down, flags)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_down)
    time.sleep(0.03)
    ev_up = Quartz.CGEventCreateKeyboardEvent(None, code, False)
    if flags:
        Quartz.CGEventSetFlags(ev_up, flags)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, ev_up)
    return {"ok": True, "key": combo}
