"""
X4 cockpit helper - a small HTTP service on the PC for the tablet/phone cockpit pages.

The X4 telemetry server (port 8080) can only press keys. This helper adds what it cannot do:
  GET /health             -> {"ok", "beep", "throttle_ready", "throttle_active", "version", "helper" (= version),
                              "skin" (skin.py VERSION)}
  GET /beep               -> 204 at once; plays a short soft UI blip on the PC speakers (async)
  GET /key?name=pause     -> 204; one key press with SendInput by virtual-key code (only while X4.exe is the
                             foreground window, else 409). For keys the telemetry server cannot inject:
                             X4 ignores its Pause key (scan code), a VK_PAUSE press works (measured 2026-12-03).
  GET /throttle?v=<-1..1> -> 204; sets the LEFT STICK Y axis of a virtual Xbox 360 controller
                             (+1 = stick fully up, -1 = fully down, 0 = centre). v is clamped.
  GET /throttle/release   -> 204; destroys the virtual controller (unplugs it)
  GET /layout?device=tablet|phone -> {"device", "config" (null = none saved: the page uses catalog defaults), "saved_at"}
  PUT /layout?device=tablet|phone -> body {"config": {...}} (+ for the tablet "layout": the complete generated
                             layout.json, written to <www>/cockpits/custom/layout.json). Size-capped, validated,
                             atomic writes, one rolling backup each (state/layouts/<device>.json.bak, layout.json.bak).
Every response carries Access-Control-Allow-Origin: *, OPTIONS is answered (CORS preflight).

The virtual controller is created LAZILY on the first /throttle call, never at startup: a new controller
can change X4's joystick slot order, so it should only appear when the user actually uses the throttle.

The blip is synthesised at startup (pure math, no game files): sine 1.9 kHz gliding to 1.3 kHz over 50 ms,
70 ms total, 4 ms attack, exponential decay, about -16 dBFS peak.

Run:  .venv\\Scripts\\python.exe helper.py [--host 0.0.0.0] [--port 8790] [--log logs\\helper.log]
      (normally started detached by start_helper.ps1)
"""
from __future__ import annotations

import sys as _sys
from pathlib import Path as _Path

# started with the base interpreter (see start_helper.ps1 - firewall path) -> use the venv's packages
_sp = _Path(__file__).resolve().parent / ".venv" / "Lib" / "site-packages"
if _sp.is_dir() and str(_sp) not in _sys.path:
    _sys.path.insert(0, str(_sp))

import argparse
import gc
import importlib.util
import json
import logging
import logging.handlers
import math
import os
import re
import shutil
import socket
import struct
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

try:
    import winsound
except ImportError:  # not Windows
    winsound = None

import skin as skinmod  # GET/PUT /skin, GET /skin/events, game pipe x4_skin (skin.py, same folder)

VERSION = "1.1.0"
HERE = Path(__file__).resolve().parent
log = logging.getLogger("x4cockpit_helper")


# ---------------------------------------------------------------- sound
def write_blip(path: Path, rate: int = 44100) -> None:
    """Soft electronic UI blip: 1.9 kHz -> 1.3 kHz exponential glide over 50 ms, 70 ms total."""
    total, glide, attack, tau, fade = 0.070, 0.050, 0.004, 0.016, 0.006
    f0, f1, peak = 1900.0, 1300.0, 0.16
    n = int(total * rate)
    phase, frames = 0.0, bytearray()
    for i in range(n):
        t = i / rate
        f = f0 * (f1 / f0) ** (min(t, glide) / glide)
        phase += 2.0 * math.pi * f / rate
        if t < attack:
            env = 0.5 - 0.5 * math.cos(math.pi * t / attack)        # smooth 4 ms rise
        else:
            env = math.exp(-(t - attack) / tau)                       # exponential decay
        if t > total - fade:                                          # last few ms -> exactly zero, no click
            env *= 0.5 + 0.5 * math.cos(math.pi * (t - (total - fade)) / fade)
        frames += struct.pack("<h", int(round(peak * env * math.sin(phase) * 32767)))
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(bytes(frames))
    tmp.replace(path)


def prepare_sound(src: Path, dst: Path, gain: float) -> bool:
    """Copy a 16-bit PCM WAV with trailing silence trimmed and the volume scaled (gain 0..1)."""
    import array
    with wave.open(str(src), "rb") as w:
        if w.getsampwidth() != 2:
            return False
        params = w.getparams()
        frames = array.array("h", w.readframes(w.getnframes()))
    ch = params.nchannels
    end = len(frames)
    while end > ch and max(abs(s) for s in frames[end - ch:end]) < 300:   # ~ -40 dBFS tail
        end -= ch
    end = min(len(frames), end + int(0.02 * params.framerate) * ch)          # keep a 20 ms fade-out tail
    out = array.array("h", (int(max(-32768, min(32767, s * gain))) for s in frames[:end]))
    dst.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dst), "wb") as o:
        o.setnchannels(ch)
        o.setsampwidth(2)
        o.setframerate(params.framerate)
        o.writeframes(out.tobytes())
    return True


class Beeper:
    """Plays the selected button sound. Choices: "blip" (synthesised, always there) or any WAV in
    state/x4sounds/ (sounds extracted from the user's own X4 install - game data, local only, never shipped).
    The selection and volume live in state/sound.json: {"sound": "<name>", "gain": 0.7}."""

    def __init__(self, wav: Path):
        self.wav = wav                                   # synthesised blip
        self.state = wav.parent
        self.cfg_path = self.state / "sound.json"
        self.src_dir = self.state / "x4sounds"
        self.play_dir = self.state / "x4sounds_play"
        self.ok = False
        self.sound = "blip"
        self.gain = 0.7
        try:
            write_blip(wav)
            self.ok = winsound is not None and wav.is_file()
        except Exception:
            log.exception("could not create %s", wav)
        try:
            cfg = json.loads(self.cfg_path.read_text(encoding="utf-8"))
            self.sound = str(cfg.get("sound", self.sound))
            self.gain = float(cfg.get("gain", self.gain))
        except FileNotFoundError:
            pass
        except Exception as e:
            log.warning("bad %s: %s", self.cfg_path, e)
        self._prepared = {}

    def choices(self) -> list:
        names = sorted(p.stem for p in self.src_dir.glob("*.wav")) if self.src_dir.is_dir() else []
        return ["blip"] + names

    def _file(self, name: str) -> Path:
        if name == "blip" or name not in self.choices():
            return self.wav
        key = (name, self.gain)
        if key not in self._prepared:
            dst = self.play_dir / f"{name}.wav"
            try:
                ok = prepare_sound(self.src_dir / f"{name}.wav", dst, self.gain)
            except Exception as e:
                log.warning("cannot prepare %s: %s", name, e)
                ok = False
            self._prepared[key] = dst if ok else self.src_dir / f"{name}.wav"
        return self._prepared[key]

    def select(self, name: str) -> bool:
        if name not in self.choices():
            return False
        self.sound = name
        tmp = self.cfg_path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"sound": self.sound, "gain": self.gain}), encoding="utf-8")
        tmp.replace(self.cfg_path)
        log.info("button sound set to %s", name)
        return True

    def play(self, name: str = "") -> None:
        if not self.ok:
            return
        try:
            # SND_ASYNC returns at once; a new press simply cuts the previous sound.
            f = self._file(name or self.sound)
            winsound.PlaySound(str(f), winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
        except Exception as e:
            log.warning("beep failed: %s", e)


# ---------------------------------------------------------------- mouse wheel (throttle steps)
class Wheel:
    """Sends mouse-wheel notches with SendInput - X4 changes the speed setting by one step per notch.
    Only when X4.exe owns the foreground window (otherwise the wheel would scroll another program).
    No new device: nothing that could change the game's controller list."""

    def __init__(self):
        import ctypes
        from ctypes import wintypes
        self.ct, self.wt = ctypes, wintypes
        self.user32 = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.lock = threading.Lock()

        class MOUSEINPUT(ctypes.Structure):
            _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                        ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD),
                        ("dwExtraInfo", ctypes.c_size_t)]

        class INPUT(ctypes.Structure):
            class _U(ctypes.Union):
                _fields_ = [("mi", MOUSEINPUT), ("pad", ctypes.c_byte * 32)]
            _anonymous_ = ("u",)
            _fields_ = [("type", wintypes.DWORD), ("u", _U)]

        class KEYBDINPUT(ctypes.Structure):
            _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                        ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]

        self.MOUSEINPUT, self.INPUT, self.KEYBDINPUT = MOUSEINPUT, INPUT, KEYBDINPUT

    def foreground_is_x4(self) -> bool:
        ct, wt = self.ct, self.wt
        hwnd = self.user32.GetForegroundWindow()
        if not hwnd:
            return False
        pid = wt.DWORD()
        self.user32.GetWindowThreadProcessId(hwnd, ct.byref(pid))
        h = self.kernel32.OpenProcess(0x1000, False, pid.value)   # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            buf = ct.create_unicode_buffer(1024)
            size = wt.DWORD(len(buf))
            if not self.kernel32.QueryFullProcessImageNameW(h, 0, buf, ct.byref(size)):
                return False
            return buf.value.lower().endswith("\\x4.exe")
        finally:
            self.kernel32.CloseHandle(h)

    # X4 handles the wheel once per rendered frame: all notches that arrive within one frame are applied as
    # count x (the step of the speed setting at the start of that frame). Measured 2026-11-23 at ~28 fps:
    # 12 ms spacing gave frame-dependent, non-repeatable results; notches spaced by more than a frame behave
    # exactly like single notches. So notches are spaced `gap` seconds apart - also across requests.
    DEFAULT_GAP = 0.08
    last_notch_at = 0.0

    def send(self, notches: int, gap: float | None = None) -> bool:
        """+ = wheel up (faster), - = wheel down. One event per notch, `gap` s apart (min. across requests too)."""
        gap = self.DEFAULT_GAP if gap is None else max(0.005, min(1.0, gap))
        if notches == 0:
            return True
        if not self.foreground_is_x4():
            return False
        ct = self.ct
        step = 120 if notches > 0 else -120
        with self.lock:
            for _ in range(min(abs(notches), 200)):
                inp = self.INPUT(type=0)                                    # INPUT_MOUSE
                inp.mi = self.MOUSEINPUT(0, 0, ct.c_ulong(step & 0xFFFFFFFF).value, 0x0800, 0, 0)  # MOUSEEVENTF_WHEEL
                wait = gap - (time.monotonic() - self.last_notch_at)
                if wait > 0:
                    time.sleep(wait)
                self.user32.SendInput(1, ct.byref(inp), ct.sizeof(self.INPUT))
                self.last_notch_at = time.monotonic()
        return True


# keys /key may press: name -> virtual-key code (a whitelist - nothing else can be injected)
KEYS = {"pause": 0x13}   # VK_PAUSE


def press_key(wheel: "Wheel", vk: int) -> bool:
    """One key press (down + up) by virtual-key code with SendInput, only while X4.exe is the foreground window.
    VK only, no scan code: X4 reacted to this for Pause (2026-12-03), not to the telemetry server's scan-code press."""
    if not wheel.foreground_is_x4():
        return False
    ct = wheel.ct
    seq = (wheel.INPUT * 2)()
    for i, flags in enumerate((0, 0x0002)):                          # 0 = down, KEYEVENTF_KEYUP
        seq[i].type = 1                                              # INPUT_KEYBOARD
        ct.memmove(ct.addressof(seq[i]) + wheel.INPUT.u.offset,
                   ct.byref(wheel.KEYBDINPUT(vk, 0, flags, 0, 0)), ct.sizeof(wheel.KEYBDINPUT))
    with wheel.lock:
        return wheel.user32.SendInput(2, seq, ct.sizeof(wheel.INPUT)) == 2


# ---------------------------------------------------------------- throttle (virtual Xbox 360 pad)
class Throttle:
    """Left stick Y of a vgamepad VX360Gamepad. Created on first use, destroyed by release()."""

    def __init__(self):
        self.lock = threading.Lock()
        self.pad = None
        self.last = None  # last int16 value sent
        # find_spec only locates the package; it does not import it (importing connects to the ViGEm bus).
        self.ready = importlib.util.find_spec("vgamepad") is not None

    @property
    def active(self) -> bool:
        return self.pad is not None

    def set(self, v: float) -> None:
        y = int(round(max(-1.0, min(1.0, v)) * 32767))
        with self.lock:
            if self.pad is None:
                import vgamepad  # lazy: loads ViGEmClient.dll and connects to the bus only now

                self.pad = vgamepad.VX360Gamepad()
                self.last = None
                log.info("virtual Xbox 360 controller created (first /throttle)")
            if y == self.last:
                return  # nothing changed - skip the driver call
            self.pad.left_joystick(x_value=0, y_value=y)
            self.pad.update()
            self.last = y

    def release(self) -> bool:
        with self.lock:
            if self.pad is None:
                return False
            try:
                self.pad.reset()
                self.pad.update()
            except Exception:
                pass
            self.pad = None  # VX360Gamepad.__del__ removes and frees the ViGEm target
            self.last = None
            gc.collect()
            log.info("virtual Xbox 360 controller released")
            return True


# ---------------------------------------------------------------- layouts (on-device layout editor)
class LayoutError(ValueError):
    pass


class Layouts:
    """Button layouts of the tablet cockpit and the phone page, one per device TYPE (every tablet shares the tablet
    layout, every phone the phone layout). The editor runs in the browser; the helper only stores, validates and
    (tablet) writes the generated layout.json of the custom cockpit into the telemetry server's www folder."""

    DEVICES = ("tablet", "phone")
    MAX_BODY = 512 * 1024
    ID_RE = re.compile(r"^[a-z0-9_]{1,40}$")
    ELEMENT_TYPES = {"button", "toggle", "lamp", "mfdbutton", "frame", "plate", "text", "caption", "gauge",
                     "symbol", "image", "group", "line", "html", "mfd", "knob"}
    REQUIRED_IDS = ("script_init", "mfd1", "mfd_target", "mfd3", "gl_l", "gl_c", "gl_r")
    # event handlers the generator itself writes (page dots, block expand); every other handler in a new layout must
    # already exist in the layout.json on disk - a PUT can never bring new script into the cockpit
    GEN_HANDLERS = {"window.ckPage&&window.ckPage('%s')" % b for b in "lcr"} | {
        "var c=document.body.classList;c.remove(%s,'ckmax-1','ckmax-2','ckmax-3');c.add('bxp-%s')" % (o, b)
        for b, o in (("l", "'bxp-c','bxp-r'"), ("c", "'bxp-l','bxp-r'"), ("r", "'bxp-l','bxp-c'"))}
    HANDLER_RE = re.compile(r"""\son([a-z]+)\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)""", re.I)
    BAD_HTML = re.compile(r"<\s*(script|iframe|object|embed|link|meta|base|form|frame)\b|javascript:|srcdoc|\bsrc\s*=\s*[\"'](?!data:,[\"'])", re.I)

    def __init__(self, state_dir: Path, www: Path | None):
        self.dir = state_dir / "layouts"
        self.www = www
        self.lock = threading.Lock()

    @property
    def layout_path(self) -> Path | None:
        return self.www / "cockpits" / "custom" / "layout.json" if self.www else None

    def get(self, device: str) -> dict:
        p = self.dir / f"{device}.json"
        try:
            cfg = json.loads(p.read_text(encoding="utf-8"))
            return {"device": device, "config": cfg, "saved_at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(p.stat().st_mtime))}
        except FileNotFoundError:
            return {"device": device, "config": None, "saved_at": None}

    @staticmethod
    def _write(path: Path, data: str, backup: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        backup.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(data, encoding="utf-8")
        json.loads(tmp.read_text(encoding="utf-8"))          # what is on disk parses
        if path.exists():
            shutil.copy2(path, backup)                       # one rolling backup
        os.replace(tmp, path)

    def _str(self, v, what, n=60):
        if not isinstance(v, str) or len(v) > n:
            raise LayoutError(f"{what}: text of at most {n} characters expected")
        return v

    def _id(self, v, what):
        if not isinstance(v, str) or not self.ID_RE.match(v):
            raise LayoutError(f"{what}: bad button id {v!r}")
        return v

    def check_config(self, device: str, cfg) -> None:
        if not isinstance(cfg, dict) or cfg.get("v") != 1 or cfg.get("device") != device:
            raise LayoutError("config: {v: 1, device: '%s', ...} expected" % device)
        if cfg.get("mode") not in ("cockpit", "map"):
            raise LayoutError("config.mode must be 'cockpit' or 'map'")
        if device == "tablet":
            blocks = cfg.get("blocks")
            if not isinstance(blocks, dict) or set(blocks) != {"l", "c", "r"}:
                raise LayoutError("config.blocks must have l, c, r")
            throttles = 0
            for b, blk in blocks.items():
                if not isinstance(blk, dict) or blk.get("kind") not in ("buttons", "throttle"):
                    raise LayoutError(f"block {b}: kind must be 'buttons' or 'throttle'")
                throttles += blk["kind"] == "throttle"
                groups = blk.get("groups")
                if not isinstance(groups, list) or not 1 <= len(groups) <= 12:
                    raise LayoutError(f"block {b}: 1..12 groups")
                for g in groups:
                    if not isinstance(g, dict):
                        raise LayoutError(f"block {b}: bad group")
                    self._str(g.get("name", ""), "group name")
                    self._str(g.get("row2", ""), "row caption")
                    cells = g.get("cells")
                    if not isinstance(cells, list) or len(cells) > 8:
                        raise LayoutError(f"block {b}: a group holds at most 8 buttons")
                    for c in cells:
                        self._id(c, f"block {b}")
            if throttles > 1:
                raise LayoutError("only one throttle module")
        else:
            groups = cfg.get("groups")
            if not isinstance(groups, list) or not 1 <= len(groups) <= 20:
                raise LayoutError("config.groups: 1..20 groups")
            for g in groups:
                if not isinstance(g, dict):
                    raise LayoutError("bad group")
                self._str(g.get("name", ""), "group name")
                items = g.get("items")
                if not isinstance(items, list) or len(items) > 40:
                    raise LayoutError("a group holds at most 40 buttons")
                for it in items:
                    if not isinstance(it, dict):
                        raise LayoutError("bad button entry")
                    self._id(it.get("id"), "phone group")
                    if "wide" in it and not isinstance(it["wide"], bool):
                        raise LayoutError("wide must be true/false")

    def _handlers(self, html: str) -> list:
        return [m.group(3) if m.group(3) is not None else m.group(4) if m.group(4) is not None else m.group(2)
                for m in self.HANDLER_RE.finditer(html)]

    def check_layout(self, layout) -> None:
        if not isinstance(layout, dict) or not isinstance(layout.get("elements"), list):
            raise LayoutError("layout: {elements: [...]} expected")
        if layout.get("canvas") != {"w": 1800, "h": 1200}:
            raise LayoutError("layout.canvas must be 1800 x 1200")
        els = layout["elements"]
        if not 1 <= len(els) <= 800:
            raise LayoutError("layout: 1..800 elements")
        allowed = set(self.GEN_HANDLERS)
        try:
            current = json.loads(self.layout_path.read_text(encoding="utf-8"))
            for e in current.get("elements", []):
                if isinstance(e, dict) and isinstance(e.get("html"), str):
                    allowed.update(self._handlers(e["html"]))
        except Exception as e:  # no current file: only the generator's own handlers
            log.warning("layout: current layout.json not readable (%s) - only generated handlers allowed", e)
        ids = set()
        for e in els:
            if not isinstance(e, dict) or not isinstance(e.get("id"), str) or not e["id"] or len(e["id"]) > 60:
                raise LayoutError("layout: every element needs an id")
            if e["id"] in ids:
                raise LayoutError(f"layout: duplicate id {e['id']}")
            ids.add(e["id"])
            if e.get("type") not in self.ELEMENT_TYPES:
                raise LayoutError(f"layout: {e['id']}: unknown type {e.get('type')!r}")
            if not all(isinstance(e.get(k), (int, float)) for k in ("x", "y")):
                raise LayoutError(f"layout: {e['id']}: x / y missing")
            if e["type"] == "html":
                html = e.get("html", "")
                if not isinstance(html, str) or len(html) > 20000:
                    raise LayoutError(f"layout: {e['id']}: bad html")
                if self.BAD_HTML.search(self.HANDLER_RE.sub(" ", html)):     # handlers are checked below
                    raise LayoutError(f"layout: {e['id']}: html contains a forbidden tag / url")
                for h in self._handlers(html):
                    if h not in allowed:
                        raise LayoutError(f"layout: {e['id']}: event handler not allowed: {h[:80]}")
        missing = [i for i in self.REQUIRED_IDS if i not in ids]
        if missing:
            raise LayoutError("layout: missing " + ", ".join(missing))

    def put(self, device: str, body: bytes) -> dict:
        if device not in self.DEVICES:
            raise LayoutError("device must be tablet or phone")
        if len(body) > self.MAX_BODY:
            raise LayoutError("body too large")
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:
            raise LayoutError("body is not JSON")
        if not isinstance(data, dict):
            raise LayoutError("body: {config: ...} expected")
        cfg = data.get("config")
        self.check_config(device, cfg)
        layout = data.get("layout")
        if device == "tablet":
            if self.layout_path is None or not self.layout_path.parent.is_dir():
                raise LayoutError("www folder of the telemetry server not found (--www / X4_TELEMETRY_WWW)")
            self.check_layout(layout)
        elif layout is not None:
            raise LayoutError("phone: no layout expected")
        with self.lock:
            if device == "tablet":
                text = json.dumps(layout, ensure_ascii=False, indent=1) + "\n"
                self._write(self.layout_path, text, self.dir / "layout.json.bak")
            self._write(self.dir / f"{device}.json", json.dumps(cfg, ensure_ascii=False, indent=1) + "\n",
                        self.dir / f"{device}.json.bak")
        log.info("layout saved: %s (%d bytes)%s", device, len(body), " + layout.json" if device == "tablet" else "")
        return self.get(device)


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep-alive: the phone may call /throttle ~20x per second
    server_version = "x4cockpit-helper/" + VERSION
    beeper: Beeper
    throttle: Throttle
    wheel: Wheel
    layouts: Layouts

    _seen = set()

    def log_message(self, fmt, *args):  # no per-request logging (would flood the log at 20 req/s) ...
        ip = self.client_address[0]
        if ip not in Handler._seen:     # ... but log the first request from every device (diagnosis)
            Handler._seen.add(ip)
            log.info("first request from %s: %s", ip, self.requestline)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Cache-Control", "no-store")

    def _empty(self, code=204):
        self.send_response(code)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._empty(204)

    def do_GET(self):
        url = urlsplit(self.path)
        route = url.path.rstrip("/") or "/"
        try:
            if route.startswith("/skin"):
                return skinmod.route(self, self.skin, "GET", route)
            if route == "/health":
                self._json({"ok": True, "beep": self.beeper.ok, "throttle_ready": self.throttle.ready,
                            "throttle_active": self.throttle.active, "version": VERSION,
                            "helper": VERSION, "skin": skinmod.VERSION})
            elif route == "/beep":
                name = (parse_qs(url.query).get("s") or [""])[0]   # ?s=<name>: preview another sound
                self._empty(204)       # answer first ...
                self.beeper.play(name) # ... then start the (async) sound
            elif route == "/sounds":
                self._json({"current": self.beeper.sound, "gain": self.beeper.gain, "choices": self.beeper.choices()})
            elif route == "/sound":
                name = (parse_qs(url.query).get("set") or [""])[0]
                if not self.beeper.select(name):
                    return self._json({"error": "unknown sound", "choices": self.beeper.choices()}, 400)
                self._json({"current": self.beeper.sound})
            elif route == "/throttle":
                raw = (parse_qs(url.query).get("v") or [""])[0]
                try:
                    v = float(raw)
                    if not math.isfinite(v):
                        raise ValueError
                except ValueError:
                    return self._json({"error": "v must be a number in -1..1"}, 400)
                if not self.throttle.ready:
                    return self._json({"error": "vgamepad not installed"}, 503)
                if (HERE / "state" / "throttle_disabled").exists():   # kill switch: never create the pad
                    return self._json({"error": "throttle disabled (state/throttle_disabled)"}, 503)
                self.throttle.set(v)
                self._empty(204)
            elif route == "/wheel":
                raw = (parse_qs(url.query).get("n") or [""])[0]
                try:
                    n = int(raw)
                except ValueError:
                    return self._json({"error": "n must be an integer (notches, + = up)"}, 400)
                gap = None
                rawgap = (parse_qs(url.query).get("gap") or [""])[0]   # optional: ms between notches
                if rawgap:
                    try:
                        gap = float(rawgap) / 1000.0
                    except ValueError:
                        return self._json({"error": "gap must be a number (ms)"}, 400)
                ok = self.wheel.send(max(-200, min(200, n)), gap)
                log.info("wheel n=%d gap=%s from %s -> %s", n, rawgap or "default", self.client_address[0], "sent" if ok else "REFUSED (X4 not foreground)")
                if not ok:
                    return self._json({"error": "X4 is not the foreground window - nothing sent"}, 409)
                self._empty(204)
            elif route == "/key":
                name = (parse_qs(url.query).get("name") or [""])[0].lower()
                if name not in KEYS:
                    return self._json({"error": "name must be one of: " + ", ".join(sorted(KEYS))}, 400)
                ok = press_key(self.wheel, KEYS[name])
                log.info("key %s from %s -> %s", name, self.client_address[0], "sent" if ok else "REFUSED (X4 not foreground)")
                if not ok:
                    return self._json({"error": "X4 is not the foreground window - nothing sent"}, 409)
                self._empty(204)
            elif route == "/layout":
                device = (parse_qs(url.query).get("device") or [""])[0]
                if device not in Layouts.DEVICES:
                    return self._json({"error": "device must be tablet or phone"}, 400)
                self._json(self.layouts.get(device))
            elif route == "/throttle/release":
                self.throttle.release()
                self._empty(204)
            else:
                self._json({"error": "not found"}, 404)
        except Exception as e:
            log.exception("error on %s", self.path)
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass


    def do_PUT(self):
        url = urlsplit(self.path)
        route = url.path.rstrip("/") or "/"
        try:
            if route.startswith("/skin"):
                return skinmod.route(self, self.skin, "PUT", route)
            if route != "/layout":
                return self._json({"error": "not found"}, 404)
            device = (parse_qs(url.query).get("device") or [""])[0]
            try:
                n = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                n = -1
            if n < 0 or n > Layouts.MAX_BODY:
                self.close_connection = True
                return self._json({"error": "body too large or no Content-Length"}, 413)
            body = self.rfile.read(n)
            try:
                res = self.layouts.put(device, body)
            except LayoutError as e:
                log.warning("layout PUT %s from %s refused: %s", device, self.client_address[0], e)
                return self._json({"error": str(e)}, 400)
            self._json(res)
        except Exception as e:
            log.exception("error on PUT %s", self.path)
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # on Windows SO_REUSEADDR would let a second instance bind the same port

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="X4 cockpit helper (beep + virtual throttle)")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8790)
    ap.add_argument("--log", default="", help="log file (rotated at 1 MB); default: stderr")
    ap.add_argument("--wav", default=str(HERE / "state" / "blip.wav"))
    ap.add_argument("--www", default=os.environ.get("X4_TELEMETRY_WWW", r"D:\X4Telemetry_Server\www"),
                    help="www folder of X4Telemetry_Server (the tablet layout editor writes cockpits/custom/layout.json there)")
    a = ap.parse_args(argv)

    fmt = logging.Formatter("%(asctime)s [%(process)d] %(levelname)s %(message)s", "%Y-%m-%d %H:%M:%S")
    if a.log:
        Path(a.log).parent.mkdir(parents=True, exist_ok=True)
        h = logging.handlers.RotatingFileHandler(a.log, maxBytes=1_000_000, backupCount=1, encoding="utf-8")
    else:
        h = logging.StreamHandler()
    h.setFormatter(fmt)
    log.addHandler(h)
    log.setLevel(logging.INFO)

    try:
        Handler.beeper = Beeper(Path(a.wav))
        Handler.wheel = Wheel()
        Handler.throttle = Throttle()
        www = Path(a.www) if a.www and Path(a.www).is_dir() else None
        Handler.layouts = Layouts(HERE / "state", www)
        Handler.skin = skinmod.Skin(HERE / "state", www)
        httpd = Server((a.host, a.port), Handler)
    except Exception:
        log.exception("startup failed")
        return 1
    log.info("helper %s listening on %s:%d (beep=%s, wav=%s, throttle_ready=%s, controller NOT created yet, www=%s)",
             VERSION, a.host, a.port, Handler.beeper.ok, a.wav, Handler.throttle.ready, Handler.layouts.www)
    Handler.skin.start_pipe()
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        Handler.skin.stop()
        Handler.throttle.release()
        httpd.server_close()
        log.info("helper stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
