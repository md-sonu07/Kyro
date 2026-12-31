"""Fast macOS screen capture and JPEG compression for vision-based computer use."""
import base64
import io
import pathlib
import platform
import subprocess
import tempfile
from typing import Dict, Any

from app.computer.actions import get_screen_size

try:
    from PIL import Image
    PIL_AVAILABLE = True
except Exception:
    Image = None
    PIL_AVAILABLE = False


def check_screen_recording_permission() -> bool:
    if platform.system() != "Darwin":
        return False
    with tempfile.TemporaryDirectory(prefix="kyro_scrchk_") as tmp:
        out = pathlib.Path(tmp) / "probe.png"
        try:
            res = subprocess.run(
                ["screencapture", "-x", "-t", "png", str(out)],
                capture_output=True,
                timeout=3.0,
            )
            return res.returncode == 0 and out.is_file() and out.stat().st_size > 100
        except Exception:
            return False


def capture_screen_jpeg(max_width: int = 1280, quality: int = 75) -> Dict[str, Any]:
    """Capture primary display and return base64 JPEG + logical/image dimensions."""
    if platform.system() != "Darwin":
        return {"ok": False, "error": "Screen capture currently supports macOS only."}

    logical_w, logical_h = get_screen_size()
    with tempfile.TemporaryDirectory(prefix="kyro_cap_") as tmp:
        png_path = pathlib.Path(tmp) / "screen.png"
        try:
            res = subprocess.run(
                ["screencapture", "-x", "-t", "png", str(png_path)],
                capture_output=True,
                text=True,
                timeout=4.0,
            )
        except Exception as e:
            return {"ok": False, "error": f"screencapture failed: {e}"}

        if res.returncode != 0 or not png_path.is_file() or png_path.stat().st_size < 100:
            return {
                "ok": False,
                "error": "Screen Recording permission required in System Settings → Privacy & Security → Screen Recording.",
            }

        if PIL_AVAILABLE:
            with Image.open(png_path) as img:
                rgb = img.convert("RGB")
                if rgb.width > max_width:
                    new_h = int(round(rgb.height * (max_width / rgb.width)))
                    rgb = rgb.resize((max_width, new_h), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                rgb.save(buf, format="JPEG", quality=quality, optimize=True)
                jpeg_bytes = buf.getvalue()
                img_w, img_h = rgb.width, rgb.height
            return {
                "ok": True,
                "mime": "image/jpeg",
                "b64": base64.b64encode(jpeg_bytes).decode("ascii"),
                "logical_w": logical_w,
                "logical_h": logical_h,
                "img_w": img_w,
                "img_h": img_h,
                "bytes": len(jpeg_bytes),
            }

        raw = png_path.read_bytes()
        return {
            "ok": True,
            "mime": "image/png",
            "b64": base64.b64encode(raw).decode("ascii"),
            "logical_w": logical_w,
            "logical_h": logical_h,
            "img_w": logical_w,
            "img_h": logical_h,
            "bytes": len(raw),
        }
