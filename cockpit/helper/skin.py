"""
Skin of the cockpit web pages (tablet cockpit, phone page, admin page): one shared state, stored on the PC helper.

State (JSON, contract v1):
  {"v": 1, "accent": "blue|purple|yellow|red|green", "font": "<id from www/assets/skin/fonts.json>",
   "glow": "off|soft|strong", "corners": "square|cut|round", "panel": "solid|glass|grid",
   "density": "compact|normal|comfortable", "scale": 0.9|1.0|1.1|1.2,
   "game": {"accent": "<id>|null", "at": "<iso>|null", "connected": true|false}, "rev": <int>, "savedAt": "<iso>"}
Defaults = the look before the skin layer: blue, titillium, soft, square, solid, normal, 1.0.

Precedence: an accent reported by the GAME becomes "accent" for every surface. A save from the admin page changes only
the web surfaces; nothing is ever sent to the game because of it.

HTTP (registered in helper.py, or standalone below):
  GET /skin          -> the state
  PUT /skin          -> body: any of v (=1), accent, font, glow, corners, panel, density, scale (missing keys keep their
                        value). Unknown key / value = 400 {"error": "<reason>"}, never a silent default. rev + 1,
                        atomic write of state/skin.json, the previous file kept as skin.json.bak.
  GET /skin/events   -> Server-Sent Events: the state at once and after every change ("data: <state>", id = rev),
                        a ": hb" comment line every HEARTBEAT seconds.
Every change bumps rev and goes out over SSE. Only a change of a persisted field (the editable keys, the game's accent)
writes skin.json (+ .bak) and moves savedAt; game.connected / a repeated game report are runtime state; a PUT that
changes nothing writes nothing.

Game link: a duplex named-pipe SERVER for the SirNukes named-pipe API (X4 is the client), default name "x4_skin"
(\\\\.\\pipe\\x4_skin). Approach taken from tools/x4companion/pipe.py (overlapped handles, message mode, local clients
only, one instance always waiting, one worker thread per connection waiting on "read done" and "write queued"), written
with ctypes so the helper needs no new package. The game writes one JSON line per accent change and once after it
connects: {"t":"skin","v":1,"accent":"<id>"}. After a client connects the server writes
{"t":"hello","v":1,"accent":"<last game accent, else the current accent>"} + "\\n". No game = game.connected false (a
normal state); a malformed line is logged as an ERROR and ignored; "garbage_collected" (UI reload) ends the connection.

Standalone (staging, tests):  python skin.py --port 8796 --state <dir> [--www <www dir>] [--pipe NAME] [--no-pipe]
"""
from __future__ import annotations

import argparse
import collections
import json
import logging
import os
import shutil
import socket
import sys
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

VERSION = "1.0.0"                                 # skin.py's own number (helper GET /health "skin"; CHANGELOG.md)
log = logging.getLogger("x4cockpit_helper.skin")

ACCENTS = ("blue", "purple", "yellow", "red", "green")
OPTIONS = {
    "accent": ACCENTS,
    "glow": ("off", "soft", "strong"),
    "corners": ("square", "cut", "round"),
    "panel": ("solid", "glass", "grid"),
    "density": ("compact", "normal", "comfortable"),
}
SCALES = (0.9, 1.0, 1.1, 1.2)
DEFAULTS = {"v": 1, "accent": "blue", "font": "titillium", "glow": "soft", "corners": "square", "panel": "solid",
            "density": "normal", "scale": 1.0}
EDITABLE = ("accent", "font", "glow", "corners", "panel", "density", "scale")
SERVER_OWNED = ("game", "rev", "savedAt")
BUILTIN_FONTS = ("titillium", "system")          # used only when the registry cannot be read (logged)
FONT_REGISTRY = ("assets", "skin", "fonts.json")  # under the telemetry server's www folder
MAX_BODY = 4096
HEARTBEAT = 20.0                                  # seconds between SSE comment lines
PIPE_NAME = "x4_skin"


class SkinError(ValueError):
    """A refused PUT; the message is the reason given to the client (HTTP 400)."""


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------- validation
def _scale(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise SkinError(f"scale must be one of {', '.join(str(s) for s in SCALES)} (a number), got {v!r}")
    for s in SCALES:
        if abs(v - s) < 1e-9:
            return s
    raise SkinError(f"scale must be one of {', '.join(str(s) for s in SCALES)}, got {v!r}")


def validate_update(data, fonts) -> dict:
    """The keys of a PUT body, checked. Raises SkinError with the reason."""
    if not isinstance(data, dict):
        raise SkinError("body must be a JSON object like {\"accent\": \"purple\"}")
    out = {}
    for k, v in data.items():
        if k == "v":
            if v != 1 or isinstance(v, bool):
                raise SkinError(f"v must be 1, got {v!r}")
        elif k in SERVER_OWNED:
            raise SkinError(f"{k} is set by the helper, do not send it")
        elif k in OPTIONS:
            if v not in OPTIONS[k]:
                raise SkinError(f"{k} must be one of {'|'.join(OPTIONS[k])}, got {v!r}")
            out[k] = v
        elif k == "font":
            if not isinstance(v, str) or v not in fonts:
                raise SkinError(f"font {v!r} is not in the font registry ({'|'.join(fonts)})")
            out[k] = v
        elif k == "scale":
            out[k] = _scale(v)
        else:
            raise SkinError(f"unknown key {k!r} (allowed: v, {', '.join(EDITABLE)})")
    if not out:
        raise SkinError("nothing to change: send at least one of " + ", ".join(EDITABLE))
    return out


def parse_game_line(line: str) -> str:
    """One line from the game -> the accent id. Raises ValueError with the reason. Extra keys are ignored."""
    try:
        msg = json.loads(line)
    except ValueError:
        raise ValueError("not JSON")
    if not isinstance(msg, dict):
        raise ValueError("a JSON object expected")
    if msg.get("t") != "skin":
        raise ValueError(f"t must be 'skin', got {msg.get('t')!r}")
    if msg.get("v") != 1 or isinstance(msg.get("v"), bool):
        raise ValueError(f"v must be 1, got {msg.get('v')!r}")
    acc = msg.get("accent")
    if acc not in ACCENTS:
        raise ValueError(f"accent must be one of {'|'.join(ACCENTS)}, got {acc!r}")
    return acc


# ---------------------------------------------------------------- state
class Skin:
    def __init__(self, state_dir, www=None, fonts=None):
        self.dir = Path(state_dir)
        self.path = self.dir / "skin.json"
        self.bak = self.dir / "skin.json.bak"
        self.www = Path(www) if www else None
        self._fixed_fonts = list(fonts) if fonts is not None else None
        self._font_warned = False
        self.cond = threading.Condition()
        self.stopped = False
        self.pipe = None
        self.state = self._load()

    # ---- fonts
    def font_ids(self) -> list:
        if self._fixed_fonts is not None:
            return self._fixed_fonts
        p = self.www.joinpath(*FONT_REGISTRY) if self.www else None
        try:
            reg = json.loads(p.read_text(encoding="utf-8"))
            ids = [f["id"] for f in reg["fonts"] if isinstance(f, dict) and isinstance(f.get("id"), str)]
            if not ids:
                raise ValueError("no fonts listed")
            self._font_warned = False
            return ids
        except Exception as e:
            if not self._font_warned:
                log.error("skin: font registry %s not readable (%s) - only %s accepted", p, e, ", ".join(BUILTIN_FONTS))
                self._font_warned = True
            return list(BUILTIN_FONTS)

    # ---- load / store
    def _fresh(self) -> dict:
        st = dict(DEFAULTS)
        st.update({"game": {"accent": None, "at": None, "connected": False}, "rev": 0, "savedAt": None})
        return st

    def _load(self) -> dict:
        st = self._fresh()
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return st
        except Exception as e:
            log.error("skin: %s is not readable (%s) - using the defaults until the next save", self.path, e)
            return st
        if not isinstance(raw, dict):
            log.error("skin: %s is not a JSON object - using the defaults until the next save", self.path)
            return st
        fonts = self.font_ids()
        for k in EDITABLE:
            if k not in raw:
                continue
            try:
                st.update(validate_update({k: raw[k]}, fonts))
            except SkinError as e:
                log.error("skin: %s: %s - default %r used for %s", self.path, e, DEFAULTS[k], k)
        g = raw.get("game")
        if isinstance(g, dict):
            if g.get("accent") in ACCENTS:
                st["game"]["accent"] = g["accent"]
                st["game"]["at"] = g.get("at") if isinstance(g.get("at"), str) else None
        if isinstance(raw.get("rev"), int) and not isinstance(raw.get("rev"), bool) and raw["rev"] >= 0:
            st["rev"] = raw["rev"]
        if isinstance(raw.get("savedAt"), str):
            st["savedAt"] = raw["savedAt"]
        return st                                   # game.connected is always false after a (re)start

    def _write(self, st: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps(st, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        json.loads(tmp.read_text(encoding="utf-8"))               # what is on disk parses
        if self.path.exists():
            shutil.copy2(self.path, self.bak)                     # one rolling backup
        os.replace(tmp, self.path)

    @staticmethod
    def _persisted(st: dict) -> tuple:
        """The fields whose change is a real change (stored, new savedAt): the editable keys + the game's accent.
        game.connected and game.at alone are runtime state (game.at is written along with the next real change)."""
        return tuple(st[k] for k in EDITABLE) + (st["game"]["accent"],)

    def _commit(self, new: dict) -> dict:
        """Caller holds self.cond. rev + 1 and publish; write + new savedAt only when a persisted field changed."""
        new["rev"] = self.state["rev"] + 1
        if self._persisted(new) != self._persisted(self.state):
            new["savedAt"] = now_iso()
            self._write(new)
        else:
            new["savedAt"] = self.state["savedAt"]
        self.state = new
        self.cond.notify_all()
        return self.get_locked()

    def get_locked(self) -> dict:
        st = dict(self.state)
        st["game"] = dict(self.state["game"])
        return st

    def get(self) -> dict:
        with self.cond:
            return self.get_locked()

    # ---- changes
    def put(self, body: bytes) -> dict:
        if len(body) > MAX_BODY:
            raise SkinError(f"body too large (max {MAX_BODY} bytes)")
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:
            raise SkinError("body is not JSON")
        upd = validate_update(data, self.font_ids())
        with self.cond:
            new = self.get_locked()
            new.update(upd)
            if self._persisted(new) == self._persisted(self.state):
                return self.get_locked()                          # nothing changes: no write, no rev, no savedAt
            st = self._commit(new)
        log.info("skin saved (web surfaces only): %s -> rev %d", ", ".join(f"{k}={v}" for k, v in upd.items()), st["rev"])
        return st

    def game_accent(self, accent: str) -> dict:
        if accent not in ACCENTS:
            raise SkinError(f"accent must be one of {'|'.join(ACCENTS)}, got {accent!r}")
        with self.cond:
            new = self.get_locked()
            new["accent"] = accent
            new["game"]["accent"] = accent
            new["game"]["at"] = now_iso()
            st = self._commit(new)
        log.info("skin: the game reported accent %s -> every surface (rev %d)", accent, st["rev"])
        return st

    def game_connected(self, flag: bool) -> None:
        with self.cond:
            if self.state["game"]["connected"] == bool(flag):
                return
            new = self.get_locked()
            new["game"]["connected"] = bool(flag)
            self._commit(new)
        log.info("skin: game %s", "connected" if flag else "not connected")

    def on_line(self, line: str, cid=None) -> None:
        try:
            accent = parse_game_line(line)
        except ValueError as e:
            log.error("skin: malformed line from the game ignored (%s): %r", e, line[:200])
            return
        self.game_accent(accent)

    def hello(self) -> str:
        with self.cond:
            acc = self.state["game"]["accent"] or self.state["accent"]
        return json.dumps({"t": "hello", "v": 1, "accent": acc}, separators=(",", ":")) + "\n"

    def wait_change(self, rev: int, timeout: float):
        """The state once its rev differs from `rev`, or None after `timeout` s (or when stopping)."""
        with self.cond:
            self.cond.wait_for(lambda: self.stopped or self.state["rev"] != rev, timeout)
            if self.stopped or self.state["rev"] == rev:
                return None
            return self.get_locked()

    # ---- game pipe
    def _on_status(self, event: str, cid: int) -> None:
        if event == "connected":
            log.info("skin: game pipe client %d connected", cid)
            self.game_connected(True)
            if self.pipe:
                self.pipe.send(self.hello().encode("utf-8"), cid)
        else:
            log.info("skin: game pipe client %d %s", cid, event)
            self.game_connected(bool(self.pipe and self.pipe.live()))

    def start_pipe(self, name: str = PIPE_NAME) -> bool:
        """Serve \\\\.\\pipe\\<name>. False (logged) when it cannot: the HTTP part keeps working without the game."""
        if os.name != "nt":
            log.warning("skin: named pipes need Windows - game link off")
            return False
        try:
            self.pipe = PipeServer(name, self.on_line, self._on_status)
            self.pipe.start()
            return True
        except Exception as e:
            log.error("skin: game pipe %s not started: %s", name, e)
            self.pipe = None
            return False

    def stop(self) -> None:
        with self.cond:
            self.stopped = True
            self.cond.notify_all()
        if self.pipe:
            self.pipe.stop()


# ---------------------------------------------------------------- named pipe (ctypes)
if os.name == "nt":
    import ctypes
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class _OVERLAPPED(ctypes.Structure):
        _fields_ = [("Internal", ctypes.c_size_t), ("InternalHigh", ctypes.c_size_t),
                    ("Offset", wintypes.DWORD), ("OffsetHigh", wintypes.DWORD), ("hEvent", wintypes.HANDLE)]

    _POV = ctypes.POINTER(_OVERLAPPED)
    _PDW = ctypes.POINTER(wintypes.DWORD)
    for _n, _a, _r in (
        ("CreateNamedPipeW", (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                              wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID), wintypes.HANDLE),
        ("ConnectNamedPipe", (wintypes.HANDLE, _POV), wintypes.BOOL),
        ("DisconnectNamedPipe", (wintypes.HANDLE,), wintypes.BOOL),
        ("CreateEventW", (wintypes.LPVOID, wintypes.BOOL, wintypes.BOOL, wintypes.LPCWSTR), wintypes.HANDLE),
        ("SetEvent", (wintypes.HANDLE,), wintypes.BOOL),
        ("ResetEvent", (wintypes.HANDLE,), wintypes.BOOL),
        ("WaitForSingleObject", (wintypes.HANDLE, wintypes.DWORD), wintypes.DWORD),
        ("WaitForMultipleObjects", (wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE), wintypes.BOOL, wintypes.DWORD),
         wintypes.DWORD),
        ("GetOverlappedResult", (wintypes.HANDLE, _POV, _PDW, wintypes.BOOL), wintypes.BOOL),
        ("ReadFile", (wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, _PDW, _POV), wintypes.BOOL),
        ("WriteFile", (wintypes.HANDLE, wintypes.LPCVOID, wintypes.DWORD, _PDW, _POV), wintypes.BOOL),
        ("CancelIoEx", (wintypes.HANDLE, _POV), wintypes.BOOL),
        ("CloseHandle", (wintypes.HANDLE,), wintypes.BOOL),
    ):
        _f = getattr(_k32, _n)
        _f.argtypes, _f.restype = _a, _r

    _INVALID = ctypes.c_void_p(-1).value
    _PIPE_ACCESS_DUPLEX = 0x3
    _FILE_FLAG_OVERLAPPED = 0x40000000
    _FILE_FLAG_FIRST_PIPE_INSTANCE = 0x00080000
    _PIPE_MODE = 0x4 | 0x2 | 0x0 | 0x8           # TYPE_MESSAGE | READMODE_MESSAGE | WAIT | REJECT_REMOTE_CLIENTS
    _UNLIMITED = 255
    _ERROR_ACCESS_DENIED, _ERROR_PIPE_BUSY, _ERROR_MORE_DATA = 5, 231, 234
    _ERROR_IO_PENDING, _ERROR_PIPE_CONNECTED = 997, 535
    _QUIET_ERRORS = {109, 232, 233, 995}         # broken pipe, no data, not connected, aborted: the client went away
    _WAIT_OBJECT_0 = 0

BUFFER_SIZE = 1 << 16
READ_CHUNK = 1 << 16
GC_NOTICE = "garbage_collected"
WAIT_MS = 250


class PipeError(OSError):
    pass


def _err(what: str, code: int | None = None) -> PipeError:
    code = ctypes.get_last_error() if code is None else code
    return PipeError(code, f"{what} failed: {ctypes.FormatError(code).strip()} ({code})")


class _Conn:
    def __init__(self, cid: int, handle):
        self.cid = cid
        self.handle = handle
        self.queue: collections.deque = collections.deque()
        self.wake = _k32.CreateEventW(None, True, False, None)
        self.alive = True


class PipeServer:
    """on_message(line, cid), on_status("connected" | "disconnected:<reason>", cid) run on worker threads."""

    def __init__(self, name: str, on_message, on_status):
        self.name = name
        self.path = "\\\\.\\pipe\\" + name
        self.on_message = on_message
        self.on_status = on_status
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._seq = 0
        self.conns: dict = {}
        self._first = None
        self._thread = None

    def start(self) -> None:
        self._first = self._create(first=True)
        self._thread = threading.Thread(target=self._accept_loop, name=f"pipe-{self.name}", daemon=True)
        self._thread.start()
        log.info("skin: game pipe server listening on %s", self.path)

    def stop(self) -> None:
        self._stop.set()
        with self._lock:
            conns = list(self.conns.values())
        for c in conns:
            _k32.SetEvent(c.wake)
        if self._thread:
            self._thread.join(timeout=3)

    def live(self) -> int:
        with self._lock:
            return sum(1 for c in self.conns.values() if c.alive)

    def send(self, data: bytes, cid=None) -> bool:
        with self._lock:
            if cid is None and self.conns:
                cid = max(self.conns)
            c = self.conns.get(cid)
        if c is None or not c.alive:
            return False
        c.queue.append(data)
        _k32.SetEvent(c.wake)
        return True

    def _create(self, first: bool):
        h = _k32.CreateNamedPipeW(self.path, _PIPE_ACCESS_DUPLEX | _FILE_FLAG_OVERLAPPED
                                  | (_FILE_FLAG_FIRST_PIPE_INSTANCE if first else 0),
                                  _PIPE_MODE, _UNLIMITED, BUFFER_SIZE, BUFFER_SIZE, 0, None)
        if h is None or h == _INVALID:
            code = ctypes.get_last_error()
            if first and code in (_ERROR_ACCESS_DENIED, _ERROR_PIPE_BUSY):
                raise PipeError(code, f"{self.path} is already served by another process (a second helper / skin.py?)")
            raise _err("CreateNamedPipe", code)
        return h

    def _new_instance(self):
        while not self._stop.is_set():
            try:
                return self._create(first=False)
            except PipeError as e:
                log.error("skin: %s; retrying in 1 s", e)
                time.sleep(1)
        return None

    def _accept_loop(self) -> None:
        handle = self._first
        ev = _k32.CreateEventW(None, True, False, None)
        try:
            while not self._stop.is_set() and handle is not None:
                ov = _OVERLAPPED()
                ov.hEvent = ev
                _k32.ResetEvent(ev)
                connected = False
                pending = False
                if _k32.ConnectNamedPipe(handle, ctypes.byref(ov)):
                    connected = True
                else:
                    code = ctypes.get_last_error()
                    if code == _ERROR_PIPE_CONNECTED:
                        connected = True
                    elif code == _ERROR_IO_PENDING:
                        pending = True
                    else:
                        log.warning("skin: ConnectNamedPipe error %d; new instance", code)
                while pending and not self._stop.is_set():
                    if _k32.WaitForSingleObject(ev, WAIT_MS) == _WAIT_OBJECT_0:
                        pending = False
                        n = wintypes.DWORD()
                        if _k32.GetOverlappedResult(handle, ctypes.byref(ov), ctypes.byref(n), False):
                            connected = True
                        else:
                            log.warning("skin: pipe connect completed with error %d", ctypes.get_last_error())
                if pending:                                     # stopping: let the cancelled connect finish first
                    _k32.CancelIoEx(handle, ctypes.byref(ov))
                    n = wintypes.DWORD()
                    _k32.GetOverlappedResult(handle, ctypes.byref(ov), ctypes.byref(n), True)
                if self._stop.is_set() or not connected:
                    _k32.CloseHandle(handle)
                    handle = None if self._stop.is_set() else self._new_instance()
                    continue
                with self._lock:
                    self._seq += 1
                    conn = _Conn(self._seq, handle)
                    self.conns[conn.cid] = conn
                threading.Thread(target=self._worker, args=(conn,), name=f"pipe-{self.name}-{conn.cid}",
                                 daemon=True).start()
                handle = self._new_instance()                   # one instance always waiting for the next client
        finally:
            _k32.CloseHandle(ev)

    def _worker(self, c: _Conn) -> None:
        h = c.handle
        rov, wov = _OVERLAPPED(), _OVERLAPPED()
        rov.hEvent = _k32.CreateEventW(None, True, False, None)
        wov.hEvent = _k32.CreateEventW(None, True, False, None)
        buf = ctypes.create_string_buffer(READ_CHUNK)
        n = wintypes.DWORD()
        reading = False
        reason = "closed by the client"
        partial = b""

        def start_read():
            nonlocal reading
            _k32.ResetEvent(rov.hEvent)
            if not _k32.ReadFile(h, buf, READ_CHUNK, None, ctypes.byref(rov)):
                code = ctypes.get_last_error()
                if code not in (_ERROR_IO_PENDING, _ERROR_MORE_DATA):
                    raise _err("ReadFile", code)
            reading = True                                      # the event fires on completion either way

        self._status("connected", c.cid)
        try:
            start_read()
            handles = (wintypes.HANDLE * 2)(rov.hEvent, c.wake)
            while not self._stop.is_set():
                r = _k32.WaitForMultipleObjects(2, handles, False, WAIT_MS)
                if r == _WAIT_OBJECT_0:
                    reading = False
                    more = False
                    if not _k32.GetOverlappedResult(h, ctypes.byref(rov), ctypes.byref(n), False):
                        code = ctypes.get_last_error()
                        if code != _ERROR_MORE_DATA:
                            raise _err("ReadFile", code)
                        more = True
                    partial += buf.raw[:n.value]
                    if not more:
                        raw, partial = partial, b""
                        if not self._deliver(raw, c.cid):
                            reason = "client sent garbage_collected (UI reload)"
                            break
                    start_read()
                elif r == _WAIT_OBJECT_0 + 1:
                    _k32.ResetEvent(c.wake)
                    while c.queue:
                        data = c.queue.popleft()
                        _k32.ResetEvent(wov.hEvent)
                        if not _k32.WriteFile(h, data, len(data), None, ctypes.byref(wov)):
                            code = ctypes.get_last_error()
                            if code != _ERROR_IO_PENDING:
                                raise _err("WriteFile", code)
                        if _k32.WaitForSingleObject(wov.hEvent, 2000) != _WAIT_OBJECT_0:
                            _k32.CancelIoEx(h, ctypes.byref(wov))
                            _k32.GetOverlappedResult(h, ctypes.byref(wov), ctypes.byref(n), True)
                            raise PipeError(1460, "write to the game timed out")
                        if not _k32.GetOverlappedResult(h, ctypes.byref(wov), ctypes.byref(n), False):
                            raise _err("WriteFile")
        except PipeError as e:
            if e.errno not in _QUIET_ERRORS:
                reason = str(e)
        except Exception as e:                                  # never let a worker die silently
            log.exception("skin: pipe worker %d", c.cid)
            reason = f"error: {e}"
        finally:
            c.alive = False
            if reading:                                         # the buffer must outlive the read: cancel and wait
                _k32.CancelIoEx(h, ctypes.byref(rov))
                _k32.GetOverlappedResult(h, ctypes.byref(rov), ctypes.byref(n), True)
            _k32.DisconnectNamedPipe(h)
            _k32.CloseHandle(h)
            for ev in (rov.hEvent, wov.hEvent, c.wake):
                _k32.CloseHandle(ev)
            with self._lock:
                self.conns.pop(c.cid, None)
            self._status("disconnected:" + reason, c.cid)

    def _deliver(self, raw: bytes, cid: int) -> bool:
        text = raw.decode("utf-8", errors="replace")            # a bad byte never drops the connection
        if text.strip() == GC_NOTICE:
            return False
        for line in text.splitlines():
            if line.strip():
                try:
                    self.on_message(line, cid)
                except Exception:
                    log.exception("skin: on_message failed")
        return True

    def _status(self, event: str, cid: int) -> None:
        try:
            self.on_status(event, cid)
        except Exception:
            log.exception("skin: on_status failed")


# ---------------------------------------------------------------- HTTP (used by helper.py and standalone)
def _cors(h) -> None:
    h.send_header("Access-Control-Allow-Origin", "*")
    h.send_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS")
    h.send_header("Access-Control-Allow-Headers", "*")
    h.send_header("Access-Control-Allow-Private-Network", "true")
    h.send_header("Access-Control-Max-Age", "86400")
    h.send_header("Cache-Control", "no-store")


def _json(h, obj, code=200) -> None:
    body = json.dumps(obj).encode()
    h.send_response(code)
    _cors(h)
    h.send_header("Content-Type", "application/json")
    h.send_header("Content-Length", str(len(body)))
    h.end_headers()
    h.wfile.write(body)


def _sse(h, skin: Skin) -> None:
    h.send_response(200)
    _cors(h)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("X-Accel-Buffering", "no")
    h.end_headers()
    h.close_connection = True                                   # the stream ends only when the client goes away
    st = skin.get()
    try:
        h.wfile.write(f"retry: 3000\nid: {st['rev']}\ndata: {json.dumps(st)}\n\n".encode())
        h.wfile.flush()
        rev = st["rev"]
        while not skin.stopped:
            st = skin.wait_change(rev, HEARTBEAT)
            if st is None:
                if skin.stopped:
                    break
                h.wfile.write(b": hb\n\n")
            else:
                rev = st["rev"]
                h.wfile.write(f"id: {rev}\ndata: {json.dumps(st)}\n\n".encode())
            h.wfile.flush()
    except (ConnectionError, OSError):
        pass                                                    # the page closed / reloaded: normal


def route(h, skin: Skin, method: str, path: str) -> None:
    """Answer one request for /skin, /skin/events (anything else under /skin: 404)."""
    if path == "/skin" and method == "GET":
        _json(h, skin.get())
    elif path == "/skin" and method == "PUT":
        try:
            n = int(h.headers.get("Content-Length") or "-1")
        except ValueError:
            n = -1
        if n < 0 or n > MAX_BODY:
            h.close_connection = True
            return _json(h, {"error": f"body too large (max {MAX_BODY} bytes) or no Content-Length"}, 413)
        body = h.rfile.read(n)
        try:
            st = skin.put(body)
        except SkinError as e:
            log.warning("skin PUT from %s refused: %s", h.client_address[0], e)
            return _json(h, {"error": str(e)}, 400)
        _json(h, st)
    elif path == "/skin/events" and method == "GET":
        _sse(h, skin)
    else:
        _json(h, {"error": "not found"}, 404)


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "x4cockpit-skin"
    skin: Skin

    def log_message(self, fmt, *args):
        log.debug("%s %s", self.client_address[0], fmt % args)

    def do_OPTIONS(self):
        self.send_response(204)
        _cors(self)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _do(self, method):
        path = urlsplit(self.path).path.rstrip("/") or "/"
        try:
            if path.startswith("/skin"):
                route(self, self.skin, method, path)
            elif path == "/health" and method == "GET":         # standalone: no helper around it, only the skin part
                _json(self, {"ok": True, "helper": None, "standalone": True, "skin": VERSION})
            else:
                _json(self, {"error": "not found"}, 404)
        except Exception as e:
            log.exception("error on %s %s", method, self.path)
            try:
                _json(self, {"error": str(e)}, 500)
            except Exception:
                pass

    def do_GET(self):
        self._do("GET")

    def do_PUT(self):
        self._do("PUT")


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(host: str, port: int, skin: Skin) -> ThreadingHTTPServer:
    handler = type("SkinHandler", (_Handler,), {"skin": skin})
    return _Server((host, port), handler)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Cockpit skin backend (standalone: staging and tests)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8796)
    ap.add_argument("--state", required=True, help="folder for skin.json / skin.json.bak")
    ap.add_argument("--www", default="", help="www folder holding assets/skin/fonts.json (the font registry)")
    ap.add_argument("--pipe", default=PIPE_NAME, help="named pipe for the game (default x4_skin)")
    ap.add_argument("--no-pipe", action="store_true", help="no game link")
    ap.add_argument("--log", default="", help="log file; default stderr")
    a = ap.parse_args(argv)
    h = logging.FileHandler(a.log, encoding="utf-8") if a.log else logging.StreamHandler()
    h.setFormatter(logging.Formatter("%(asctime)s [%(process)d] %(levelname)s %(message)s", "%Y-%m-%d %H:%M:%S"))
    log.addHandler(h)
    log.setLevel(logging.INFO)
    skin = Skin(Path(a.state), Path(a.www) if a.www else None)
    try:
        httpd = make_server(a.host, a.port, skin)
    except OSError as e:
        log.error("cannot listen on %s:%d: %s", a.host, a.port, e)
        return 1
    if not a.no_pipe:
        skin.start_pipe(a.pipe)
    log.info("skin backend on %s:%d, state %s, fonts %s, pipe %s", a.host, a.port, skin.path,
             "|".join(skin.font_ids()), "off" if a.no_pipe else a.pipe)
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        skin.stop()
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
