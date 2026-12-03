"""Tests for skin.py (stdlib unittest).  Run:  python -m unittest test_skin -v   (in cockpit/helper)

Covers: validation (400 reasons), persistence + skin.json.bak, the precedence rule (game accent wins, an admin save never
reaches the game), SSE delivery (first event, change event, heartbeat), the pipe line parser, and the named pipe with a
real local client (Windows only; uses its own pipe name so a running game can never connect to it).
"""
from __future__ import annotations

import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import skin as skinmod  # noqa: E402

import logging  # noqa: E402
logging.getLogger("x4cockpit_helper.skin").addHandler(logging.NullHandler())   # expected refusals stay off the console


class FakePipe:
    """Stands in for the pipe server: records what would be written to the game."""

    def __init__(self):
        self.sent = []

    def send(self, data: bytes, cid=None) -> bool:
        self.sent.append(data)
        return True


def make(tmp: Path, fonts=("titillium", "system")) -> skinmod.Skin:
    return skinmod.Skin(tmp, fonts=list(fonts))


class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.s = make(self.tmp)

    def bad(self, body, needle):
        with self.assertRaises(skinmod.SkinError) as cm:
            self.s.put(json.dumps(body).encode() if not isinstance(body, bytes) else body)
        self.assertIn(needle, str(cm.exception))

    def test_defaults_are_todays_look(self):
        st = self.s.get()
        for k, v in {"v": 1, "accent": "blue", "font": "titillium", "glow": "soft", "corners": "square",
                     "panel": "solid", "density": "normal", "scale": 1.0}.items():
            self.assertEqual(st[k], v, k)
        self.assertEqual(st["game"], {"accent": None, "at": None, "connected": False})
        self.assertEqual(st["rev"], 0)

    def test_unknown_key(self):
        self.bad({"accent": "red", "colour": "x"}, "unknown key 'colour'")

    def test_bad_values_name_the_allowed_ones(self):
        self.bad({"accent": "pink"}, "accent")
        self.bad({"accent": "pink"}, "blue|purple|yellow|red|green")
        self.bad({"glow": "max"}, "off|soft|strong")
        self.bad({"corners": "pill"}, "square|cut|round")
        self.bad({"panel": "clear"}, "solid|glass|grid")
        self.bad({"density": "dense"}, "compact|normal|comfortable")
        self.bad({"scale": 1.3}, "scale")
        self.bad({"scale": True}, "scale")
        self.bad({"scale": "1.0"}, "scale")
        self.bad({"font": "comic"}, "font 'comic' is not in the font registry")

    def test_server_owned_keys_refused(self):
        self.bad({"rev": 5}, "set by the helper")
        self.bad({"game": {}}, "set by the helper")
        self.bad({"savedAt": "x"}, "set by the helper")

    def test_shape(self):
        self.bad(b"not json", "not JSON")
        self.bad([1, 2], "JSON object")
        self.bad({"v": 2}, "v must be 1")
        self.bad({}, "nothing to change")
        self.bad(b"{" + b" " * (skinmod.MAX_BODY + 1) + b"}", "too large")

    def test_good_partial_update_bumps_rev(self):
        st = self.s.put(b'{"v":1,"accent":"red","scale":1.2}')
        self.assertEqual(st["accent"], "red")
        self.assertEqual(st["scale"], 1.2)
        self.assertEqual(st["glow"], "soft")       # untouched keys keep their value
        self.assertEqual(st["rev"], 1)
        self.assertTrue(st["savedAt"])
        st = self.s.put(b'{"scale":1}')            # an integer 1 is 1.0
        self.assertEqual(st["scale"], 1.0)
        self.assertEqual(st["rev"], 2)

    def test_failed_put_changes_nothing(self):
        self.s.put(b'{"accent":"green"}')
        before = self.s.get()
        with self.assertRaises(skinmod.SkinError):
            self.s.put(b'{"accent":"red","glow":"nope"}')
        self.assertEqual(self.s.get(), before)


class PersistenceTests(unittest.TestCase):
    def test_atomic_write_and_bak(self):
        tmp = Path(tempfile.mkdtemp())
        s = make(tmp)
        s.put(b'{"accent":"purple"}')
        self.assertTrue((tmp / "skin.json").is_file())
        self.assertFalse((tmp / "skin.json.bak").exists())   # nothing to back up before the first save
        s.put(b'{"accent":"yellow","corners":"cut"}')
        on_disk = json.loads((tmp / "skin.json").read_text(encoding="utf-8"))
        bak = json.loads((tmp / "skin.json.bak").read_text(encoding="utf-8"))
        self.assertEqual(on_disk["accent"], "yellow")
        self.assertEqual(on_disk["corners"], "cut")
        self.assertEqual(bak["accent"], "purple")
        self.assertEqual(list(tmp.glob("*.tmp")), [])
        # a new instance (helper restart) loads it; the game is never "connected" after a restart
        persisted_rev = s.get()["rev"]
        s.game_connected(True)                               # runtime only: not in the file
        s2 = make(tmp)
        st = s2.get()
        self.assertEqual((st["accent"], st["corners"], st["rev"]), ("yellow", "cut", persisted_rev))
        self.assertFalse(st["game"]["connected"])

    def test_broken_file_is_loud_and_not_overwritten_until_a_save(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "skin.json").write_text("{broken", encoding="utf-8")
        with self.assertLogs("x4cockpit_helper.skin", level="ERROR"):
            s = make(tmp)
        self.assertEqual(s.get()["accent"], "blue")
        self.assertEqual((tmp / "skin.json").read_text(encoding="utf-8"), "{broken")
        s.put(b'{"accent":"red"}')
        self.assertEqual((tmp / "skin.json.bak").read_text(encoding="utf-8"), "{broken")


class RuntimeStateTests(unittest.TestCase):
    """game.connected and repeated reports are runtime state: rev + 1 and SSE, but no write, no .bak rotation, no new
    savedAt. savedAt moves only when a persisted field changes (an editable key, or the accent through the game)."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.s = make(self.tmp)
        self.s.put(b'{"accent":"purple"}')
        self.s.put(b'{"glow":"off"}')                        # skin.json + skin.json.bak exist now

    def snap(self):
        st = self.s.get()
        return ((self.tmp / "skin.json").read_bytes(), (self.tmp / "skin.json.bak").read_bytes(), st["savedAt"], st["rev"])

    def test_connection_changes_are_runtime_only(self):
        f0, b0, at0, rev0 = self.snap()
        time.sleep(1.1)                                      # savedAt has a 1 s resolution
        self.s.game_connected(True)
        f1, b1, at1, rev1 = self.snap()
        self.assertTrue(self.s.get()["game"]["connected"])
        self.assertEqual((f1, b1, at1), (f0, b0, at0))
        self.assertEqual(rev1, rev0 + 1)
        self.s.game_connected(False)
        f2, b2, at2, rev2 = self.snap()
        self.assertEqual((f2, b2, at2), (f0, b0, at0))
        self.assertEqual(rev2, rev0 + 2)

    def test_repeated_game_accent_is_runtime_only(self):
        self.s.game_accent("red")                            # a real change: persisted
        f0, b0, at0, rev0 = self.snap()
        game_at0 = self.s.get()["game"]["at"]
        time.sleep(1.1)
        self.s.game_accent("red")                            # the same report again (e.g. after reconnecting)
        f1, b1, at1, rev1 = self.snap()
        self.assertEqual((f1, b1, at1), (f0, b0, at0))
        self.assertEqual(rev1, rev0 + 1)
        self.assertNotEqual(self.s.get()["game"]["at"], game_at0)   # when it was reported: runtime, shown live

    def test_game_accent_change_is_persisted(self):
        f0, b0, at0, rev0 = self.snap()
        time.sleep(1.1)
        self.s.game_accent("green")
        f1, b1, at1, rev1 = self.snap()
        self.assertEqual(json.loads(f1)["accent"], "green")
        self.assertEqual(b1, f0)                             # the previous file became the backup
        self.assertNotEqual(at1, at0)
        self.assertEqual(rev1, rev0 + 1)

    def test_admin_accent_differing_from_game_then_same_report_persists(self):
        self.s.game_accent("red")
        self.s.put(b'{"accent":"yellow"}')                   # web only
        f0, _, at0, _ = self.snap()
        time.sleep(1.1)
        self.s.game_accent("red")                            # the game's accent wins again: accent changes
        f1, _, at1, _ = self.snap()
        self.assertEqual(json.loads(f1)["accent"], "red")
        self.assertNotEqual(at1, at0)

    def test_put_without_a_change_writes_nothing(self):
        f0, b0, at0, rev0 = self.snap()
        time.sleep(1.1)
        st = self.s.put(b'{"accent":"purple","glow":"off"}')
        self.assertEqual((st["savedAt"], st["rev"]), (at0, rev0))
        self.assertEqual(self.snap(), (f0, b0, at0, rev0))


class PrecedenceTests(unittest.TestCase):
    def setUp(self):
        self.s = make(Path(tempfile.mkdtemp()))
        self.pipe = FakePipe()
        self.s.pipe = self.pipe

    def test_game_accent_wins_admin_save_never_reaches_game(self):
        self.s.game_accent("purple")
        st = self.s.get()
        self.assertEqual(st["accent"], "purple")
        self.assertEqual(st["game"]["accent"], "purple")
        self.assertTrue(st["game"]["at"])
        st = self.s.put(b'{"accent":"red"}')            # admin: web surfaces only
        self.assertEqual(st["accent"], "red")
        self.assertEqual(st["game"]["accent"], "purple")
        self.assertEqual(self.pipe.sent, [])              # the game is never told
        self.s.game_accent("green")                       # the game reports again: it wins for every surface
        self.assertEqual(self.s.get()["accent"], "green")

    def test_hello_carries_last_game_accent_else_current(self):
        self.s.put(b'{"accent":"yellow"}')
        self.assertEqual(json.loads(self.s.hello()), {"t": "hello", "v": 1, "accent": "yellow"})
        self.s.game_accent("purple")
        self.s.put(b'{"accent":"red"}')
        self.assertEqual(json.loads(self.s.hello()), {"t": "hello", "v": 1, "accent": "purple"})

    def test_connection_flag(self):
        self.s.game_connected(True)
        self.assertTrue(self.s.get()["game"]["connected"])
        self.s.game_connected(False)
        self.assertFalse(self.s.get()["game"]["connected"])

    def test_on_line_ignores_malformed_loudly(self):
        before = self.s.get()
        with self.assertLogs("x4cockpit_helper.skin", level="ERROR"):
            self.s.on_line('{"t":"skin","v":1,"accent":"pink"}')
        self.assertEqual(self.s.get(), before)
        self.s.on_line('{"t":"skin","v":1,"accent":"red"}')
        self.assertEqual(self.s.get()["accent"], "red")


class ParserTests(unittest.TestCase):
    def test_good(self):
        self.assertEqual(skinmod.parse_game_line('{"t":"skin","v":1,"accent":"purple"}'), "purple")
        self.assertEqual(skinmod.parse_game_line('  {"t": "skin", "v": 1, "accent": "blue"}\r\n'), "blue")

    def test_bad(self):
        for line, needle in [("garbage", "not JSON"), ("[1]", "JSON object"), ('{"t":"x","v":1,"accent":"red"}', "t must be"),
                             ('{"t":"skin","v":2,"accent":"red"}', "v must be 1"), ('{"t":"skin","v":1}', "accent"),
                             ('{"t":"skin","v":1,"accent":"pink"}', "accent"), ('{"t":"skin","v":1,"accent":null}', "accent")]:
            with self.subTest(line=line):
                with self.assertRaises(ValueError) as cm:
                    skinmod.parse_game_line(line)
                self.assertIn(needle, str(cm.exception))


class HttpSseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old_hb = skinmod.HEARTBEAT
        skinmod.HEARTBEAT = 0.4
        cls.tmp = Path(tempfile.mkdtemp())
        cls.skin = make(cls.tmp)
        cls.httpd = skinmod.make_server("127.0.0.1", 0, cls.skin)
        cls.port = cls.httpd.server_address[1]
        cls.th = threading.Thread(target=cls.httpd.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        cls.th.start()

    @classmethod
    def tearDownClass(cls):
        cls.skin.stop()
        cls.httpd.shutdown()
        cls.httpd.server_close()
        skinmod.HEARTBEAT = cls.old_hb

    def req(self, method, path, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(method, path, body=body, headers={"Content-Type": "application/json"} if body else {})
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, r.getheader("Access-Control-Allow-Origin"), json.loads(data or b"null")

    def test_get_put_400(self):
        code, cors, st = self.req("GET", "/skin")
        self.assertEqual((code, cors), (200, "*"))
        code, _, err = self.req("PUT", "/skin", b'{"glow":"max"}')
        self.assertEqual(code, 400)
        self.assertIn("off|soft|strong", err["error"])
        code, _, _ = self.req("GET", "/skin/nope")
        self.assertEqual(code, 404)

    def test_sse_delivers_state_changes_and_heartbeat(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", "/skin/events")
        r = c.getresponse()
        self.assertEqual(r.status, 200)
        self.assertTrue(r.getheader("Content-Type").startswith("text/event-stream"))

        def next_event():
            data = []
            while True:
                line = r.fp.readline().decode("utf-8").rstrip("\r\n")
                if line == "":
                    if data:
                        return "data", json.loads("\n".join(data))
                    continue
                if line.startswith(":"):
                    return "comment", line
                if line.startswith("data:"):
                    data.append(line[5:].strip())

        kind, first = next_event()
        self.assertEqual(kind, "data")
        rev0 = first["rev"]
        self.req("PUT", "/skin", b'{"accent":"green","panel":"grid"}')
        kind, ev = next_event()
        self.assertEqual(kind, "data")
        self.assertEqual((ev["accent"], ev["panel"]), ("green", "grid"))
        self.assertGreater(ev["rev"], rev0)
        self.skin.game_accent("purple")                    # a game report is pushed the same way
        kind, ev = next_event()
        self.assertEqual((ev["accent"], ev["game"]["accent"]), ("purple", "purple"))
        kind, hb = next_event()                            # nothing changes for HEARTBEAT seconds: a comment line
        self.assertEqual(kind, "comment")
        saved_at = ev["savedAt"]
        self.skin.game_connected(True)                     # runtime state goes out too, savedAt unchanged
        kind, ev = next_event()
        while kind == "comment":
            kind, ev = next_event()
        self.assertTrue(ev["game"]["connected"])
        self.assertEqual(ev["savedAt"], saved_at)
        self.skin.game_connected(False)
        c.close()


@unittest.skipUnless(os.name == "nt", "named pipes: Windows only")
class PipeTests(unittest.TestCase):
    def test_real_pipe_client(self):
        name = f"x4_skin_test_{os.getpid()}"
        s = make(Path(tempfile.mkdtemp()))
        s.game_accent("yellow")
        s.start_pipe(name)
        try:
            path = "\\\\.\\pipe\\" + name
            deadline = time.time() + 5
            f = None
            while f is None:
                try:
                    f = open(path, "r+b", buffering=0)
                except OSError:
                    if time.time() > deadline:
                        raise
                    time.sleep(0.05)
            hello = json.loads(f.read(4096).decode("utf-8"))
            self.assertEqual(hello, {"t": "hello", "v": 1, "accent": "yellow"})
            self.assertTrue(self._wait(lambda: s.get()["game"]["connected"]))
            f.write(b'{"t":"skin","v":1,"accent":"red"}\n')
            self.assertTrue(self._wait(lambda: s.get()["accent"] == "red"))
            self.assertEqual(s.get()["game"]["accent"], "red")
            with self.assertLogs("x4cockpit_helper.skin", level="ERROR"):
                f.write(b"this is not json\n")
                self._wait(lambda: False, 0.5)
            self.assertEqual(s.get()["accent"], "red")
            f.close()
            self.assertTrue(self._wait(lambda: not s.get()["game"]["connected"]))
        finally:
            s.stop()

    @staticmethod
    def _wait(cond, timeout=5.0):
        end = time.time() + timeout
        while time.time() < end:
            if cond():
                return True
            time.sleep(0.05)
        return cond()


if __name__ == "__main__":
    unittest.main()
