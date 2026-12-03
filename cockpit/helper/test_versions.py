"""Version numbers (stdlib unittest).  Run:  python -m unittest test_versions -v   (in cockpit/helper)

- cockpit/www/version.json parses: {"tablet", "phone", "admin", "skin"}, each a semver string;
- no page code carries a second copy: no semver literal in any .js / .html under cockpit/www, and the code that shows
  versions reads version.json (ckshell.js fetchVersions, used by admin.js and the device editor header);
- the helper reports its own number and skin.py's on GET /health ({"helper", "skin"});
- CHANGELOG.md has an entry for every current number.
"""
from __future__ import annotations

import http.client
import json
import re
import sys
import tempfile
import threading
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
WWW = HERE.parent / "www"
SEMVER = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
SEMVER_LITERAL = re.compile(r"""["'`]v?\d+\.\d+\.\d+["'`]""")
sys.path.insert(0, str(HERE))


def versions() -> dict:
    return json.loads((WWW / "version.json").read_text(encoding="utf-8"))


class VersionFileTests(unittest.TestCase):
    def test_version_json(self):
        v = versions()
        self.assertEqual(set(v), {"tablet", "phone", "admin", "skin"})
        for k, s in v.items():
            self.assertRegex(s, SEMVER, k)

    def test_no_second_copy_in_page_code(self):
        hits = []
        for p in sorted(list(WWW.rglob("*.js")) + list(WWW.rglob("*.html"))):
            for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
                if SEMVER_LITERAL.search(line):
                    hits.append(f"{p.relative_to(WWW)}:{n}: {line.strip()[:100]}")
        self.assertEqual(hits, [], "version literals in page code (they belong in version.json)")

    def test_shown_versions_read_version_json(self):
        shell = (WWW / "cockpits" / "custom" / "ckshell.js").read_text(encoding="utf-8")
        self.assertIn("version.json", shell)
        self.assertIn("export async function fetchVersions", shell)
        self.assertIn("fetchVersions", (WWW / "admin" / "admin.js").read_text(encoding="utf-8"))
        self.assertRegex(shell, r"fetchVersions\(\)\.then")       # the device editor header


class HelperVersionTests(unittest.TestCase):
    def test_constants(self):
        import helper
        import skin
        self.assertRegex(helper.VERSION, SEMVER)
        self.assertRegex(skin.VERSION, SEMVER)

    def test_health_reports_helper_and_skin(self):
        import helper
        import skin
        tmp = Path(tempfile.mkdtemp())
        helper.Handler.skin = skin.Skin(tmp, fonts=["titillium", "system"])
        helper.Handler.layouts = helper.Layouts(tmp, None)
        helper.Handler.beeper = type("B", (), {"ok": False})()
        helper.Handler.throttle = type("T", (), {"ready": False, "active": False})()
        srv = helper.Server(("127.0.0.1", 0), helper.Handler)
        threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
            c.request("GET", "/health")
            j = json.loads(c.getresponse().read())
            c.close()
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertEqual((j["helper"], j["skin"], j["version"]), (helper.VERSION, skin.VERSION, helper.VERSION))

    def test_standalone_skin_health(self):
        import skin
        s = skin.Skin(Path(tempfile.mkdtemp()), fonts=["titillium"])
        srv = skin.make_server("127.0.0.1", 0, s)
        threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
            c.request("GET", "/health")
            j = json.loads(c.getresponse().read())
            c.close()
        finally:
            s.stop()
            srv.shutdown()
            srv.server_close()
        self.assertEqual(j, {"ok": True, "helper": None, "standalone": True, "skin": skin.VERSION})


class ChangelogTests(unittest.TestCase):
    def test_every_current_number_has_an_entry(self):
        import helper
        text = (HERE.parent / "CHANGELOG.md").read_text(encoding="utf-8")
        sections = {m.group(1): m.group(2) for m in re.finditer(r"^## (.+?)\n(.*?)(?=^## |\Z)", text, re.M | re.S)}
        v = versions()
        want = {"Tablet": v["tablet"], "Phone": v["phone"], "Admin": v["admin"], "Skin layer": v["skin"], "Helper": helper.VERSION}
        for comp, ver in want.items():
            self.assertIn(comp, sections, f"CHANGELOG.md: no section '## {comp}'")
            self.assertRegex(sections[comp], re.compile(r"^### \[" + re.escape(ver) + r"\] - \d{4}-\d{2}-\d{2}$", re.M), f"{comp} {ver}")


if __name__ == "__main__":
    unittest.main()
