import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "live #1.db"
        self.snapshot = self.root / "snapshot"
        self.drill = self.root / "drill"
        self.live = sqlite3.connect(self.db)
        self.addCleanup(self.live.close)
        self.live.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE User(id INTEGER PRIMARY KEY);
            CREATE TABLE Room(id INTEGER PRIMARY KEY);
            CREATE TABLE Device(room INTEGER REFERENCES Room(id));
            INSERT INTO Room VALUES (1);
            INSERT INTO Device VALUES (1);
        """)

    def cli(self, *args, fails=False):
        result = subprocess.run(
            [sys.executable, Path(__file__).with_name("recovery.py"), *args],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, int(fails), result.stderr)

    def test_online_backup_and_drill(self):
        models = self.root / "models"
        (models / "rack").mkdir(parents=True)
        (models / "rack" / "case.glb").write_bytes(b"sample")
        (models / ".env").write_bytes(b"excluded")
        self.live.execute("INSERT INTO Room VALUES (2)")
        self.cli("backup", self.db, self.snapshot, "--models", models)
        self.live.commit()
        self.cli("drill", self.snapshot, self.drill)
        self.assertFalse((self.snapshot / "models" / ".env").exists())
        self.assertEqual((self.drill / "models/rack/case.glb").read_bytes(), b"sample")
        recovered = sqlite3.connect(self.drill / "inventory.db")
        self.addCleanup(recovered.close)
        self.assertEqual(recovered.execute("SELECT * FROM Room").fetchall(), [(1,)])
        self.assertEqual(self.live.execute("SELECT count(*) FROM Room").fetchone(), (2,))

    def test_refuse_existing_or_nested_destination(self):
        self.cli("backup", self.db, self.snapshot)
        self.cli("backup", self.db, self.snapshot, fails=True)
        self.cli("drill", self.snapshot, self.root, fails=True)
        self.cli("drill", self.snapshot, self.snapshot / "nested", fails=True)
        self.cli("drill", self.snapshot, self.drill)
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse((self.root / "inventory.db").exists())

    def test_invalid_input(self):
        missing = self.root / "missing.db"
        self.cli("backup", missing, self.snapshot, fails=True)
        self.assertFalse(missing.exists())
        self.assertFalse(self.snapshot.exists())
        self.live.execute("INSERT INTO Device VALUES (404)")
        self.live.commit()
        self.cli("backup", self.db, self.snapshot, fails=True)
        self.assertFalse((self.snapshot / "manifest.json").exists())

    def test_model_missing_from_snapshot(self):
        models = self.root / "models"
        models.mkdir()
        (models / "rack.glb").write_bytes(b"model")
        self.cli("backup", self.db, self.snapshot, "--models", models)
        (self.snapshot / "models/rack.glb").rename(self.root / "elsewhere.glb")
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse(self.drill.exists())

    def test_reject_linked_model(self):
        models = self.root / "models"
        models.mkdir()
        try:
            (models / "rack.glb").symlink_to(self.db)
        except PermissionError:
            self.skipTest("The host requires privileges to create symbolic links")
        except OSError as error:
            if getattr(error, "winerror", None) != 1314:
                raise
            self.skipTest("Windows requires privileges to create symbolic links")
        self.cli("backup", self.db, self.snapshot, "--models", models, fails=True)
        self.assertFalse((self.snapshot / "manifest.json").exists())

    def test_tampered_snapshot(self):
        self.cli("backup", self.db, self.snapshot)
        db = self.snapshot / "inventory.db"
        db.write_bytes(b"corrupt")
        self.cli("drill", self.snapshot, self.drill, fails=True)
        manifest = self.snapshot / "manifest.json"
        manifest.write_text(json.dumps({"inventory.db": hashlib.sha256(db.read_bytes()).hexdigest()}))
        self.cli("drill", self.snapshot, self.root / "another", fails=True)

    def test_manifest_cannot_supply_paths(self):
        self.cli("backup", self.db, self.snapshot)
        manifest = self.snapshot / "manifest.json"
        data = json.loads(manifest.read_text(encoding="utf-8"))
        data["../outside"] = data["inventory.db"]
        manifest.write_text(json.dumps(data))
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse((self.root / "outside").exists())


if __name__ == "__main__":
    unittest.main()
