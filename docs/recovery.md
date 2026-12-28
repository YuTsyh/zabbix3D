# Back up SQLite and rehearse recovery

Use Python 3.9 or later with the standard `sqlite3` module. Run the commands from the project root. Each command requires a new directory under an existing private parent. The tool never switches the application to a different database.

## Take a snapshot

1. Locate the actual SQLite file using the [storage guide](operations.md#first-start). Use a filesystem path. For Compose, run the tool where the inventory volume is mounted.
2. Set `TWIN_DB` to that file and `BACKUP_ROOT` to an access-controlled directory outside the checkout and web root. Protect that directory with encryption and restrict its permissions, including inherited Windows permissions. Snapshots contain password hashes, logs, and operational data.
3. Save the matching server secrets separately in protected storage. Include the effective encryption key and signing secrets, including any environment overrides. Keep the release identifier with the recovery record. The tool excludes server configuration and key files.
4. Run the backup. In PowerShell, use the following commands.

```powershell
$stamp = [DateTime]::UtcNow.ToString("yyyyMMddTHHmmssfffZ")
$snapshot = Join-Path $env:BACKUP_ROOT $stamp
python scripts/recovery.py backup $env:TWIN_DB $snapshot
if ($LASTEXITCODE -ne 0) { throw "Backup failed" }
```

Add `--models $env:MODEL_ROOT` to include external `.glb` files beneath a dedicated directory. Keep model files and their inventory references stable throughout the backup. The tool refuses links and junctions. It preserves relative paths.

The SQLite online backup API opens the source read-only and includes committed WAL changes. It needs access to SQLite's WAL and shared memory files for a live WAL database. The five-minute backup limit bounds retries during contention. Schedule large snapshots during quiet periods.

The tool checks inventory tables, SQLite integrity, and foreign keys. It writes `manifest.json` with SHA-256 checksums after completing the snapshot. Keep a protected copy off the host. Checksums detect changes only when the manifest is trustworthy.

## Schedule recurring backups

On Windows, save the PowerShell block in a private script. Set the two variables for the task account. In Task Scheduler, use a daily trigger, set the working directory to the project root, and run PowerShell with `-NoProfile -File` and the script path. Disable overlapping runs. Monitor failures, snapshot age, and available space.

On Linux, schedule this equivalent script with a daily timer. Set the working directory and environment for its service account.

```sh
set -eu
umask 077
snapshot="${BACKUP_ROOT:?}/$(date -u +%Y%m%dT%H%M%SZ)"
python3 scripts/recovery.py backup "${TWIN_DB:?}" "$snapshot"
```

No scheduler runs automatically. Apply your retention policy separately. A failed operation can leave a partial directory. Discard that attempt securely and use a new destination.

## Rehearse recovery

On an isolated machine, use a trusted snapshot and a fresh destination. For example, run this after the PowerShell backup.

```powershell
$drill = Join-Path $env:BACKUP_ROOT "drill-$stamp"
python scripts/recovery.py drill $snapshot $drill
if ($LASTEXITCODE -ne 0) { throw "Recovery drill failed" }
```

The drill verifies the source and recovered files against the manifest, then checks the recovered SQLite database. It leaves `inventory.db` and any `models` directory in the new destination. Use a separate copy for application testing. Keep the original snapshot sealed.

Before a real cutover, test the matching release with the recovered database, models, and separately stored keys. Isolate the test instance from production integrations and external services. Verify sign-in, inventory, and model loading. The file drill cannot confirm those application behaviors.

Run `python scripts/recovery_test.py` to exercise the commands with temporary synthetic data.
