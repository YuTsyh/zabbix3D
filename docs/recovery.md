# Back up the inventory and rehearse recovery

Use Python 3.9 or later with the standard `sqlite3` module. Run the commands from the project root. Each command requires a new directory under an existing private parent. The tool never switches the application to a different database.

For a first rehearsal without an existing database, see [Run the offline application drill](#run-the-offline-application-drill). The inventory JSON export in Admin covers a different set of data. See [Backup and restore](operations.md#backup-and-restore) for the distinction.

## Take a snapshot

1. Locate the actual SQLite file using the [storage guide](operations.md#first-start). Use a filesystem path. For Compose, run the tool where the inventory volume is mounted.
2. Set `TWIN_DB` to that file and `BACKUP_ROOT` to an access-controlled directory outside the checkout and web root. Protect that directory with encryption and restrict its permissions, including inherited Windows permissions. Snapshots contain password hashes, logs, and operational data.
3. Save the matching server secrets separately in protected storage. Include the effective encryption key and signing secrets, including any environment overrides. Keep the release identifier with the recovery record. The tool excludes server configuration and key files.
4. Run the backup. In PowerShell, use the following commands.

```powershell
$stamp = [DateTime]::UtcNow.ToString("yyyyMMddTHHmmssfffZ")
$snapshot = Join-Path $env:BACKUP_ROOT $stamp
python scripts/recovery.py backup $env:TWIN_DB $snapshot --json
if ($LASTEXITCODE -ne 0) { throw "Backup failed" }
```

Add `--models $env:MODEL_ROOT` to include external `.glb` files beneath a dedicated directory. Keep model files and their inventory references stable throughout the backup. The tool refuses links and junctions. It preserves relative paths.

The tool automatically includes adjacent inspection and replay archives for **all** sites belonging to this database. It recognizes the exact database filename followed by `.inspections-` or `.replay-`, the application's site identifier or `offline`, and `.json`. It skips temporary writes and unrelated files. It checks the archive format, sample order and size, and compares the archive set and hashes before and after copying. If a writer changes an archive, retry in a new directory. The check does not create a transaction across SQLite and the filesystem. Pause changes to inventory and models during an important cutover.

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
python scripts/recovery.py drill $snapshot $drill --json
if ($LASTEXITCODE -ne 0) { throw "Recovery drill failed" }
```

The drill checks the exact file list and hashes against the manifest before and after copying. Extra files, missing files, damaged archives or a failed SQLite check stop the drill. Older snapshots containing only the database and optional models still work. Keep the snapshot sealed. Use a fresh copy for application testing.

The recovered database is named `inventory.db`. Keep the adjacent archives under the same prefix, for example `inventory.db.replay-offline.json`. Changing the monitoring endpoint can change the site identifier. The application only displays history for its current site. Never rename history to force it into a different site.

## Read the results

Both commands accept `--json` and exit with a nonzero status on failure. The file count excludes the manifest. The values under `inspections` and `replay` cover each kind of archive independently.

| Field | Meaning |
| --- | --- |
| `elapsedMs` | Time spent inside the command, including verification |
| `files`, `samples`, `emptyFiles` | File count, total records or frames, and archives with no records |
| `oldestLatestAgeSeconds` | Age of the last sample from the least recently updated nonempty site. A retired site can increase this value |
| `maxMissingSlots` | Largest gap between adjacent samples in one file, in missing hourly inspections or five-minute replay frames |

An age or gap of `null` means there were too few samples to measure it. Check that expected archives are present. A successful drill with zero archives cannot recover missing history. Archive ages do not measure how many database writes occurred after the backup. Decide how much data loss and downtime are acceptable for the installation before setting a schedule.

Before a real cutover, test the matching release with the recovered database, models, and separately stored keys. Isolate the test instance from production integrations and external services. Verify sign-in, inventory, and model loading. The file drill cannot confirm those application behaviors.

## Run the offline application drill

Use a development checkout with Node, Python, the locked backend dependencies and generated Prisma client. Run the following from the project root.

```sh
python -B scripts/recovery_test.py
npm run build --prefix backend
node backend/scripts/drill-recovery.mjs
```

The Node script creates a disposable database with two devices, a cable, one GLB model and synthetic monitoring history. It backs up the database, writes one more room, restores the snapshot to a fresh directory and starts Fastify there without listening on a network port. It checks viewer sign-in, access control, inventory relationships, model bytes, the alert's device link, inspections and replay. It removes the temporary lab on exit.

`backupMs` and `drillMs` include Python startup. `restoreThroughChecksMs` runs from the start of the file drill through the application checks. `missedWrites` must be one. `writeGapMs` compares the last saved cache timestamp with the deliberately omitted room write. These measurements describe the fixture. Measure a representative protected snapshot separately before committing to a recovery objective.
