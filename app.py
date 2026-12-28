#!/usr/bin/env python3
"""TextToMe — local chat-video studio for Fedora.

A tiny, dependency-free Python server that turns a chat transcript into
vertical / square / landscape videos. Chrome (headless, driven over the
DevTools Protocol) paints every frame, ffmpeg encodes H.264 MP4.

Requirements on the machine:
  * Python 3.10+
  * Google Chrome or Chromium
  * ffmpeg (libx264)

Run:  python3 app.py            (opens the studio in your browser)
      python3 app.py --no-open  (useful for servers / tests)
"""

from __future__ import annotations

import argparse
import atexit
import base64
import hashlib
import json
import math
import mimetypes
import os
import queue
import re
import shlex
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
OUTPUT_DIR = ROOT / "outputs"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

VERSION = "1.0.0"
FPS = 30
FFMPEG_PRESET = os.environ.get("TEXTTOME_FFMPEG_PRESET", "veryfast")
FFMPEG_CRF = os.environ.get("TEXTTOME_FFMPEG_CRF", "18")

THEMES = ("midnight", "ivory", "neon", "sunset", "ocean", "mono")
LAYOUTS = {
    "story": (1080, 1920),
    "mockup": (1080, 1920),
    "square": (1080, 1080),
    "post": (1080, 1350),
    "wide": (1920, 1080),
    "split": (1920, 1080),
}
LAYOUT_ORDER = ("story", "mockup", "square", "post", "wide", "split")

MAX_MESSAGES = 200
MAX_MESSAGE_LEN = 500
MAX_TITLE_LEN = 80
MAX_DELAY = 7 * 86400
MAX_BODY_BYTES = 1_000_000
MAX_VARIANTS = 36
SIMULTANEOUS_PREVIEWS = 1

SERVER_URL = os.environ.get("TEXTTOME_BASE_URL", "http://127.0.0.1:8765").rstrip("/")
VERBOSE = False


def log(message: str) -> None:
    if VERBOSE:
        print(f"[texttome] {message}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------


def find_chrome() -> str | None:
    env = os.environ.get("TEXTTOME_CHROME", "").strip()
    if env:
        candidate = Path(env).expanduser()
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
        found = shutil.which(env)
        if found:
            return found
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    extra = (
        "/opt/google/chrome/google-chrome",
        "/usr/bin/google-chrome",
        "/usr/lib64/chromium-browser/chromium-browser",
        "/usr/lib/chromium/chromium",
        "/snap/bin/chromium",
    )
    for path in extra:
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def find_ffmpeg() -> str | None:
    env = os.environ.get("TEXTTOME_FFMPEG", "").strip()
    if env:
        candidate = Path(env).expanduser()
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
        found = shutil.which(env)
        if found:
            return found
    return shutil.which("ffmpeg")


def display_path(path: Path) -> str:
    try:
        home = Path.home()
        return "~/" + str(path.resolve().relative_to(home.resolve()))
    except Exception:
        return str(path)


def health_payload() -> dict:
    chrome = find_chrome()
    ffmpeg = find_ffmpeg()
    encoder = detect_video_encoder(ffmpeg) if ffmpeg else None
    missing = []
    if not chrome:
        missing.append("chrome")
    if not ffmpeg:
        missing.append("ffmpeg")
    elif not encoder:
        missing.append("encoder")
    return {
        "ok": not missing,
        "version": VERSION,
        "chrome": chrome,
        "ffmpeg": ffmpeg,
        "videoEncoder": encoder["name"] if encoder else None,
        "missing": missing,
        "outputDir": display_path(OUTPUT_DIR),
        "themes": list(THEMES),
        "layouts": {k: {"width": v[0], "height": v[1]} for k, v in LAYOUTS.items()},
        "fps": FPS,
        "maxMessages": MAX_MESSAGES,
        "maxTitle": MAX_TITLE_LEN,
    }


_ENCODER_CACHE: dict[str, dict | None] = {}


def detect_video_encoder(ffmpeg_bin: str) -> dict | None:
    """Pick the best H.264 encoder available in this ffmpeg build.

    Fedora ships two flavours of ffmpeg: full builds have libx264, while the
    patent-clean build ships libopenh264. Supporting both makes TextToMe work out
    of the box on either.
    """
    if ffmpeg_bin in _ENCODER_CACHE:
        return _ENCODER_CACHE[ffmpeg_bin]
    try:
        listing = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-encoders"],
            capture_output=True, text=True, timeout=20,
        ).stdout
    except Exception:
        listing = ""
    forced = os.environ.get("TEXTTOME_VIDEO_ENCODER", "").strip()
    candidates = ([forced] if forced else []) + ["libx264", "libopenh264", "mpeg4"]
    chosen = None
    for name in candidates:
        if name and re.search(r"(?<![A-Za-z0-9_])" + re.escape(name) + r"(?![A-Za-z0-9_])", listing):
            chosen = name
            break
    result = None
    if chosen == "libx264":
        result = {
            "name": "libx264",
            "args": ["-c:v", "libx264", "-preset", FFMPEG_PRESET, "-crf", str(FFMPEG_CRF)],
        }
    elif chosen == "libopenh264":
        bitrate = os.environ.get("TEXTTOME_VIDEO_BITRATE", "10M")
        result = {
            "name": "libopenh264",
            "args": [
                "-c:v", "libopenh264", "-profile:v", "high",
                "-b:v", bitrate, "-maxrate", "12M", "-bufsize", "14M",
            ],
        }
    elif chosen == "mpeg4":
        result = {"name": "mpeg4", "args": ["-c:v", "mpeg4", "-q:v", "3"]}
    _ENCODER_CACHE[ffmpeg_bin] = result
    return result


def build_ffmpeg_command(ffmpeg_bin: str, output_path: Path) -> list[str]:
    encoder = detect_video_encoder(ffmpeg_bin)
    if encoder is None:
        raise RenderError(
            "ffmpeg has no H.264 encoder. Install a full ffmpeg build or the libopenh264 package."
        )
    return [
        ffmpeg_bin,
        "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
        "-f", "image2pipe", "-vcodec", "mjpeg", "-framerate", str(FPS), "-i", "-",
        "-an",
        *encoder["args"],
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-r", str(FPS),
        str(output_path),
    ]


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


class ValidationError(ValueError):
    def __init__(self, message: str, details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}


def _clean_name(value, field: str) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{field} must be a string")
    name = re.sub(r"\s+", " ", value).strip()
    if not name:
        raise ValidationError(f"{field} is required")
    if len(name) > 28:
        raise ValidationError(f"{field} is too long (28 characters max)")
    return name


def validate_config(raw) -> dict:
    if not isinstance(raw, dict):
        raise ValidationError("config must be an object")

    title = raw.get("title", "")
    if not isinstance(title, str):
        raise ValidationError("title must be a string")
    title = title.strip()
    if len(title) > MAX_TITLE_LEN:
        raise ValidationError(f"title is too long ({MAX_TITLE_LEN} characters max)")

    participants = raw.get("participants")
    if not isinstance(participants, dict):
        raise ValidationError("participants must be an object")
    left = participants.get("left")
    right = participants.get("right")
    if not isinstance(left, dict) or not isinstance(right, dict):
        raise ValidationError("participants.left and participants.right are required")
    left_name = _clean_name(left.get("name"), "participants.left.name")
    right_name = _clean_name(right.get("name"), "participants.right.name")
    if left_name.casefold() == right_name.casefold():
        raise ValidationError("participants must have different names")

    messages_raw = raw.get("messages")
    if not isinstance(messages_raw, list) or not messages_raw:
        raise ValidationError("messages must be a non-empty array")
    if len(messages_raw) > MAX_MESSAGES:
        raise ValidationError(f"too many messages ({MAX_MESSAGES} max)")

    messages = []
    for index, item in enumerate(messages_raw):
        if not isinstance(item, dict):
            raise ValidationError(f"messages[{index}] must be an object")
        side = item.get("side")
        if side not in ("left", "right"):
            raise ValidationError(f"messages[{index}].side must be 'left' or 'right'")
        text = item.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ValidationError(f"messages[{index}].text is required")
        text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if len(text) > MAX_MESSAGE_LEN:
            raise ValidationError(f"messages[{index}].text is too long ({MAX_MESSAGE_LEN} characters max)")
        delay = item.get("delay", 0)
        if isinstance(delay, bool):
            raise ValidationError(f"messages[{index}].delay must be a number")
        try:
            delay = float(delay)
        except (TypeError, ValueError):
            raise ValidationError(f"messages[{index}].delay must be a number")
        if not math.isfinite(delay) or delay < 0:
            raise ValidationError(f"messages[{index}].delay must be zero or positive")
        if delay > MAX_DELAY:
            raise ValidationError(f"messages[{index}].delay is too large")
        messages.append({
            "side": side,
            "text": text,
            "delay": 0 if index == 0 else round(delay, 2),
        })
    if not any(m["side"] == "left" for m in messages) or not any(m["side"] == "right" for m in messages):
        raise ValidationError("messages must include both sides of the conversation")

    start = raw.get("startMinutes", 21 * 60 + 30)
    if isinstance(start, bool):
        raise ValidationError("startMinutes must be an integer")
    try:
        start = int(start)
    except (TypeError, ValueError):
        raise ValidationError("startMinutes must be an integer")
    if start < 0 or start > 1439:
        raise ValidationError("startMinutes must be between 0 and 1439")

    speed = raw.get("speed", 1)
    if isinstance(speed, bool):
        raise ValidationError("speed must be a number")
    try:
        speed = float(speed)
    except (TypeError, ValueError):
        raise ValidationError("speed must be a number")
    if not math.isfinite(speed) or speed < 0.7 or speed > 1.6:
        raise ValidationError("speed must be between 0.7 and 1.6")

    ui_lang = raw.get("uiLang", "ru")
    if ui_lang not in ("ru", "en"):
        raise ValidationError("uiLang must be 'ru' or 'en'")
    show_timestamps = raw.get("showTimestamps", True)
    if not isinstance(show_timestamps, bool):
        raise ValidationError("showTimestamps must be a boolean")

    return {
        "title": title,
        "participants": {"left": {"name": left_name}, "right": {"name": right_name}},
        "messages": messages,
        "startMinutes": start,
        "speed": round(speed, 3),
        "uiLang": ui_lang,
        "showTimestamps": show_timestamps,
    }


def validate_variants(raw) -> list[dict]:
    if not isinstance(raw, list) or not raw:
        raise ValidationError("variants must be a non-empty array")
    if len(raw) > MAX_VARIANTS:
        raise ValidationError(f"too many variants ({MAX_VARIANTS} max)")
    seen = set()
    variants = []
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValidationError(f"variants[{index}] must be an object")
        theme = item.get("theme")
        layout = item.get("layout")
        if theme not in THEMES:
            raise ValidationError(f"unknown theme: {theme!r}")
        if layout not in LAYOUTS:
            raise ValidationError(f"unknown layout: {layout!r}")
        key = (theme, layout)
        if key in seen:
            raise ValidationError("duplicate theme/layout variant")
        seen.add(key)
        variants.append({"theme": theme, "layout": layout})
    return variants


# ---------------------------------------------------------------------------
# Minimal WebSocket client (Chrome DevTools Protocol only needs text frames)
# ---------------------------------------------------------------------------


class WebSocketClosed(RuntimeError):
    pass


class MiniWS:
    def __init__(self, host: str, port: int, path: str, timeout: float = 60.0):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.settimeout(timeout)
        self._buf = b""
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(request.encode("ascii"))
        header = b""
        while b"\r\n\r\n" not in header:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise WebSocketClosed("Chrome closed the DevTools socket")
            header += chunk
        head, self._buf = header.split(b"\r\n\r\n", 1)
        status_line = head.split(b"\r\n", 1)[0]
        if b" 101 " not in status_line:
            raise WebSocketClosed(f"DevTools upgrade failed: {status_line[:120]!r}")
        accept = base64.b64encode(
            hashlib.sha1(key.encode("ascii") + b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest()
        ).decode("ascii")
        if accept.encode("ascii") not in head:
            raise WebSocketClosed("DevTools returned an invalid Sec-WebSocket-Accept")
        self._closed = False

    def _read_exact(self, n: int) -> bytes:
        while len(self._buf) < n:
            chunk = self.sock.recv(max(65536, n - len(self._buf)))
            if not chunk:
                raise WebSocketClosed("Chrome closed the DevTools socket")
            self._buf += chunk
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        data = bytes([0x80 | opcode])
        n = len(payload)
        if n < 126:
            data += bytes([0x80 | n])
        elif n < 65536:
            data += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            data += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        data += mask
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        self.sock.sendall(data + masked)

    def send_json(self, obj: dict) -> None:
        if self._closed:
            raise WebSocketClosed("WebSocket is closed")
        self._send_frame(1, json.dumps(obj, separators=(",", ":")).encode("utf-8"))

    def recv_json(self):
        parts = []
        while True:
            first, second = self._read_exact(2)
            fin = bool(first & 0x80)
            opcode = first & 0x0F
            masked = bool(second & 0x80)
            length = second & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._read_exact(8))[0]
            mask = self._read_exact(4) if masked else None
            payload = self._read_exact(length)
            if mask:
                payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
            if opcode == 8:
                raise WebSocketClosed("Chrome closed the DevTools socket")
            if opcode == 9:
                self._send_frame(10, payload)
                continue
            if opcode == 10:
                continue
            if opcode in (0, 1, 2):
                parts.append(payload)
                if fin:
                    return json.loads(b"".join(parts).decode("utf-8"))

    def close(self) -> None:
        self._closed = True
        try:
            self._send_frame(8, b"")
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Headless Chrome over CDP
# ---------------------------------------------------------------------------


class ChromeError(RuntimeError):
    pass


class RenderCancelled(RuntimeError):
    pass


class RenderError(RuntimeError):
    pass


_ACTIVE_CHROMES: set["Chrome"] = set()
_ACTIVE_CHROMES_LOCK = threading.Lock()


def _shutdown_chromes() -> None:
    with _ACTIVE_CHROMES_LOCK:
        chromes = list(_ACTIVE_CHROMES)
    for chrome in chromes:
        try:
            chrome.close()
        except Exception:
            pass


atexit.register(_shutdown_chromes)


class Chrome:
    def __init__(self, chrome_bin: str):
        self.chrome_bin = chrome_bin
        self.profile = tempfile.mkdtemp(prefix="texttome-chrome-")
        self.log = tempfile.TemporaryFile()
        self.ws: MiniWS | None = None
        self.proc: subprocess.Popen | None = None
        self._next_id = 0
        self._closed = False
        args = [
            chrome_bin,
            "--headless=new",
            "--remote-debugging-port=0",
            "--remote-allow-origins=*",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
            "--disable-default-apps",
            "--disable-background-timer-throttling",
            "--disable-backgrounding-occluded-windows",
            "--disable-renderer-backgrounding",
            "--disable-features=Translate,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion",
            "--mute-audio",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            "--force-color-profile=srgb",
            "--disable-gpu",
            f"--user-data-dir={self.profile}",
            "about:blank",
        ]
        extra = os.environ.get("TEXTTOME_CHROME_FLAGS", "").strip()
        if extra:
            args = [chrome_bin] + shlex.split(extra) + args[1:]
        env = os.environ.copy()
        env.setdefault("GSETTINGS_BACKEND", "memory")
        try:
            self.proc = subprocess.Popen(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=self.log,
                start_new_session=True,
                env=env,
                close_fds=True,
            )
            port_file = Path(self.profile) / "DevToolsActivePort"
            deadline = time.time() + 40
            lines: list[str] = []
            while time.time() < deadline:
                if port_file.exists():
                    text = port_file.read_text(encoding="utf-8", errors="replace")
                    lines = [line.strip() for line in text.splitlines() if line.strip()]
                    if len(lines) >= 2:
                        break
                code = self.proc.poll()
                if code is not None:
                    raise ChromeError(f"Chrome exited before startup (code {code}). {self._log_tail()}")
                time.sleep(0.05)
            if len(lines) < 2:
                raise ChromeError(f"Chrome did not open a DevTools port in time. {self._log_tail()}")
            port = int(lines[0])
            path = lines[1]
            self.ws = MiniWS("127.0.0.1", port, path)
            self.send("Browser.getVersion")
        except Exception:
            self._terminate()
            shutil.rmtree(self.profile, ignore_errors=True)
            try:
                self.log.close()
            except Exception:
                pass
            raise
        with _ACTIVE_CHROMES_LOCK:
            _ACTIVE_CHROMES.add(self)

    def _log_tail(self, limit: int = 1000) -> str:
        try:
            self.log.seek(0)
            text = self.log.read().decode("utf-8", errors="replace")
            return " ".join(text.split())[-limit:]
        except Exception:
            return ""

    def send(self, method: str, params: dict | None = None, session: str | None = None) -> dict:
        if self.ws is None:
            raise ChromeError("Chrome is not running")
        self._next_id += 1
        request_id = self._next_id
        message = {"id": request_id, "method": method, "params": params or {}}
        if session:
            message["sessionId"] = session
        try:
            self.ws.send_json(message)
            while True:
                reply = self.ws.recv_json()
                if reply.get("id") == request_id:
                    if "error" in reply:
                        raise ChromeError(f"{method}: {reply['error'].get('message', 'CDP error')}")
                    return reply.get("result", {})
        except ChromeError:
            raise
        except Exception as exc:
            raise ChromeError(f"Chrome connection error: {exc}") from exc

    def evaluate(self, session: str, expression: str, await_promise: bool = False):
        result = self.send(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": bool(await_promise)},
            session,
        )
        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            text = details.get("exception", {}).get("description") or details.get("text") or "JavaScript error"
            raise ChromeError(f"Scene error: {text}")
        return result.get("result", {}).get("value")

    def wait_for_page(self, page: dict, timeout: float = 25.0) -> None:
        session = page["sessionId"]
        deadline = time.time() + timeout
        last_error = ""
        while time.time() < deadline:
            try:
                ready = self.evaluate(session, "document.readyState")
                scene = self.evaluate(session, "!!(window.ChatScene && window.ChatScene.ready)")
                if ready == "complete" and scene:
                    return
            except ChromeError as exc:
                last_error = str(exc)
            time.sleep(0.03)
        diagnostics = ""
        try:
            diagnostics = str(self.evaluate(session, "document.body ? document.body.innerText.slice(0, 240) : ''"))
        except Exception:
            pass
        raise ChromeError(f"Scene page did not load ({last_error or 'timeout'}). {diagnostics}")

    def new_page(self, width: int, height: int, url: str) -> dict:
        target = self.send("Target.createTarget", {"url": "about:blank"})
        target_id = target["targetId"]
        session = self.send("Target.attachToTarget", {"targetId": target_id, "flatten": True})["sessionId"]
        page = {"targetId": target_id, "sessionId": session}
        self.send(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": width,
                "height": height,
                "screenWidth": width,
                "screenHeight": height,
                "deviceScaleFactor": 1,
                "mobile": False,
            },
            session,
        )
        self.send("Page.enable", {}, session)
        self.send("Runtime.enable", {}, session)
        self.send("Page.navigate", {"url": url}, session)
        self.wait_for_page(page)
        return page

    def screenshot(self, session: str, quality: int = 92) -> bytes:
        result = self.send(
            "Page.captureScreenshot",
            {"format": "jpeg", "quality": quality, "fromSurface": True, "captureBeyondViewport": False},
            session,
        )
        data = result.get("data")
        if not data:
            raise ChromeError("Chrome returned an empty screenshot")
        return base64.b64decode(data)

    def close_page(self, page: dict | None) -> None:
        if not page:
            return
        try:
            self.send("Target.closeTarget", {"targetId": page["targetId"]})
        except Exception:
            pass

    def _terminate(self) -> None:
        if self.proc is None:
            return
        try:
            if self.proc.poll() is None:
                try:
                    os.killpg(self.proc.pid, signal.SIGTERM)
                except Exception:
                    self.proc.terminate()
                try:
                    self.proc.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(self.proc.pid, signal.SIGKILL)
                    except Exception:
                        self.proc.kill()
                    try:
                        self.proc.wait(timeout=3)
                    except Exception:
                        pass
        except Exception:
            pass

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        with _ACTIVE_CHROMES_LOCK:
            _ACTIVE_CHROMES.discard(self)
        try:
            if self.ws:
                self.ws.close()
        except Exception:
            pass
        self._terminate()
        try:
            self.log.close()
        except Exception:
            pass
        shutil.rmtree(self.profile, ignore_errors=True)


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------


def _now() -> float:
    return time.time()


def _short_error(exc: Exception) -> str:
    text = " ".join(str(exc).split())
    return text[:1200] or exc.__class__.__name__


class JobItem:
    def __init__(self, index: int, theme: str, layout: str):
        self.index = index
        self.theme = theme
        self.layout = layout
        self.width, self.height = LAYOUTS[layout]
        self.status = "queued"
        self.progress = 0.0
        self.frames = 0
        self.total_frames = 0
        self.duration = 0.0
        self.video_name: str | None = None
        self.poster_name: str | None = None
        self.size = 0
        self.error: str | None = None

    @property
    def base_name(self) -> str:
        return f"{self.theme}__{self.layout}__{self.width}x{self.height}"

    def to_dict(self, job: "Job") -> dict:
        video_url = f"/outputs/{job.id}/{self.video_name}" if self.video_name else None
        poster_url = f"/outputs/{job.id}/{self.poster_name}" if self.poster_name else None
        return {
            "index": self.index,
            "theme": self.theme,
            "layout": self.layout,
            "width": self.width,
            "height": self.height,
            "status": self.status,
            "progress": round(self.progress, 4),
            "frames": self.frames,
            "totalFrames": self.total_frames,
            "duration": round(self.duration, 3),
            "video": video_url,
            "poster": poster_url,
            "size": self.size,
            "error": self.error,
        }


class Job:
    def __init__(self, job_id: str, config: dict, variants: list[dict]):
        self.id = job_id
        self.config = config
        self.items = [JobItem(i, v["theme"], v["layout"]) for i, v in enumerate(variants)]
        self.status = "queued"
        self.created_at = _now()
        self.started_at: float | None = None
        self.finished_at: float | None = None
        self.error: str | None = None
        self.cancel_event = threading.Event()
        self.lock = threading.RLock()
        self.zip_lock = threading.Lock()
        self.zip_path = ROOT / "outputs" / job_id / f"texttome_{job_id}.zip"
        self.dir = OUTPUT_DIR / job_id
        self.dir.mkdir(parents=True, exist_ok=True)

    def mark_cancelled_remaining(self) -> None:
        with self.lock:
            for item in self.items:
                if item.status in ("queued", "rendering"):
                    item.status = "cancelled"
                    item.error = None
                    item.progress = 0.0

    def to_dict(self) -> dict:
        with self.lock:
            items = [item.to_dict(self) for item in self.items]
            active = next((item for item in self.items if item.status == "rendering"), None)
            done = sum(1 for item in self.items if item.status == "done")
            failed = sum(1 for item in self.items if item.status == "error")
            cancelled = sum(1 for item in self.items if item.status == "cancelled")
            queued = sum(1 for item in self.items if item.status == "queued")
            acc = 0.0
            for item in self.items:
                if item.status in ("done", "error"):
                    acc += 1.0
                elif item.status == "rendering":
                    acc += item.progress
            total = len(self.items)
            current = None
            if active is not None:
                current = {
                    "index": active.index,
                    "theme": active.theme,
                    "layout": active.layout,
                    "progress": round(active.progress, 4),
                    "frames": active.frames,
                    "totalFrames": active.total_frames,
                }
            return {
                "id": self.id,
                "status": self.status,
                "createdAt": self.created_at,
                "startedAt": self.started_at,
                "finishedAt": self.finished_at,
                "total": total,
                "done": done,
                "failed": failed,
                "cancelled": cancelled,
                "queued": queued,
                "progress": round(acc / total, 4) if total else 0.0,
                "current": current,
                "items": items,
                "error": self.error,
                "archive": f"/api/jobs/{self.id}/archive" if done > 0 else None,
            }


class JobManager:
    def __init__(self):
        self.jobs: dict[str, Job] = {}
        self.order: list[str] = []
        self.lock = threading.Lock()
        self.q: queue.Queue[str] = queue.Queue()
        self.worker = threading.Thread(target=self._worker_loop, name="texttome-render", daemon=True)
        self.worker.start()

    def submit(self, config: dict, variants: list[dict]) -> Job:
        job_id = uuid.uuid4().hex[:10]
        job = Job(job_id, config, variants)
        with self.lock:
            self.jobs[job_id] = job
            self.order.append(job_id)
        self.q.put(job_id)
        log(f"job {job_id} queued: {len(job.items)} variant(s)")
        return job

    def get(self, job_id: str) -> Job | None:
        with self.lock:
            return self.jobs.get(job_id)

    def list(self) -> list[Job]:
        with self.lock:
            ids = list(reversed(self.order))
            return [self.jobs[jid] for jid in ids if jid in self.jobs]

    def cancel(self, job_id: str) -> Job | None:
        job = self.get(job_id)
        if job:
            job.cancel_event.set()
        return job

    def _worker_loop(self) -> None:
        while True:
            job_id = self.q.get()
            job = self.get(job_id)
            if job is not None:
                try:
                    self._run_job(job)
                except Exception:
                    traceback.print_exc()
                    with job.lock:
                        job.error = "Internal render error"
                        job.status = "error"
                        job.finished_at = _now()
            self.q.task_done()

    def _run_job(self, job: Job) -> None:
        with job.lock:
            if job.cancel_event.is_set():
                job.status = "cancelled"
                job.finished_at = _now()
                job.mark_cancelled_remaining()
                write_manifest(job)
                return
            job.status = "rendering"
            job.started_at = _now()
            job.error = None

        chrome = None
        fatal: str | None = None
        try:
            chrome_bin = find_chrome()
            ffmpeg_bin = find_ffmpeg()
            encoder = detect_video_encoder(ffmpeg_bin) if ffmpeg_bin else None
            if not chrome_bin or not ffmpeg_bin or not encoder:
                missing = []
                if not chrome_bin:
                    missing.append("Chrome/Chromium")
                if not ffmpeg_bin:
                    missing.append("ffmpeg")
                elif not encoder:
                    missing.append("H.264 encoder (libx264 or libopenh264)")
                raise RenderError("Missing required tools: " + ", ".join(missing))
            chrome = Chrome(chrome_bin)
            for item in job.items:
                if job.cancel_event.is_set():
                    break
                if item.status != "queued":
                    continue
                with job.lock:
                    item.status = "rendering"
                    item.progress = 0.0
                    item.frames = 0
                    item.error = None
                try:
                    self._render_item(job, chrome, ffmpeg_bin, item)
                    with job.lock:
                        item.status = "done"
                        item.progress = 1.0
                        item.error = None
                    log(f"job {job.id}: {item.base_name} done in {item.duration:.2f}s")
                except RenderCancelled:
                    with job.lock:
                        item.status = "cancelled"
                        item.progress = 0.0
                        item.error = None
                    break
                except Exception as exc:
                    message = _short_error(exc)
                    log(f"job {job.id}: {item.base_name} failed: {message}")
                    if VERBOSE:
                        traceback.print_exc()
                    with job.lock:
                        item.status = "error"
                        item.error = message
                        item.progress = 0.0
        except Exception as exc:
            fatal = _short_error(exc)
            log(f"job {job.id}: fatal: {fatal}")
            if VERBOSE:
                traceback.print_exc()
            with job.lock:
                for item in job.items:
                    if item.status in ("queued", "rendering"):
                        item.status = "error"
                        item.error = fatal
                        item.progress = 0.0
        finally:
            if chrome is not None:
                chrome.close()
            with job.lock:
                cancelled_flag = job.cancel_event.is_set()
                for item in job.items:
                    if item.status in ("queued", "rendering"):
                        if cancelled_flag:
                            item.status = "cancelled"
                            item.error = None
                        elif fatal:
                            item.status = "error"
                            item.error = fatal
                        else:
                            item.status = "error"
                            item.error = "Render did not finish"
                        item.progress = 0.0
                failed_items = [item for item in job.items if item.status == "error"]
                done_items = [item for item in job.items if item.status == "done"]
                if cancelled_flag:
                    job.status = "cancelled"
                    job.error = None
                elif failed_items:
                    job.status = "error"
                    if fatal:
                        job.error = fatal
                    elif len(failed_items) == len(job.items):
                        job.error = failed_items[0].error or "Render failed"
                    else:
                        job.error = f"{len(failed_items)} of {len(job.items)} clips failed"
                else:
                    job.status = "done"
                    job.error = None
                job.finished_at = _now()
                if done_items:
                    log(f"job {job.id} finished: {len(done_items)}/{len(job.items)} clip(s)")
            write_manifest(job)

    def _render_item(self, job: Job, chrome: Chrome, ffmpeg_bin: str, item: JobItem) -> None:
        config = dict(job.config)
        config["theme"] = item.theme
        config["layout"] = item.layout
        video_path = job.dir / (item.base_name + ".mp4")
        poster_path = job.dir / (item.base_name + ".jpg")
        part_path = job.dir / (item.base_name + ".part.mp4")
        page = None
        proc: subprocess.Popen | None = None
        err_file = tempfile.TemporaryFile(mode="w+b")
        finished_video = False
        try:
            page = chrome.new_page(item.width, item.height, SERVER_URL + "/render.html")
            session = page["sessionId"]
            chrome.evaluate(session, "document.fonts.ready.then(function(){ return true; })", await_promise=True)
            config_js = json.dumps(config, ensure_ascii=True, separators=(",", ":"))
            expression = (
                "(() => {"
                "  var info = ChatScene.mount(document.getElementById('scene-root'), " + config_js + ");"
                "  return { duration: info.duration, hold: info.hold, width: info.width, height: info.height };"
                "})()"
            )
            info = chrome.evaluate(session, expression)
            if not isinstance(info, dict):
                raise RenderError("The scene did not return timeline information")
            duration = float(info.get("duration") or 0.0)
            if not math.isfinite(duration) or duration <= 0:
                raise RenderError("The scene has an empty timeline")
            total_frames = max(1, int(math.ceil(duration * FPS - 1e-9)))
            with job.lock:
                item.duration = round(duration, 3)
                item.total_frames = total_frames
                item.frames = 0
                item.progress = 0.0

            dims_raw = chrome.evaluate(session, "JSON.stringify({ w: innerWidth, h: innerHeight })")
            try:
                dims = json.loads(dims_raw) if isinstance(dims_raw, str) else None
            except Exception:
                dims = None
            if not dims or int(dims.get("w", 0)) != item.width or int(dims.get("h", 0)) != item.height:
                raise RenderError(f"Unexpected viewport size: {dims_raw!r}; expected {item.width}x{item.height}")

            ffmpeg_args = build_ffmpeg_command(ffmpeg_bin, part_path)
            proc = subprocess.Popen(ffmpeg_args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err_file)

            for index in range(total_frames):
                if job.cancel_event.is_set():
                    raise RenderCancelled()
                t = index / FPS
                chrome.evaluate(session, "window.ChatScene.seek(" + repr(t) + ")")
                jpeg = chrome.screenshot(session, quality=92)
                try:
                    assert proc.stdin is not None
                    proc.stdin.write(jpeg)
                except (BrokenPipeError, OSError):
                    proc.wait()
                    raise RenderError("ffmpeg stopped while encoding. " + _tail_file(err_file))
                if index % 3 == 0 or index == total_frames - 1:
                    with job.lock:
                        item.frames = index + 1
                        item.progress = round(0.97 * (index + 1) / total_frames, 4)

            if job.cancel_event.is_set():
                raise RenderCancelled()
            assert proc.stdin is not None
            try:
                proc.stdin.close()
            except Exception:
                pass
            return_code = proc.wait()
            if job.cancel_event.is_set():
                raise RenderCancelled()
            if return_code != 0:
                detail = _tail_file(err_file)
                raise RenderError("ffmpeg failed. " + detail if detail else "ffmpeg failed")

            chrome.evaluate(session, "window.ChatScene.seek(" + repr(duration) + ")")
            poster_bytes = chrome.screenshot(session, quality=88)
            poster_tmp = job.dir / (item.base_name + ".part.jpg")
            poster_tmp.write_bytes(poster_bytes)
            os.replace(part_path, video_path)
            os.replace(poster_tmp, poster_path)
            finished_video = True
            with job.lock:
                item.video_name = video_path.name
                item.poster_name = poster_path.name
                item.size = video_path.stat().st_size
                item.frames = total_frames
                item.progress = 1.0
        finally:
            if proc is not None:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                except Exception:
                    pass
                if proc.poll() is None:
                    try:
                        proc.terminate()
                        proc.wait(timeout=5)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass
            try:
                err_file.close()
            except Exception:
                pass
            if page is not None:
                chrome.close_page(page)
            if not finished_video:
                # Clean up any partial artifacts. The final names are included
                # because an error between the two os.replace() calls leaves a
                # finished .mp4/.jpg on disk even though the item did not complete.
                for candidate in (
                    part_path,
                    job.dir / (item.base_name + ".part.jpg"),
                    video_path,
                    poster_path,
                ):
                    try:
                        candidate.unlink()
                    except FileNotFoundError:
                        pass
                    except Exception:
                        pass


def _tail_file(file_obj, limit: int = 1000) -> str:
    try:
        file_obj.flush()
        file_obj.seek(0)
        data = file_obj.read()
        if isinstance(data, bytes):
            data = data.decode("utf-8", errors="replace")
        return " ".join(str(data).split())[-limit:]
    except Exception:
        return ""


def write_manifest(job: Job) -> None:
    """Write a small human-readable manifest in the output folder."""
    try:
        data = job.to_dict()
        data["config"] = job.config
        target = job.dir / "job.json"
        tmp = job.dir / "job.json.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, target)
    except Exception:
        pass


def ensure_archive(job: Job) -> Path:
    with job.zip_lock:
        done_items = [item for item in job.items if item.status == "done" and item.video_name]
        if not done_items:
            raise RenderError("There are no finished clips to archive")
        archive = job.zip_path
        if archive.exists() and archive.stat().st_size > 0:
            return archive
        tmp = job.dir / f"texttome_{job.id}.part.zip"
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED) as bundle:
            for item in done_items:
                video = job.dir / item.video_name
                if video.exists():
                    bundle.write(video, arcname=item.video_name)
                if item.poster_name:
                    poster = job.dir / item.poster_name
                    if poster.exists():
                        bundle.write(poster, arcname=item.poster_name)
            manifest = job.dir / "job.json"
            if manifest.exists():
                bundle.write(manifest, arcname="job.json")
        os.replace(tmp, archive)
        return archive


JOB_MANAGER = JobManager()


# ---------------------------------------------------------------------------
# HTTP layer
# ---------------------------------------------------------------------------


class AppHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _safe_file(base: Path, relative: str) -> Path | None:
    try:
        candidate = (base / relative).resolve()
        base_resolved = base.resolve()
        if not candidate.is_relative_to(base_resolved):
            return None
        if not candidate.is_file():
            return None
        return candidate
    except Exception:
        return None


def _parse_range(header: str | None, size: int) -> tuple[int, int] | None:
    if not header or not header.startswith("bytes=") or size <= 0:
        return None
    spec = header[6:].split(",", 1)[0].strip()
    if "-" not in spec:
        return None
    start_s, end_s = spec.split("-", 1)
    try:
        if start_s == "":
            length = int(end_s)
            if length <= 0:
                return None
            start = max(0, size - length)
            end = size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else size - 1
    except ValueError:
        return None
    if start < 0 or start >= size or end < start:
        return None
    end = min(end, size - 1)
    return start, end


class Handler(BaseHTTPRequestHandler):
    server_version = f"TextToMe/{VERSION}"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if VERBOSE:
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # --- helpers ---------------------------------------------------------

    def _send(self, status: int, body: bytes = b"", content_type: str = "application/octet-stream",
              extra_headers: dict | None = None, head_only: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if body and not head_only:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _json(self, status: int, payload, head_only: bool = False) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"}, head_only)

    def _error(self, status: int, code: str, message: str, details: dict | None = None) -> None:
        self._json(status, {"error": {"code": code, "message": message, "details": details or {}}})

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._error(400, "bad_request", "Invalid Content-Length")
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._error(413, "too_large", "Request body is too large")
            return None
        raw = self.rfile.read(length) if length else b"{}"
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception as exc:
            self._error(400, "bad_request", f"Invalid JSON: {exc}")
            return None

    def _serve_file(self, path: Path, head_only: bool = False, download_name: str | None = None,
                    cache: str = "no-store") -> None:
        try:
            size = path.stat().st_size
        except OSError:
            self._error(404, "not_found", "File not found")
            return
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix.lower() == ".mp4":
            mime = "video/mp4"
        elif path.suffix.lower() == ".webm":
            mime = "video/webm"
        elif path.suffix.lower() == ".js":
            mime = "text/javascript; charset=utf-8"
        elif path.suffix.lower() in (".html", ".htm"):
            mime = "text/html; charset=utf-8"
        elif path.suffix.lower() == ".css":
            mime = "text/css; charset=utf-8"
        elif path.suffix.lower() == ".svg":
            mime = "image/svg+xml"
        range_header = self.headers.get("Range") if mime.startswith("video/") else None
        byte_range = _parse_range(range_header, size)
        extra = {"Accept-Ranges": "bytes", "Cache-Control": cache}
        if download_name:
            safe = download_name.replace('"', "")
            extra["Content-Disposition"] = f'attachment; filename="{safe}"'
        if byte_range is not None:
            start, end = byte_range
            data_len = end - start + 1
            self.send_response(206)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(data_len))
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            for key, value in extra.items():
                self.send_header(key, value)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if not head_only:
                try:
                    with path.open("rb") as handle:
                        handle.seek(start)
                        remaining = data_len
                        while remaining > 0:
                            chunk = handle.read(min(262144, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            return
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        for key, value in extra.items():
            self.send_header(key, value)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if head_only:
            return
        try:
            with path.open("rb") as handle:
                shutil.copyfileobj(handle, self.wfile, 262144)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            pass

    # --- GET -------------------------------------------------------------

    def do_GET(self):
        self._handle_get(head_only=False)

    def do_HEAD(self):
        self._handle_get(head_only=True)

    def _handle_get(self, head_only: bool) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        query = parse_qs(parsed.query)
        try:
            if path == "/":
                self._serve_file(STATIC_DIR / "index.html", head_only)
                return
            if path == "/index.html":
                self._serve_file(STATIC_DIR / "index.html", head_only)
                return
            if path == "/render.html":
                self._serve_file(STATIC_DIR / "render.html", head_only)
                return
            if path == "/favicon.ico":
                icon = STATIC_DIR / "favicon.svg"
                if icon.exists():
                    self._serve_file(icon, head_only, cache="public, max-age=3600")
                else:
                    self._error(404, "not_found", "Not found")
                return
            if path == "/api/health":
                self._json(200, health_payload(), head_only)
                return
            if path == "/api/jobs":
                jobs = [job.to_dict() for job in JOB_MANAGER.list()]
                self._json(200, {"jobs": jobs}, head_only)
                return
            if path.startswith("/api/jobs/"):
                rest = path[len("/api/jobs/"):].strip("/")
                if "/" in rest:
                    job_id, action = rest.split("/", 1)
                    job = JOB_MANAGER.get(job_id)
                    if not job:
                        self._error(404, "not_found", "Job not found")
                        return
                    if action == "archive":
                        try:
                            archive = ensure_archive(job)
                        except Exception as exc:
                            self._error(409, "not_ready", _short_error(exc))
                            return
                        self._serve_file(archive, head_only, download_name=f"texttome_{job.id}.zip", cache="no-store")
                        return
                    self._error(404, "not_found", "Not found")
                    return
                if rest:
                    job = JOB_MANAGER.get(rest)
                    if job:
                        self._json(200, job.to_dict(), head_only)
                    else:
                        self._error(404, "not_found", "Job not found")
                    return
            if path.startswith("/static/"):
                relative = path[len("/static/"):]
                target = _safe_file(STATIC_DIR, relative)
                if not target:
                    self._error(404, "not_found", "File not found")
                    return
                cache = "no-cache" if target.suffix.lower() in (".html", ".css", ".js") else "public, max-age=3600"
                self._serve_file(target, head_only, cache=cache)
                return
            if path.startswith("/outputs/"):
                relative = path[len("/outputs/"):]
                target = _safe_file(OUTPUT_DIR, relative)
                if not target:
                    self._error(404, "not_found", "File not found")
                    return
                download_name = None
                if query.get("download") == ["1"]:
                    download_name = target.name
                self._serve_file(target, head_only, download_name=download_name, cache="public, max-age=3600")
                return
            self._error(404, "not_found", "Not found")
        except Exception as exc:
            if VERBOSE:
                traceback.print_exc()
            self._error(500, "internal", _short_error(exc))

    # --- POST ------------------------------------------------------------

    def do_POST(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        try:
            if path == "/api/render":
                self._handle_render()
                return
            if path.startswith("/api/jobs/") and path.endswith("/cancel"):
                job_id = path[len("/api/jobs/"):-len("/cancel")].strip("/")
                job = JOB_MANAGER.cancel(job_id)
                if not job:
                    self._error(404, "not_found", "Job not found")
                    return
                self._json(200, job.to_dict())
                return
            self._error(404, "not_found", "Not found")
        except Exception as exc:
            if VERBOSE:
                traceback.print_exc()
            self._error(500, "internal", _short_error(exc))

    def _handle_render(self) -> None:
        payload = self._read_json()
        if payload is None:
            return
        health = health_payload()
        if not health["ok"]:
            self._error(503, "missing_tools", "Chrome/Chromium and ffmpeg are required for rendering",
                        {"missing": health["missing"]})
            return
        try:
            config = validate_config(payload.get("config"))
            variants = validate_variants(payload.get("variants"))
        except ValidationError as exc:
            self._error(400, "validation", exc.message, exc.details)
            return
        job = JOB_MANAGER.submit(config, variants)
        self._json(200, job.to_dict())


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def set_server_url(port: int, host: str = "127.0.0.1") -> str:
    global SERVER_URL
    connect_host = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    SERVER_URL = f"http://{connect_host}:{port}"
    return SERVER_URL


def _browser_opener(url: str) -> None:
    def open_later():
        time.sleep(0.6)
        try:
            webbrowser.open(url, new=2)
        except Exception:
            pass
    threading.Thread(target=open_later, name="texttome-open", daemon=True).start()


def main(argv: list[str] | None = None) -> int:
    global VERBOSE
    parser = argparse.ArgumentParser(description="TextToMe — chat video studio")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("TEXTTOME_PORT", "8765")), help="port (default: 8765)")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser automatically")
    parser.add_argument("--verbose", action="store_true", help="verbose request and renderer logs")
    args = parser.parse_args(argv)
    VERBOSE = args.verbose

    url = set_server_url(args.port, args.host)
    health = health_payload()
    try:
        server = AppHTTPServer((args.host, args.port), Handler)
    except OSError as exc:
        print(f"Не удалось запустить сервер на {args.host}:{args.port}: {exc}", file=sys.stderr)
        print("Возможно, порт уже занят. Попробуйте: TEXTTOME_PORT=8766 ./start.sh", file=sys.stderr)
        return 1

    print("")
    print("  TextToMe — студия чат-видео")
    print(f"  Откройте в браузере: {url}")
    print(f"  Папка с готовыми видео: {display_path(OUTPUT_DIR)}")
    if health["ok"]:
        print(f"  Chrome: {health['chrome']}")
        print(f"  ffmpeg: {health['ffmpeg']}")
    else:
        print("  Внимание: не найдены компоненты для рендера:")
        if "chrome" in health["missing"]:
            print("    - Google Chrome / Chromium (или задайте TEXTTOME_CHROME=/path/to/chrome)")
        if "ffmpeg" in health["missing"]:
            print("    - ffmpeg (sudo dnf install ffmpeg)")
        print("  Редактор и предпросмотр будут работать, но видео не соберётся.")
    print("  Остановить сервер: Ctrl+C")
    print("", flush=True)

    if not args.no_open:
        _browser_opener(url)
    try:
        server.serve_forever(poll_interval=0.3)
    except KeyboardInterrupt:
        print("\nОстанавливаю TextToMe…")
    finally:
        server.shutdown()
        server.server_close()
        _shutdown_chromes()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
