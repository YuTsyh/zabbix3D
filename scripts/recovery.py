import argparse
from contextlib import closing
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import time


ARCHIVE = re.compile(r"\.(inspections|replay)-(?:offline|[a-zA-Z0-9_-]{43})\.json")
LIMITS = {"inspections": 4 * 1024**2, "replay": 8 * 1024**2}
INTERVALS = {"inspections": 3600000, "replay": 300000}


def reject_link(path):
    info = path.lstat()
    attrs = getattr(info, "st_file_attributes", 0)
    if stat.S_ISLNK(info.st_mode) or (attrs and attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError("Use real files and directories, without links or junctions")
    if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
        raise ValueError("Hard-linked files are not supported")
    if not stat.S_ISDIR(info.st_mode) and not stat.S_ISREG(info.st_mode):
        raise ValueError("Expected a regular file or directory")
    return info


def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate JSON field")
    return fields


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def inspection_times(samples):
    required = {"at", "total", "demo", "alerting", "critical", "gaps", "unlinked",
                "scored", "due", "expired", "reminder"}
    nullable = {"average", "cpu", "memory", "disk"}
    if not isinstance(samples, list) or len(samples) > 35 * 24:
        raise ValueError("Invalid inspection sample count")
    for row in samples:
        if (not isinstance(row, dict) or row.keys() != required | nullable | {"attention"}
                or not all(finite(row[k]) for k in required)
                or not all(row[k] is None or finite(row[k]) for k in nullable)
                or type(row["at"]) is not int or not 0 < row["at"] < 8e15
                or not isinstance(row["attention"], list) or len(row["attention"]) > 5):
            raise ValueError("Invalid inspection sample")
        for item in row["attention"]:
            if (not isinstance(item, dict) or item.keys() != {"id", "score", "rank"}
                    or not isinstance(item["id"], str) or type(item["rank"]) is not int
                    or not 0 <= item["rank"] <= 4
                    or not (item["score"] is None or finite(item["score"]))):
                raise ValueError("Invalid inspection attention item")
        yield row["at"]


def replay_times(segments):
    count = 0
    if not isinstance(segments, list):
        raise ValueError("Invalid replay archive")
    for segment in segments:
        if not isinstance(segment, dict) or segment.keys() != {"deviceIds", "roomIds", "frames"}:
            raise ValueError("Invalid replay segment")
        devices, rooms, frames = segment["deviceIds"], segment["roomIds"], segment["frames"]
        if (not isinstance(devices, list) or not isinstance(rooms, list) or len(devices) != len(rooms)
                or not all(isinstance(item, str) for ids in (devices, rooms) for item in ids)
                or len(set(devices)) != len(devices) or not isinstance(frames, list) or not frames):
            raise ValueError("Invalid replay inventory")
        count += len(frames)
        if count > 289:
            raise ValueError("Invalid replay frame count")
        for frame in frames:
            if (not isinstance(frame, dict) or frame.keys() != {"at", "states"}
                    or type(frame["at"]) is not int or not 0 <= frame["at"] < 2**53
                    or not isinstance(frame["states"], str) or len(frame["states"]) != len(devices)
                    or re.fullmatch("[OWCU]*", frame["states"]) is None):
                raise ValueError("Invalid replay frame")
            yield frame["at"]


def read_archive(path, kind):
    if reject_link(path).st_size > LIMITS[kind]:
        raise ValueError("Oversized archive")
    with path.open("rb") as stream:
        data = stream.read(LIMITS[kind] + 1)
    if len(data) > LIMITS[kind]:
        raise ValueError("Oversized archive")
    return data


def archive_times(data, kind):
    doc = json.loads(data.decode("utf-8"), object_pairs_hook=unique_fields)
    key, validate = ("samples", inspection_times) if kind == "inspections" else ("segments", replay_times)
    if (not isinstance(doc, dict) or doc.keys() != {"format", key}
            or doc["format"] != f"twin-{kind}-v1"):
        raise ValueError("Unrecognized archive format")
    return list(validate(doc[key]))


def archive_summary(kind, series):
    latest = []
    missing = []
    for times in series:
        if not times:
            continue
        latest.append(times[-1])
        slots = [at // INTERVALS[kind] for at in times]
        for first, last in zip(slots, slots[1:]):
            if first >= last:
                raise ValueError("Archive samples are out of sequence")
            missing.append(last - first - 1)
    now = time.time_ns() // 1000000
    return dict(files=len(series), samples=sum(map(len, series)), emptyFiles=len(series) - len(latest),
                oldestLatestAgeSeconds=(now - min(latest)) // 1000 if latest else None,
                maxMissingSlots=max(missing, default=None))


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


def model_files(folder, strict=False):
    reject_link(folder)
    for path in folder.iterdir():
        reject_link(path)
        if path.is_dir():
            yield from model_files(path, strict)
        elif path.is_file() and path.suffix.lower() == ".glb":
            yield path
        elif strict:
            raise ValueError("Unexpected file in recovered models")


def digest(path):
    reject_link(path)
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            sha.update(chunk)
    return sha.hexdigest()


def source_archives(database):
    files = {}
    database = database.resolve()
    for path in database.parent.iterdir():
        if not path.name.startswith(database.name):
            continue
        suffix = path.name[len(database.name):]
        match = ARCHIVE.fullmatch(suffix)
        if match:
            data = read_archive(path, match[1])
            files["inventory.db" + suffix] = (path, hashlib.sha256(data).hexdigest())
    return files


def inspect_files(folder, sealed=False):
    files = {"inventory.db": digest(folder / "inventory.db")}
    series = {kind: [] for kind in LIMITS}
    models = 0
    for path in folder.iterdir():
        if path.name == "inventory.db" or (sealed and path.name == "manifest.json"):
            continue
        if path.name == "models":
            for model in model_files(path, strict=True):
                files[model.relative_to(folder).as_posix()] = digest(model)
                models += 1
            continue
        match = ARCHIVE.fullmatch(path.name.removeprefix("inventory.db"))
        if not match or not path.name.startswith("inventory.db"):
            raise ValueError("Unexpected file in snapshot")
        kind = match[1]
        data = read_archive(path, kind)
        series[kind].append(archive_times(data, kind))
        files[path.name] = hashlib.sha256(data).hexdigest()
    summary = {kind: archive_summary(kind, values) for kind, values in series.items()}
    return files, dict(files=len(files), models=models, **summary)


def prepare(target, source):
    reject_link(target.parent)
    if source and target.resolve().is_relative_to(source.resolve()):
        raise ValueError("Choose a destination outside the source directory")
    target.mkdir(mode=0o700)


def copy_file(source, target):
    reject_link(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    with source.open("rb") as stream, target.open("xb") as output:
        shutil.copyfileobj(stream, output)


def backup(database, target, models):
    reject_link(database)
    archives = source_archives(database)
    prepare(target, models)
    sqlite_backup(database, target / "inventory.db")
    check_inventory(target / "inventory.db")
    for name, (source, _) in archives.items():
        copy_file(source, target / name)
    if models:
        for path in model_files(models):
            copy_file(path, target / "models" / path.relative_to(models))
    files, summary = inspect_files(target)
    copied = {name: sha for name, sha in files.items() if name.startswith("inventory.db.")}
    if (copied != {name: sha for name, (_, sha) in archives.items()}
            or archives != source_archives(database)):
        raise ValueError("Archives changed while backing up. Retry with a new destination")
    pending = target / "manifest.tmp"
    with pending.open("x", encoding="utf-8") as output:
        json.dump(files, output, indent=2, sort_keys=True)
    pending.rename(target / "manifest.json")
    return summary


def drill(snapshot, target):
    reject_link(snapshot)
    manifest = snapshot / "manifest.json"
    reject_link(manifest)
    expected = json.loads(manifest.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
    files, _ = inspect_files(snapshot, sealed=True)
    if files != expected:
        raise ValueError("Snapshot differs from manifest")
    prepare(target, snapshot)
    for name in files:
        copy_file(snapshot / name, target / name)
    recovered, summary = inspect_files(target)
    if recovered != expected:
        raise ValueError("Recovered files differ from manifest")
    check_inventory(target / "inventory.db")
    return summary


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
    for command in (save, restore):
        command.add_argument("--json", action="store_true", help="Print aggregate recovery metrics as JSON")
    args = parser.parse_args()
    start = time.monotonic()
    try:
        if args.action == "backup":
            summary = backup(args.database, args.target, args.models)
        else:
            summary = drill(args.snapshot, args.target)
    except (OSError, sqlite3.Error, ValueError, OverflowError, RecursionError) as error:
        reason = error.strerror if isinstance(error, OSError) and error.strerror else str(error)
        parser.exit(1, f"{args.action} failed: {reason}\n")
    elapsed = round((time.monotonic() - start) * 1000, 2)
    if args.json:
        print(json.dumps(dict(action=args.action, elapsedMs=elapsed, **summary)))
    else:
        print(f"{args.action} completed. SQLite integrity and foreign keys verified.")
        print(f"{summary['files']} files, {summary['models']} models, {elapsed} ms")
        for kind in LIMITS:
            print(kind, json.dumps(summary[kind]))


if __name__ == "__main__":
    main()
