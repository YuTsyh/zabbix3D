# Operations guide

[Home](../README.md) · [繁體中文](../README.zh-TW.md) · [Security](../SECURITY.md)

## First start

Choose [Docker Compose or Node.js](../README.md#quick-start). A clean setup creates the first administrator, independent JWT and cookie secrets, and a monitoring encryption key. Keep terminal output and the first-login file private. Routine restarts preserve inventory.

| | Compose | Native |
| --- | --- | --- |
| UI | [Loopback port 8080](http://127.0.0.1:8080/) | [Vite port 5173](http://127.0.0.1:5173/) |
| API | Internal service `api:3000` | Loopback port 3000 |
| SQLite | `inventory` volume, `/data/twin.db` | `backend/prisma/dev.db` by default |
| Keys | `secrets` volume, `/keys/server.env` | `backend/.env` |
| Empty first start | `TWIN_EMPTY=true` in the root `.env` | `npm run setup --prefix backend -- --empty` |

The prerequisites for Demo Lab are a fresh inventory and first account with both Zabbix environment credentials empty. Running setup again will not seed a populated installation. The `demo:` host IDs are reserved. The sample directory is available while disconnected. For demo experiments, use a separate directory and Compose project name or a separate SQLite database.

For native automation, supply `INITIAL_ADMIN_NAME` and `INITIAL_ADMIN_PASSWORD` only to the initial setup process. Use a unique passphrase and keep it out of shell history. To add another account interactively, run `npm run account --prefix backend`. In the UI, administrators can search accounts, change roles, reset passwords and disable accounts. A password change revokes existing sessions for that account.

## Zabbix access

The backend needs to reach the Zabbix frontend. Use **Admin → Zabbix → Zabbix API** with an HTTPS address such as `https://monitor.example.invalid/zabbix/api_jsonrpc.php`. Provide a read-only token restricted to the hosts you want users to see. Test access, then verify and save. The test looks for a visible host. Check the remaining permissions separately under diagnostics.

| Feature | API methods to check |
| --- | --- |
| Version and host visibility | `apiinfo.version`, `host.get` |
| Current values and metric choices | `item.get` |
| Alert details and host association | `problem.get`, `trigger.get` |
| On-demand charts | `history.get` |

The API endpoint must respond directly with a trusted TLS certificate. Web configuration rejects loopback and link-local destinations and does not follow redirects. For a private certificate authority, make the trusted PEM available to Node and set `NODE_EXTRA_CA_CERTS` before starting it. For Compose, mount the PEM read-only and pass the variable to the API service.

Web settings store encrypted credentials in SQLite. **Disconnect** removes the web credentials and stops polling. Device bindings and the last cached values remain. Review host IDs before switching Zabbix instances.

### Server-managed credentials

Set both `ZABBIX_URL` and `ZABBIX_API_TOKEN` in the API process environment, or run `npm run configure --prefix backend` after native setup and restart the backend. On Compose, the corresponding root `.env` values are passed to the API container. Setting either variable locks the web credential editor. Clearing both and restarting can reactivate a previously saved web connection. Disconnect it before switching modes if needed.

### Sync and metric mapping

| Option | Default | Accepted range |
| --- | --- | --- |
| Interval | 30 seconds | 10–3,600 seconds |
| Request timeout | 25,000 ms | 1,000–120,000 ms |
| Hosts per item batch | 25 | 1–100 |

Saving these options updates SQLite and the schedule. **Defaults** loads a draft until you save it. Configure the global CPU, memory and disk item keys under diagnostics. Percent readings must be within 0–100. When a key cannot provide a usable value the app falls back to automatic detection.

For a single host or VM, open a trend and use the source editor to search for metrics, select a volume or interface, build a custom readings table or restore automatic selection. The 1h, 24h and 7d charts use up to 12,000 recent history samples. Demo charts use simulated data. Display times default to Taipei (UTC+8). Set `VITE_TIME_ZONE` before building, or use **Views → Display time zone** for this browser. Calendar dates on contracts stay fixed.

### Disk and network aliases

Open a disk or network trend on any monitored device or linked VM. Select a disk,
partition, datastore or network interface, then choose **Rename** in the toolbar above the list.
Type 1–48 characters directly in the selected cell. Press Enter to save or Esc
to cancel. For a single item, go straight to **Rename**. Use **Rename →
Restore original** to remove the alias. Only admins can edit. Everyone can see
the original label alongside the alias. Both traffic directions share one name.

Aliases are local to a device, linked host, monitoring source and item identity.
Zabbix names, history keys and wiring stay unchanged. Wait for a successful sync
after an upgrade. If an item is ambiguous or lacks a stable identity, editing stays
unavailable. Refresh after an item is replaced. A v3 replacement restore preserves
aliases for the same source and item identities.

Metric hover and trend details show a compact sample time in the display time zone.
Select the timestamp to see the date, seconds and time zone. Inbound and outbound
samples can have distinct timestamps. Usage comparisons use the current capacity
or link speed.

Select **Log** to switch the vertical axis from linear to logarithmic. Both
traffic directions share one scale. For series crossing zero, the scale is
linear between zero and the smallest nonzero magnitude on either side.
Switching scales keeps the selected sample and its original value.

## Import hosts

- Filter by host group, tag, name, DNS or IP. **Select by CSV** accepts UTF-8 files up to 1 MB with one host per row. Include one or more headers named `hostid`, `host` (technical name), `name` (display name) or `ip`. Identifiers on a row must agree. Matching runs in the browser.
- **Bulk import** previews up to 100 selected live hosts. Review matches against existing unbound devices and placement of new hosts in a new room. Generic 1U, 2U or 4U models are placed in 42U racks. Verify the actual U positions and links after import.
- Disabled hosts, conflicting matches, existing bindings and outlets are excluded. The demo directory supports selection only. Inventory changes do not write to Zabbix.

## Room capacity and cabling

Deploy the API and frontend together for v0.8.0. No new settings, database migrations or background jobs are required.

Open **Room capacity** in the current room. Enter the consecutive units and free ports you need per rack. A rack with 8U free in two separate 4U gaps cannot hold a 6U device. Select a match to inspect it in 3D. Returning restores the filters and focus. Network totals include available ports on rack-mounted hosts and switches. Check the specific switch before reserving an uplink. Standalone floor devices are excluded. Outlet counts do not establish available watts or cooling capacity.

Overlapping, missing or out-of-range positions make the rack's free space uncertain. Incomplete port specifications, unrecognized endpoints and unavailable cabling can make the free port count uncertain. The summary displays a dash for an incomplete total. Enter zero required ports to check space independently.

The authenticated dashboard and full connection responses carry an opaque `X-Twin-Wiring` header. When SQLite reports a new database revision, the server checks recorded cables and endpoint names with a read-only aggregate. If only telemetry changed, the browser keeps its current connection index. Changes to a cable, including an import, or a connected device's name trigger a refresh on the next dashboard poll. Older servers still support conditional reads with ETags.

To reproduce the 1,000-device, 2,000-cable checks, build the backend and run `node scripts/bench-wiring.mjs` from `backend` with its development dependencies installed. It creates a temporary SQLite database. From `frontend`, run `node scripts/bench-scene.mjs --devices=1000 --wiring` with Playwright Chromium installed. The WebGL test uses synthetic peer swaps and reports render submission and frame timing separately.

## Daily overview

The daily counts and inspection queue share one list. Priority includes each device with a current alert or a contract in the reminder window once. A device can count toward both Alerts and Contracts. Data gaps includes expired and missing readings. Select a filter, open a device and use Previous or Next to inspect just that selection. Returning to the list restores its filter and keyboard focus.

The dashboard inventory response identifies the account and monitoring site with an opaque workspace ID. The browser uses it to separate device pins and room views. Changing sites or accounts selects a different set. A shared device, host or room link takes priority over the last camera view.

The overview separates alerts from missing or expired readings. A host reading expires after three synchronization intervals or 90 seconds, whichever is longer. Unavailable, pending and offline states indicate incomplete coverage. Open a device to check individual hosts and virtual machines.

Capacity checks use the primary host of each pinned device. The browser requests up to three devices at a time and keeps estimates in memory for 15 minutes. The API accepts up to eight batches per minute per account and runs at most two distinct batches at once. Background tabs suspend new requests. The regular server sync continues. A capacity warning means a resource reached 95% or the trend projects that threshold within seven days. A dash means there is no confirmed count. Inspect the device for sample quality and metric details.

## AI diagnostics

Open **AI diagnostics** from a monitored device or the operations center, or choose **Investigate now** on an active alert. Select the host or VM to forecast. Refresh to repeat the analysis. Device links return to the 3D room.

The monitoring endpoint identifies the source of a cached reading. While connected, the server ignores readings from other endpoints and legacy readings without a source. Wait for a successful sync after switching sites. Existing AI chat sessions tied to another site expire. Saved history remains available for reference. Offline mode still supports demo hosts and untagged legacy readings. Host IDs and custom metric mappings need checking when moving to another server.

The inspection queue initially renders up to 50 devices. **Show more** extends it in batches of 50. The device navigation buttons traverse the full inspection order. Returning to the list includes the last inspected device if it still matches the filter.

If a 3D placement is rejected, the preview returns to the last loaded coordinates. A timeout can occur after a successful save. Check the refreshed view before retrying.

**Possible causes.** The API compares the selected device's primary host and linked VMs with primary hosts on directly connected network peers and upstream power sources in the same room. It uses current, unsuppressed S2–S5 alerts outside maintenance from the same monitoring source. Shared event identities, matching symptoms, alerts that start up to 15 minutes earlier and start times within two minutes help prioritize checks. A local alert alone is a starting point. A physical connection alone proves no service dependency. There are no neighbor hypotheses without a local alert. Each review examines up to 64 links, 32 host slots on the target and 16 cached problems per slot. The panel shows up to five leads and flags truncation.

**Forecasts.** The selected host contributes up to seven days of hourly CPU, memory and disk utilization. The server reads existing Zabbix historical data on demand. Only usage sources with supported percentage units qualify. Byte counts, processor frequencies and ambiguous units are excluded. A fit needs at least 48 hourly buckets, 80% coverage across their span, gaps no larger than three hours and a latest reading within two hours. A robust Theil–Sen trend fitted without the latest point estimates its expected value. A rise of at least ten percentage points and at least four robust deviations flags a high reading.

The cards estimate time from the latest sample to 95% usage and to 100% disk usage. Projections require a consistent increasing trend of at least one percentage point across the observation period. They stop at 30 days. Already reached thresholds use the latest valid reading. Missing data, stale readings, truncated history, large gaps or high variability can suppress estimates. Predictions assume the trend continues. Changes in workload or capacity can invalidate them.

**Optional model review.** Local evidence and statistical forecasts work with AI disabled. If the existing assistant is enabled, open **Preview model input** to see the destination, model, instructions and projected evidence. Confirm to send those messages once. The server includes alert categories, relative times, numbered references, host slot numbers and utilization summaries. Asset labels, host identifiers, raw event text, monitoring keys, sample series and conversation history stay out of the prompt. The provider receives its usual authentication and model settings. Only approve a destination authorized for this operational data.

Previews expire after five minutes, belong to one signed-in user and are invalidated when model settings change. Refresh for a new preview after a failed attempt. Reviews never run tools, change equipment or append to the assistant transcript. Check the numbered leads and observed values before relying on model output.

## 3D analysis

Upgrade both the API and frontend for v0.4.0. This release requires no database migration. In the operations overview, choose **3D heatmap · Faults · Replay**. Select a device in the room to inspect it, or choose a row to move the camera to that device. Press Escape or **Back to live** to restore live indicators.

**Heatmap** uses the latest valid readings from the health service. It refreshes every 30 seconds. CPU, memory and disk show the highest observed percentage across a device's linked hosts. Health risk equals 100 minus the health score. Gray means the selected value is missing.

**Simulate** models one device down or one cable cut in the browser. It follows recorded power feeds and network links across rooms. Devices that lose all modeled power paths also drop out of the network graph. A split marks separated groups, with no assumption about gateways, forwarding or Internet access. Alternate paths indicate physical connectivity only. Missing connections and power loops limit the estimate. The simulation issues no control commands and changes no inventory or monitoring state.

**Replay** starts with the oldest available sample. Move the slider, use the arrow keys, or play through samples in order. Refresh to load the newest observation. The timeline shows up to 24 hours on the current room layout. A device absent from a sample or in another room at the time has no sample. Unknown means the device was present but its monitoring state was unknown. Brief incidents between observations may be missed.

The API records every five minutes without a browser. It waits one minute at startup when monitoring is configured. Recording starts after upgrade. The private `*.replay-*.json` file beside SQLite holds timestamps, device and room IDs and status codes per monitoring source. Each file is limited to 8 MiB. Older samples expire on successful writes. Retired sources keep their own files. Use a single API writer and a private writable directory. Back up this file separately if needed. Corrupt or oversized archives trigger a warning and leave the latest observation available. The API retries on the next cycle.

## Operations center

Signed-in viewers and administrators can open **Alerts · AI diagnostics · Health · Reports** from the operations overview. Select a device name to locate it in 3D. Alerts, health and inspection reports refresh every 30 seconds while visible. Diagnostics refresh on demand.

**Events.** The read-only feed combines the last seven days of Zabbix events with cached problems for linked hosts. It shows up to 200 entries, prioritizes open events and counts occurrences of the same trigger within the displayed list. A shared event has one entry with multiple device links. Read access to `event.get` enables history. Cached-only entries can predate the history window. Their duration ends at the last observation and they do not count as confirmed active events. A recovery without a readable timestamp has no duration. This feed does not acknowledge alerts or change Zabbix.

**Health.** Scores start at 100. The highest active severity of 2, 3, 4 or 5 deducts 15, 25, 40 or 50 points. Each additional distinct alert deducts 5 more, with a 55-point limit for all alerts. A warning or critical host status sets a minimum severity of 2 or 4. Acknowledgment, suppression and maintenance do not clear the underlying alarm. CPU, memory and disk each use the highest available percentage across the primary host and VMs. Each metric deducts 5 points at 80%, 10 at 90% or 15 at 95%. These are triage rules. They do not predict failure.

Missing bindings, incomplete readings and stale data have no score. A live cache is stale beyond three sync intervals or 90 seconds, whichever is longer. For fixed item schedules, samples older than both three intervals and 15 minutes are stale. Flexible schedules rely on sync freshness. Average scores exclude unscored devices.

**Inspections.** The running API records the first hourly observation after startup and once per hour thereafter, even with no browser open. A connected instance waits one minute on startup. Days start at midnight in Asia/Taipei. Weeks start on Monday. Reports show actual coverage, the latest device and contract counts, up to five priority assets, and peaks observed during the period. Brief incidents between samples may be absent. A preview shows the current observation before archival. Downloads use current asset labels. Treat exported text as private.

The API stores hourly summaries and a short list of device IDs in a private `*.inspections-*.json` file beside the database. Each database and monitoring endpoint has its own archive. The current archive keeps 35 calendar days as new samples arrive. Retired endpoint archives remain with the operator. Keep the directory private and writable by the API account. Back up the separate archive if you need its history. The inventory export and SQLite snapshot exclude it. A write failure leaves the API available and triggers a retry after five minutes. Use one writer per database.

## Incremental frontend release

Use this procedure for a frontend-only release on a native Linux host with Python 3.9+, a local filesystem and a web server that serves new static files immediately. It assumes the frontend proxies `/health` and `/api/auth/me` to the running API. The script writes only a private rollback copy under `.run`, new hashed assets and `frontend/dist/index.html`. It never restarts services, changes configuration or migrates data.

1. Build the current and candidate revisions in separate private directories using the host's build settings. Keep both directories outside the web root. Review the source diff and preserve local customizations. Exclude changes to the API, schema, external models, public files and dependencies from this workflow.
2. Set `ROOT` to the installation directory, `BEFORE` and `AFTER` to the two built dist directories, and `PORT` to the loopback HTTP port. Run as the user serving the frontend. Keep other deployment tools idle.
3. From the trusted release checkout, run the preflight and apply the change.

```sh
set -eu
switch_ui() {
  python3 -B scripts/deploy_ui.py "$1" --root "$ROOT" \
    --baseline "$BEFORE" --candidate "$AFTER" --port "$PORT"
}
switch_ui check
switch_ui apply
```

The preflight compares the current entry and previous assets byte for byte. It refuses unexpected changes and asset name conflicts. Apply verifies each candidate asset over HTTP before switching the entry atomically. A failed health check after the switch restores the previous entry and checks it again. Keep the previous assets for open tabs. Budget up to two minutes of readiness retries per check.

Keep both build directories and the rollback copy. After an interruption rerun `switch_ui apply`, or run `switch_ui rollback` with the same arguments to return to the previous entry. The script only publishes built files. Keep the matching source revision for future builds. Run `python3 -B scripts/deploy_ui_test.py` to rehearse failures on a temporary server.

## Backup and restore

Use [server snapshots and offline recovery drills](recovery.md) to include SQLite, site-specific inspection and replay archives and optional GLB models. Keep keys in separate protected storage. Version 0.9.0 adds no scheduled jobs, migrations or retention policy.

Export the destination before importing. Use the administrator export to get a v3.0 snapshot. The file contains operational data and must stay private.

| Stored in JSON v3.0 | Kept separately |
| --- | --- |
| Rooms, racks, models, asset IDs, timestamps, placement, port layout and connections | External GLB files. The backup stores their paths. |
| Device notes, contracts, reminder days, inspection order, snack positions and orientations | Users, password hashes, system logs and bug reports |
| Zabbix bindings, pinned metrics, sync options, mappings, per-host rules, VM pins, disk and network aliases, tables and guide edits | API credentials, encryption and signing keys, monitoring cache and browser preferences |

**Replace** writes the complete inventory and portable settings in one transaction. The server checks a SHA-256 checksum on input and reads back the stored inventory before commit. Differences cause a rollback. A checksum detects changes, but cannot establish who created a file. Import only backups from trusted sources.

**Merge** uses the existing ID and name matching rules and keeps destination settings. Check the result for skipped devices and links. Legacy v1 and v2 files remain importable without v3 verification or the new settings. Export again after reviewing an older restore.

For full recovery, stop writes and take a consistent SQLite backup, preserve custom models and keep the corresponding keys separately. In Compose, retain both named volumes and use the same project name on restart. Avoid `docker compose down -v` on an installation you want to keep. Test recovery in isolation before switching servers.

## Configuration and upgrades

Process environment variables take precedence over the backend file. Review the [server template](../backend/.env.example) and [browser template](../frontend/.env.example). Keep secrets out of the frontend.

| Setting | Purpose |
| --- | --- |
| `TWIN_PORT` | Compose host port, defaults to 8080 |
| `HOST`, `PORT`, `DATABASE_URL` | Native API listener and SQLite file URL |
| `JWT_SECRET`, `COOKIE_SECRET` | Distinct signing keys of at least 32 characters |
| `ZABBIX_ENCRYPTION_KEY` | Protects saved credentials. Older installations may derive the key from `COOKIE_SECRET`. Changing the active key requires re-entering credentials. |
| `ZABBIX_ALLOWED_ORIGINS` | Comma-separated HTTPS origins, including non-default ports, without paths or trailing slashes |
| `ZABBIX_TIMEOUT_MS` | Initial timeout if no sync settings have been saved |
| `TRUSTED_PROXY_IPS`, `COOKIE_SECURE` | Trust only specific forwarding proxies. Use secure cookies behind HTTPS. |
| `VITE_APP_TITLE`, `VITE_DEFAULT_LANGUAGE` | Browser title and initial language (`en` or `zh`). Saved language preferences take precedence. |
| `API_PROXY_TARGET` | Vite's API target during local development |

Keep development servers private. For production, use HTTPS and one backend process per database. After backing up, rebuild Compose with `docker compose up -d --build --wait`. To upgrade a native installation, install both locked dependency sets with `npm ci`, run setup to apply the schema, then build both packages. Serve `frontend/dist` as static files and route `/api/` and `/health` to the backend on the same origin. Start the API with `NODE_ENV=production` and `npm start --prefix backend`. If the schema tool warns of data loss, stop and review the change against a copy of the database.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No demo room | Setup only seeds the first eligible installation. Use a separate empty deployment to try it. |
| Sign-in fails on plain HTTP | Use the documented loopback setup for testing. A secure cookie needs HTTPS. |
| Connection works but charts are empty | Check the bound host ID, numeric items, history permissions and retention window. |
| Import returns HTTP 413 | The API and bundled Nginx accept up to 32 MiB. Check each proxy before restoring a large file. |
| Need to investigate an administrative change | Use **Ctrl + Shift + F8** (macOS **⌘ + Shift + F8**) as an administrator. Filter the log by account, asset, import or monitoring events. |

## Views, alert links and site boundaries

Select **Views** next to the room selector. Save eight camera angles per browser, account and room. **Last view** returns to the position saved at page exit. **Copy view link** includes the room or device ID and camera coordinates. Share it only with authorized colleagues. Login is still required. On a non-secure origin the panel may show a link to copy manually.

Use `/#device=<device-id>` for a device or `/#host=<numeric-host-id>` in notifications, with the site's own base URL. A host must match exactly one device, including VM bindings. URL-encode identifiers. The latest-data link uses the directory containing `api_jsonrpc.php`. Set `ZABBIX_WEB_URL` to the browser-facing frontend directory when the API and UI differ. Event links need both an event and a trigger ID. Access to Zabbix remains independent.

For multiple servers use separate instances, each with its own Zabbix connection, database, secrets, HTTPS hostname and Compose project name. Set distinct `TWIN_PORT` values on a shared machine. Configure `TWIN_SITES` on each API with a JSON array such as `[{"name":"Lab","url":"https://lab.example.org/"}]`. Only HTTPS links without credentials, queries or fragments appear under **Views → Other sites**. No cookies or API tokens are passed by the app. This switcher does not aggregate data across instances.

## Operational checks

- Check a metric's sample timestamp independently of the last successful sync. A clock warns when the sample age exceeds both three regular intervals and 15 minutes. Flexible or unknown schedules show the time without declaring it stale.
- VM pin changes are shared. Previously local pins become shared on the next edit if no saved list exists. Replacement restore previews additions, changes and removals for v3 backups. Refresh the preview if inventory changed while reviewing it.
- **Rack capacity** counts occupied units and recorded ports, the largest contiguous opening, alerting devices and contracts due. Port counts describe cabling, not watts or link utilization. **Device history** shows administrators up to 50 recent changes recorded since installation. Bulk imports are logged separately.
- The 2D impact view lists peers shared by multiple alerting devices. It cannot verify routing, failover or the cause of an incident.
- To repeat the signed-in synthetic 50-rack, 1,000-device, 2,000-cable check, use the [dense-room browser acceptance](../CONTRIBUTING.md#dense-room-and-topology). The unit-test fixture separately measures label visibility only.

## Container releases

Push a version tag such as `v1.2.3` only when ready to release. After verification and the clean Compose smoke test, CI publishes `ghcr.io/<owner>/<repository>-api:<tag>` and `ghcr.io/<owner>/<repository>-web:<tag>` using lowercase package names. Branch pushes never publish images. Set package visibility separately. The standard Compose file builds from source.
