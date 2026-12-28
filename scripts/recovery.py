import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import stat
import time


def reject_link(path):
    info = path.lstat()
    attrs = getattr(info, "st_file_attributes", 0)
    if stat.S_ISLNK(info.st_mode) or (attrs and attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError("Use real files and directories, without links or junctions")


def sqlite_backup(source, destination):
    deadline = time.monotonic() + 300

    def check_time(status, remaining, total):
        if time.monotonic() > deadline:
            raise TimeoutError("Backup exceeded five minutes")

    uri = source.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as live:
        with closing(sqlite3.connect(destination)) as copy:
            live.backup(copy, pages=512, progress=check_time)


def check_inventory(path):
    uri = path.resolve().as_uri() + "?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.execute("PRAGMA trusted_schema = OFF")
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {"Room", "User", "Device"} <= tables:
            raise ValueError("Missing inventory tables")
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("Broken inventory references")


def model_files(folder):
    reject_link(folder)
    for path in folder.iterdir():
        reject_link(path)
        if path.is_dir():
            yield from model_files(path)
        elif path.is_file() and path.suffix.lower() == ".glb":
            yield path


def digest(path):
    reject_link(path)
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            sha.update(chunk)
    return sha.hexdigest()


def checksums(folder):
    files = {"inventory.db": digest(folder / "inventory.db")}
    models = folder / "models"
    if models.exists():
        for path in model_files(models):
            files[path.relative_to(folder).as_posix()] = digest(path)
    return files


def prepare(target, source):
    if source and target.resolve().is_relative_to(source.resolve()):
        raise ValueError("Choose a destination outside the source directory")
    target.mkdir(mode=0o700)


def copy_file(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def backup(database, target, models):
    reject_link(database)
    prepare(target, models)
    sqlite_backup(database, target / "inventory.db")
    check_inventory(target / "inventory.db")
    if models:
        for path in model_files(models):
            copy_file(path, target / "models" / path.relative_to(models))
    pending = target / "manifest.tmp"
    with pending.open("x", encoding="utf-8") as output:
        json.dump(checksums(target), output, indent=2, sort_keys=True)
    pending.rename(target / "manifest.json")


def drill(snapshot, target):
    reject_link(snapshot)
    manifest = snapshot / "manifest.json"
    reject_link(manifest)
    expected = json.loads(manifest.read_text(encoding="utf-8"))
    files = checksums(snapshot)
    if files != expected:
        raise ValueError("Snapshot differs from manifest")
    prepare(target, snapshot)
    for name in files:
        copy_file(snapshot / name, target / name)
    if checksums(target) != expected:
        raise ValueError("Recovered files differ from manifest")
    check_inventory(target / "inventory.db")


def main():
    parser = argparse.ArgumentParser(description="Snapshot or rehearse recovery into a new directory.")
    commands = parser.add_subparsers(dest="action", required=True)
    save = commands.add_parser("backup")
    save.add_argument("database", type=Path)
    save.add_argument("target", type=Path)
    save.add_argument("--models", type=Path)
    restore = commands.add_parser("drill")
    restore.add_argument("snapshot", type=Path)
    restore.add_argument("target", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "backup":
            backup(args.database, args.target, args.models)
        else:
            drill(args.snapshot, args.target)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f"{args.action} failed: {error}\n")
    print(f"{args.action} completed. SQLite integrity and foreign keys verified.")


if __name__ == "__main__":
    main()
