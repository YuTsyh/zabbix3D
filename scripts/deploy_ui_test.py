import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from deploy_ui import deploy


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = root = Path(temp.name)
        self.before = root / "before"
        self.after = root / "after"
        self.live = root / "frontend/dist"
        self.old = b'<script type="module" src="/assets/app-11111111.js"></script>'
        self.new = self.old.replace(b"11111111", b"22222222")
        for directory, html, asset in [(self.before, self.old, "11111111"),
                                       (self.live, self.old, "11111111"),
                                       (self.after, self.new, "22222222")]:
            (directory / "assets").mkdir(parents=True)
            (directory / "index.html").write_bytes(html)
            (directory / "assets" / f"app-{asset}.js").write_text(asset)
        self.entry = self.live / "index.html"
        self.fail_new = False
        self.health = b'{"status":"ok"}'
        self.bad_asset = False
        instance = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                payload = b""
                status = 200
                if self.path == "/health":
                    payload = instance.health
                    if instance.fail_new and instance.entry.read_bytes() == instance.new:
                        status = 503
                elif self.path == "/api/auth/me":
                    status = 401
                elif self.path == "/":
                    payload = instance.entry.read_bytes()
                else:
                    file = instance.live / self.path[1:]
                    payload = file.read_bytes() if file.is_file() and not instance.bad_asset else b"fallback"
                self.send_response(status)
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = httpd.server_port
        threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)

    def run_release(self, action="apply"):
        return deploy(action, self.root, self.before, self.after, self.port, timeout=0)

    def test_apply_repeat_and_rollback_keep_both_generations(self):
        for path in [self.root / ".env", self.root / "inventory.db", self.live / "local.txt"]:
            path.write_bytes(b"unchanged")
        self.run_release("check")
        self.assertEqual(self.entry.read_bytes(), self.old)
        self.assertFalse((self.live / "assets/app-22222222.js").exists())
        self.run_release()
        self.run_release()
        self.assertEqual(self.entry.read_bytes(), self.new)
        self.run_release("rollback")
        self.run_release("rollback")
        self.assertEqual(self.entry.read_bytes(), self.old)
        for file in [self.root / ".env", self.root / "inventory.db", self.live / "local.txt"]:
            self.assertEqual(file.read_bytes(), b"unchanged")
        self.assertEqual(len(list((self.live / "assets").iterdir())), 2)

    def test_health_failure_restores_entry(self):
        self.fail_new = True
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.assertEqual(self.entry.read_bytes(), self.old)

    def test_rollback_does_not_depend_on_new_chunks(self):
        self.run_release()
        (self.after / "assets/app-22222222.js").unlink()
        self.run_release("rollback")
        self.assertEqual(self.entry.read_bytes(), self.old)

    def test_asset_fallback_is_not_success(self):
        self.bad_asset = True
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.assertEqual(self.entry.read_bytes(), self.old)

    def test_health_requires_api_response(self):
        for payload in (b"<html>fallback</html>", b'{"status":"down"}'):
            self.health = payload
            with self.assertRaises((ValueError, RuntimeError)):
                self.run_release()
            self.assertEqual(self.entry.read_bytes(), self.old)

    def test_refuse_unrelated_live_change(self):
        self.entry.write_bytes(b"custom")
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.assertEqual(self.entry.read_bytes(), b"custom")

    def test_refuse_collision(self):
        existing = self.live / "assets/app-22222222.js"
        existing.write_bytes(b"host data")
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.assertEqual(existing.read_bytes(), b"host data")

    def test_missing_chunk_rejected_before_switch(self):
        (self.after / "assets/app-22222222.js").write_text('import("./lazy-12345678.js")')
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.assertEqual(self.entry.read_bytes(), self.old)


if __name__ == "__main__":
    unittest.main()
