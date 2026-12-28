import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import recovery


def inspection(at):
    sample = dict(at=at, total=1, demo=1, alerting=1, critical=1, gaps=0, unlinked=0,
                  average=None, scored=0, cpu=5, memory=None, disk=1, due=0, expired=0,
                  reminder=30, attention=[dict(id="one", rank=0, score=None)])
    return dict(format="twin-inspections-v1", samples=[sample])


def replay(at):
    segment = dict(roomIds=["lab"], deviceIds=["one"], frames=[dict(at=at, states="C")])
    return dict(format="twin-replay-v1", segments=[segment])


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
        return result.stdout

    def sidecar(self, suffix, data):
        path = self.db.with_name(self.db.name + suffix)
        path.write_text(json.dumps(data), encoding="utf-8")
        return path

    def test_rehearse_multiple_sites_and_measure_gaps(self):
        now = int(time.time() * 1000)
        older = now - 3 * 300000
        history = replay(older)
        history["segments"][0]["frames"].append(dict(at=now, states="W"))
        site = "a" * 41 + "-_"
        kept = {
            ".inspections-offline.json": inspection(older),
            ".replay-offline.json": history,
            f".inspections-{site}.json": inspection(now),
            f".replay-{site}.json": dict(format="twin-replay-v1", segments=[]),
        }
        for suffix, data in kept.items():
            self.sidecar(suffix, data)
        for suffix in (".env", ".replay-offline.json.tmp", ".inspections-random.json", ".other.json"):
            self.sidecar(suffix, dict(unrelated=True))
        self.db.with_name("elsewhere.db.replay-offline.json").write_bytes(b"unrelated")
        backup = self.cli("backup", self.db, self.snapshot, "--json")
        drill = self.cli("drill", self.snapshot, self.drill, "--json")
        for action, output in (("backup", backup), ("drill", drill)):
            self.assertNotIn(site, output)
            self.assertNotIn(str(self.db), output)
            report = json.loads(output)
            self.assertEqual(report["action"], action)
            self.assertGreaterEqual(report["elapsedMs"], 0)
            self.assertEqual(report["files"], 5)
            self.assertEqual(report["inspections"]["files"], 2)
            self.assertEqual(report["inspections"]["samples"], 2)
            self.assertGreaterEqual(report["inspections"]["oldestLatestAgeSeconds"], 900)
            self.assertEqual(report["replay"]["samples"], 2)
            self.assertEqual(report["replay"]["emptyFiles"], 1)
            self.assertEqual(report["replay"]["maxMissingSlots"], 2)
        manifest = json.loads((self.snapshot / "manifest.json").read_text())
        self.assertEqual(set(manifest), {"inventory.db" + suffix for suffix in ["", *kept]})
        for suffix in kept:
            name = "inventory.db" + suffix
            original = self.db.with_name(self.db.name + suffix).read_bytes()
            self.assertEqual(manifest[name], hashlib.sha256(original).hexdigest())
            self.assertEqual((self.drill / name).read_bytes(), original)

    def test_legacy_snapshot(self):
        self.snapshot.mkdir()
        self.live.close()
        database = self.db.read_bytes()
        (self.snapshot / "inventory.db").write_bytes(database)
        (self.snapshot / "manifest.json").write_text(json.dumps({
            "inventory.db": hashlib.sha256(database).hexdigest(),
        }))
        output = json.loads(self.cli("drill", self.snapshot, self.drill, "--json"))
        self.assertEqual((self.drill / "inventory.db").read_bytes(), database)
        self.assertEqual(output["replay"]["files"], 0)
        self.assertIsNone(output["inspections"]["oldestLatestAgeSeconds"])

    def test_reject_unrecognized_snapshot_content(self):
        self.cli("backup", self.db, self.snapshot)
        for name in (".env", "inventory.db-wal", "inventory.db.replay-other.json", "models/key.txt"):
            with self.subTest(name=name):
                extra = self.snapshot / name
                extra.parent.mkdir(exist_ok=True)
                extra.write_bytes(b"unexpected")
                self.cli("drill", self.snapshot, self.drill, fails=True)
                self.assertFalse(self.drill.exists())
                extra.unlink()

    def test_reject_damaged_and_missing_archives(self):
        self.sidecar(".replay-offline.json", replay(300000))
        self.cli("backup", self.db, self.snapshot)
        saved = self.snapshot / "inventory.db.replay-offline.json"
        saved.write_text(json.dumps(replay(600000)))
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse(self.drill.exists())
        saved.write_bytes(b'{}')
        manifest = self.snapshot / "manifest.json"
        files = json.loads(manifest.read_text())
        files[saved.name] = hashlib.sha256(saved.read_bytes()).hexdigest()
        manifest.write_text(json.dumps(files))
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse(self.drill.exists())
        saved.unlink()
        self.cli("drill", self.snapshot, self.drill, fails=True)
        self.assertFalse(self.drill.exists())

    def test_reject_invalid_samples(self):
        invalid = inspection(1)
        invalid["samples"][0]["attention"][0]["rank"] = True
        for i, invalid_data in enumerate((invalid, inspection(0), inspection(1.5), {}, {"samples": []})):
            with self.subTest(i=i):
                self.sidecar(".inspections-offline.json", invalid_data)
                target = self.root / f"case-{i}"
                self.cli("backup", self.db, target, fails=True)
                self.assertFalse((target / "manifest.json").exists())

    def test_reject_invalid_replay(self):
        for i, changes in enumerate((
            dict(deviceIds=["one", "one"], roomIds=["a", "b"], frames=[dict(at=1, states="OO")]),
            dict(roomIds=[]), dict(frames=[dict(at=1, states="X")]),
            dict(frames=[dict(at=1, states="OO")]),
            dict(frames=[dict(at=1, states="O"), dict(at=2, states="W")]),
            dict(frames=[dict(at=i * 300000, states="O") for i in range(290)]),
        )):
            with self.subTest(i=i):
                data = replay(300000)
                data["segments"][0].update(changes)
                self.sidecar(".replay-offline.json", data)
                self.cli("backup", self.db, self.root / f"case-{i}", fails=True)

    def test_archive_size_limits_and_hard_links(self):
        for kind, limit, payload in (("inspections", 4, inspection(1)), ("replay", 8, replay(1))):
            with self.subTest(kind=kind):
                path = self.sidecar(f".{kind}-offline.json", payload)
                with path.open("ab") as stream:
                    stream.write(b" " * (limit * 1024**2))
                self.cli("backup", self.db, self.root / kind, fails=True)
                path.unlink()
        source = self.sidecar(".replay-offline.json", replay(1))
        os.link(source, self.root / "linked.json")
        self.cli("backup", self.db, self.snapshot, fails=True)
        self.assertFalse((self.snapshot / "manifest.json").exists())

    def test_change_during_sqlite_copy_cannot_be_sealed(self):
        self.sidecar(".replay-offline.json", replay(300000))
        copy = recovery.sqlite_backup

        def update(source, target):
            copy(source, target)
            self.sidecar(".replay-offline.json", replay(600000))

        with patch.object(recovery, "sqlite_backup", update), self.assertRaises(ValueError):
            recovery.backup(self.db, self.snapshot, None)
        self.assertFalse((self.snapshot / "manifest.json").exists())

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

    def test_reject_linked_model_and_archive(self):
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
        sidecar = self.sidecar(".replay-offline.json", replay(300000))
        other = sidecar.rename(self.root / "outside.json")
        sidecar.symlink_to(other)
        self.cli("backup", self.db, self.root / "linked", fails=True)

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
