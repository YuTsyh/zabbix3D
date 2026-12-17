# Digital Twin

A self-hosted 3D datacenter inventory with optional Zabbix monitoring. Explore rooms, arrange racks and equipment, trace power and network cables, track contracts, and inspect host or VM alerts. The interface supports English and Traditional Chinese.

## Docker Compose

Run from the repository root with Docker Desktop or Docker Compose.

```sh
docker compose up -d --build --wait
docker compose exec api cat /keys/first-login.txt
```

Open [the dashboard](http://127.0.0.1:8080/) and sign in as `admin`. Transfer the generated password to a password manager and remove the first-login file from the secrets volume after saving it. It is created only on initial setup. The API is internal to Compose and the UI binds to loopback. Set `TWIN_PORT` to choose another host port. For a blank installation set `TWIN_EMPTY=true` before first startup. Use HTTPS and `COOKIE_SECURE=true` behind a trusted HTTPS proxy.

Keep both named volumes. `inventory` contains the SQLite database and `secrets` holds the keys needed to decrypt saved settings. Protect and back them up separately. `docker compose down` preserves the volumes. Avoid the volume deletion option unless you intend to lose both. Rebuild with the same Compose project name to upgrade after backing up.

## Quick start

Use Node.js 24 LTS with npm. The backend uses SQLite. No database, accounts or API credentials ship with the repository.

Run these commands from the repository root.

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm run setup --prefix backend
npm run dev --prefix backend
```

Save the generated administrator password shown during the first setup. In another terminal run the following command.

```sh
npm run dev --prefix frontend
```

Open [the local dashboard](http://127.0.0.1:5173), sign in as `admin` and open **Demo Lab**. Explore three racks, 17 devices and 29 connections. Select **Demo Compute-A** for virtual machines or **Demo API-C** for a contract reminder. Demo Lab simulates 18 hosts in four groups, rack and role tags, utilization, traffic and temperature. Samples refresh every 30 seconds without writes or external requests. The demo directory is only used while disconnected. IDs starting with `demo:` are reserved and excluded from Zabbix requests.

For an empty inventory, use `npm run setup --prefix backend -- --empty` instead of the initial setup command. Setup also skips examples if a Zabbix URL or token is set. Running setup again preserves your accounts and inventory. The demo room is editable. Keep experiments separate from live equipment and remove the room before adding real hosts to keep reports free of samples.

Select **Admin → Rooms** to create your own room, rack, model and device. Use **Help → Show on screen** for guided examples. An unconfigured Zabbix connection is fine for inventory work.

Setup generates two independent signing keys and a separate monitoring encryption key in `backend/.env`, initializes the schema, and creates the first administrator only when none exists. For automation, set `INITIAL_ADMIN_NAME` and `INITIAL_ADMIN_PASSWORD` (use a long, unique password) just for the setup process. Keep the generated password out of shared terminal logs. In **Admin → Accounts**, administrators can search users, create viewers or administrators, change roles, reset passwords, and disable or reactivate accounts. Select your username to change your own password with your current password. Changes revoke existing sessions. The Access log records the actor and affected account. Administrators cannot demote or disable themselves. Back up the SQLite database before upgrading and run `npm run db:push --prefix backend` and rebuild for the two new User columns on native installations.

Run `npm run account --prefix backend` to add an administrator or viewer. It prompts for a hidden password and refuses to replace existing accounts.

## Connect Zabbix

1. Prepare a read-only API token with access to the intended hosts and metrics.
2. Open **Admin → Zabbix → Zabbix API** on localhost or over HTTPS. Enter the HTTPS frontend address (for example `https://monitor.example.invalid/zabbix`) or its full `api_jsonrpc.php` URL and paste the token.
3. **Test connection** checks one host ID and reports visibility and latency without saving. **Verify and save** checks again, updates the host list and schedules sync without a restart. A failed check preserves the previous settings. Check item, problem and trigger permissions separately.
4. Link hosts under **Devices**. Use the sync button for an immediate refresh. Changing the URL requires re-entering the token. **Disconnect** removes the web credentials and stops syncing while retaining links and the last cached values.

Web settings require an endpoint reachable from the backend with a trusted certificate. Redirects and loopback or link-local destinations are rejected. For internal CAs, set `NODE_EXTRA_CA_CERTS` to the trusted PEM file before starting Node. Limit destinations with `ZABBIX_ALLOWED_ORIGINS` and network egress rules.

**Server-managed alternative** — Run `npm run configure --prefix backend` and restart. Setting either `ZABBIX_URL` or `ZABBIX_API_TOKEN` locks web credentials. Removing both overrides and restarting reactivates any previous web connection. Disconnect it before switching modes if this is unwanted.

| Setting | Default | Range |
| --- | --- | --- |
| Sync interval | 30 seconds | 10–3600 |
| Request timeout | 25000 ms | 1000–120000 |
| Hosts per item batch | 25 | 1–100 |

Saving the form stores these three options in SQLite, adds an audit event and reschedules future syncs. **Defaults** loads a draft. Choose **Save** to apply it. Existing host IDs are tied to a monitoring installation. Review links and cached data before changing to another server.

## Onboarding and daily use

* Filter by group, tag, DNS name or IP under **Admin → Zabbix**. **Bulk import** previews up to 100 selected hosts and links eligible unbound devices by exact display or technical name. New hosts are placed in a **new** room with generic 1U, 2U or 4U models in 42U racks. Review the generated placement. Linked or disabled hosts, conflicting matches and outlets are excluded. No changes are written to Zabbix.
* **Diagnostics & metric keys** checks version and read calls. An empty result is distinct from a rejected call. Optional CPU, RAM and disk keys apply globally to utilization readings in the range 0–100. Missing or invalid values fall back to automatic detection.
* Click a numeric value marked ↗ in **Search and pin items** to read primary host history on demand. The 1h, 24h and 7d charts require history.get access and retain peaks from up to 12,000 recent samples. Demo trends are generated locally and labeled as simulations.
* Device alerts support acknowledgment, suppression and maintenance filters when available. These only filter the list. Move between devices manually under **Inspect**. The first login on each browser offers a skippable walkthrough. **Help → Overview** lets you replay it. **Help → 3D navigation** runs a hands-on camera exercise and restores the original view on exit.

### CSV and connection maps

In **Admin → Zabbix → Select by CSV**, choose a UTF-8 file up to 1 MB with one host per line. Include one or more columns named `hostid`, `host` (technical name), `name` (display name) or `ip`. All supplied identifiers must identify the same host. The browser matches locally and reports skipped row numbers. Review the selection before using **Bulk import** with a live directory. Sample data supports selection only.

Open a device → **Connections → 2D map & impact preview**. Follow a link to change focus or locate a device in 3D. Impact preview models removing the focused node from the recorded power and network links. It cannot verify actual routing, failover or service availability.

## Configuration

Process environment variables override the backend file. See [server variables](backend/.env.example) and [browser variables](frontend/.env.example). Do not copy the server file into the frontend.

| Location | Options |
| --- | --- |
| Backend | `HOST`, `PORT`, `DATABASE_URL` (SQLite file URL), `JWT_SECRET`, `COOKIE_SECRET` |
| Monitoring | `ZABBIX_URL`, `ZABBIX_API_TOKEN`, `ZABBIX_TIMEOUT_MS` (initial default) |
| Web credentials | `ZABBIX_ENCRYPTION_KEY` (32+ characters). The encrypted SQLite setting uses a key derived from this secret or, on older deployments, `COOKIE_SECRET`. Back up the active secret separately. After changing it, re-enter credentials. |
| Web destinations | `ZABBIX_ALLOWED_ORIGINS` (optional comma-separated HTTPS origins including non-default ports, without paths or trailing slashes) |
| Reverse proxy | `TRUSTED_PROXY_IPS` for trusted forwarders only. Set `COOKIE_SECURE=true` for HTTPS. |
| Frontend | Copy `frontend/.env.example` to `frontend/.env` to customize `VITE_APP_TITLE`, `VITE_DEFAULT_LANGUAGE` (`zh` or `en`) and `API_PROXY_TARGET`. Restart Vite or rebuild after changes. Saved language choices override the default. |

Dates in monitoring summaries and audit logs use Taipei time (UTC+8). The service is designed for one backend process per database. Both development servers bind to loopback by default.

## Verification and deployment

```sh
node scripts/check-public.mjs
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix backend
npm run build --prefix frontend
```

The repository check requires a Git working tree. After building, serve `frontend/dist` as static files and route `/api/` and `/health` to the backend on the same origin. Start the backend with `NODE_ENV=production` and `npm start --prefix backend` behind HTTPS. Keep dev servers private. Back up existing databases before schema changes. Setup uses Prisma db push and does not accept destructive changes automatically.

## 繁體中文

Docker 使用者可執行 `docker compose up -d --build --wait`，再以 `docker compose exec api cat /keys/first-login.txt` 取得初始密碼，開啟 http://127.0.0.1:8080/ 。請妥善保存密碼，分開備份資料及金鑰磁碟區。

使用 Node.js 首次部署請依 Quick start 安裝並執行 setup，保存終端機顯示的一次性初始密碼。首次安裝預設建立 Demo Lab 示範機房，包含 3 座機櫃、17 台設備與 29 條接線。模擬資料每 30 秒更新，可試用群組與標籤篩選及歷史趨勢。初次登入可跟著亮框練習，或從說明首頁重播。若要空白安裝，首次請改用 `npm run setup --prefix backend -- --empty`。已設定 Zabbix 網址或權杖時會略過示範資料。登入後依「管理 → 機房 → 機櫃 → 型號 → 設備」建立自己的配置。未連接 Zabbix 時也能管理資產。要連接監控，請在本機或 HTTPS 管理頁展開「管理 → Zabbix → Zabbix API」，輸入 HTTPS 網址及唯讀權杖。「測試連線」只查主機讀取權限，「驗證並儲存」會重新驗證、更新主機清單並套用排程，無須重啟。網址或權杖由環境變數指定時，網頁只能調整同步參數。「解除連線」保留設備綁定與最後快照。

See [Security](SECURITY.md) before using real inventory or publishing changes.
