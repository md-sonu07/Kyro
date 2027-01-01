"""Persistent per-pack worker for offline Mithi TTS inference.

Communicates over newline-delimited JSON on real stdout while redirecting any
stray library prints to stderr so the protocol stream never corrupts.
"""

from __future__ import annotations

import json
import os
import sys
import traceback


def _reconfigure_utf8(stream) -> None:
    reconfigure = getattr(stream, "reconfigure", None)
    if callable(reconfigure):
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _emit(out_stream, payload: dict) -> None:
    out_stream.write(json.dumps(payload, ensure_ascii=False) + "\n")
    out_stream.flush()


def main() -> int:
    real_stdout = sys.stdout
    sys.stdout = sys.stderr
    _reconfigure_utf8(sys.stdin)
    _reconfigure_utf8(real_stdout)
    _reconfigure_utf8(sys.stderr)

    if len(sys.argv) < 2:
        _emit(real_stdout, {"ready": False, "error": "Missing pack_dir argument"})
        return 1

    pack_dir = os.path.abspath(sys.argv[1])
    if not os.path.isdir(pack_dir):
        _emit(real_stdout, {"ready": False, "error": f"Pack directory not found: {pack_dir}"})
        return 1

    os.chdir(pack_dir)
    if pack_dir not in sys.path:
        sys.path.insert(0, pack_dir)

    try:
        import torch

        torch.set_num_threads(max(1, min(4, os.cpu_count() or 4)))
        from run import Mithi

        tts = Mithi(pack_dir, device="cpu")
        _emit(
            real_stdout,
            {
                "ready": True,
                "voices": list(getattr(tts, "voices", [])),
                "langs": list(getattr(tts, "LANGS", [])),
            },
        )
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        _emit(real_stdout, {"ready": False, "error": f"{type(exc).__name__}: {exc}"})
        return 1

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            _emit(real_stdout, {"ok": False, "error": f"Invalid JSON: {exc}"})
            continue

        if not isinstance(req, dict):
            _emit(real_stdout, {"ok": False, "error": "Request must be a JSON object"})
            continue

        cmd = req.get("cmd")
        if cmd == "ping":
            _emit(real_stdout, {"ok": True, "pong": True})
            continue
        if cmd == "quit":
            _emit(real_stdout, {"ok": True, "bye": True})
            return 0

        text = str(req.get("text") or "").strip()
        lang = str(req.get("lang") or "hi").strip() or "hi"
        voice = str(req.get("voice") or "charvi").strip() or "charvi"
        out_path = str(req.get("out") or "").strip()

        if not text or not out_path:
            _emit(real_stdout, {"ok": False, "error": "Missing required 'text' or 'out' field"})
            continue

        try:
            audio = tts.synthesize(text, lang=lang, voice=voice)
            tts.save(audio, out_path)
            size = os.path.getsize(out_path) if os.path.isfile(out_path) else 0
            _emit(real_stdout, {"ok": size > 44, "bytes": size})
        except Exception as exc:
            traceback.print_exc(file=sys.stderr)
            _emit(real_stdout, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
