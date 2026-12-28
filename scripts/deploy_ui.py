"""Switch a built Vite frontend on a native host without restarting the API."""
import argparse
import hashlib
import http.client
import json
import os
import re
import tempfile
import time
from pathlib import Path


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def regular(path):
    require(path.resolve() == path and path.is_file(), f"Expected a regular file: {path.name}")
    return path.read_bytes()


def bundle(directory):
    html = regular(directory / "index.html")
    assets = {}
    pattern = r"[\w.-]+-[\w-]{8}\.(?:css|js)"
    for path in (directory / "assets").iterdir():
        require(re.fullmatch(pattern, path.name, re.ASCII), "Unexpected asset name")
        assets[path.name] = regular(path)
    refs = re.findall(rb'(?:src|href)="\/assets\/([^"]+)"', html)
    require(any(ref.endswith(b".js") for ref in refs), "Missing JS entry")
    require(all(ref.decode() in assets for ref in refs), "Missing entry asset")
    for name, data in assets.items():
        if name.endswith(".js"):
            for ref in re.findall(r"""["'](?:\./|/?assets/)(%s)["']""" % pattern, data.decode(), re.ASCII):
                require(ref in assets, f"Missing chunk: {ref}")
    return html, assets


def write(path, data, replace=False):
    require(path.resolve() == path, "Refusing a symlink")
    if not replace and path.exists():
        require(regular(path) == data, f"Content collision: {path.name}")
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            temp.write(data)
            temp.flush()
            os.fsync(temp.fileno())
            temp.close()
            if replace:
                temp_path.chmod(path.stat().st_mode & 0o777)
                os.replace(temp_path, path)
            else:
                os.link(temp_path, path)
        finally:
            temp.close()
            temp_path.unlink(missing_ok=True)


def fetch(port, path, status=200):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("GET", path, headers={"Cache-Control": "no-cache"})
        reply = conn.getresponse()
        require(reply.status == status, f"{path} returned {reply.status}")
        return reply.read()
    finally:
        conn.close()


def ready(port, html, timeout):
    deadline = time.monotonic() + timeout
    while True:
        try:
            require(fetch(port, "/") == html, "Served HTML differs")
            health = json.loads(fetch(port, "/health"))
            require(isinstance(health, dict) and health.get("status") == "ok", "API is not ready")
            fetch(port, "/api/auth/me", 401)
            return
        except (RuntimeError, OSError, http.client.HTTPException, ValueError):
            if time.monotonic() >= deadline:
                raise
            time.sleep(1)


def deploy(action, root, baseline, candidate, port, timeout=120):
    live = root / "frontend/dist"
    entry = live / "index.html"
    before, previous = bundle(baseline)
    after = regular(candidate / "index.html")
    require(before != after, "No entry change")
    backup = root / ".run" / ("ui-" + hashlib.sha256(after).hexdigest())
    require(backup.resolve() == backup, "Unsafe backup path")
    saved = backup / "index.html"
    current = regular(entry)
    require(current in (before, after), "Live entry differs from both builds")
    for name, data in previous.items():
        require(regular(live / "assets" / name) == data, "Baseline asset drift")
    if current == after or saved.exists():
        require(regular(saved) == before, "Missing or incorrect rollback copy")
    if action == "rollback":
        if current == after:
            write(entry, before, replace=True)
        ready(port, before, timeout)
        return
    html, assets = bundle(candidate)
    require(html == after, "Candidate changed during preflight")
    for name, data in assets.items():
        path = live / "assets" / name
        if path.exists():
            require(regular(path) == data, f"Asset conflict: {name}")
    if current == before:
        ready(port, before, timeout)
    if action == "check":
        if current == after:
            ready(port, after, timeout)
        return
    require(action == "apply", "Unknown deployment action")
    backup.mkdir(mode=0o700, parents=True, exist_ok=True)
    write(saved, before)
    require(regular(saved) == before, "Could not verify rollback copy")
    try:
        for name, data in assets.items():
            write(live / "assets" / name, data)
            require(fetch(port, "/assets/" + name) == data, f"Asset not served: {name}")
        require(regular(entry) == current, "Entry changed during staging")
        if current != after:
            write(entry, after, replace=True)
        ready(port, after, timeout)
    except BaseException:
        if regular(entry) == after:
            write(entry, before, replace=True)
            ready(port, before, timeout)
            print("Restored and verified the previous entry.")
        raise
    print(f"Verified {len(assets)} assets. Rollback copy in {backup.name}.")


if __name__ == "__main__":
    import fcntl

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "apply", "rollback"])
    for key in ("root", "baseline", "candidate"):
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    lock = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        deploy(args.action, root, args.baseline.resolve(), args.candidate.resolve(), args.port)
        print(args.action, "OK")
    finally:
        os.close(lock)
