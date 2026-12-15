# Digital Twin

A self-hosted 3D datacenter inventory with optional Zabbix monitoring. Explore rooms, arrange racks and equipment, trace power and network cables, track contracts, and inspect host or VM alerts. The interface supports English and Traditional Chinese.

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

Open [the local dashboard](http://127.0.0.1:5173), sign in as `admin`, then select **Admin → Rooms**. Create a room, a rack, a model and a device. Use **Help → Show on screen** for guided examples. An unconfigured Zabbix connection is fine for inventory work.

Setup generates two independent signing keys in `backend/.env`, initializes the schema, and creates the first administrator only when none exists. For automation, set `INITIAL_ADMIN_NAME` and `INITIAL_ADMIN_PASSWORD` (14+ characters) just for the setup process. Keep the generated password out of shared terminal logs. Run `npm run account --prefix backend` to add an administrator or viewer. It prompts for a hidden password and refuses to replace existing accounts.

## Connect Zabbix

1. Prepare a read-only API token with access to the intended hosts and metrics.
2. Run `npm run configure --prefix backend` in an interactive terminal. Enter your HTTPS JSON-RPC URL (for example `https://monitor.example.invalid/api_jsonrpc.php`) and the token at the hidden prompt. The command checks access before offering to replace local settings.
3. Restart the backend. Open **Admin → Zabbix → Zabbix API → Test connection**. The probe requests at most one host ID and returns visibility and latency. It does not refresh monitoring data or verify every metric permission.
4. Link hosts under **Devices**. Use the sync button for an immediate refresh. API credentials remain on the backend. The server accepts bearer tokens and rejects redirects.

| Setting | Default | Range |
| --- | --- | --- |
| Sync interval | 30 seconds | 10–3600 |
| Request timeout | 25000 ms | 1000–120000 |
| Hosts per item batch | 25 | 1–100 |

Saving the form stores these three options in SQLite, adds an audit event and reschedules future syncs. **Defaults** loads a draft. Choose **Save** to apply it. Existing host IDs are tied to a monitoring installation. Review links and cached data before changing to another server.

## Configuration

Process environment variables override the backend file. See [server variables](backend/.env.example) and [browser variables](frontend/.env.example). Do not copy the server file into the frontend.

| Location | Options |
| --- | --- |
| Backend | `HOST`, `PORT`, `DATABASE_URL` (SQLite file URL), `JWT_SECRET`, `COOKIE_SECRET` |
| Monitoring | `ZABBIX_URL`, `ZABBIX_API_TOKEN`, `ZABBIX_TIMEOUT_MS` (initial default) |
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

首次使用請依 Quick start 安裝並執行 setup，保存終端機顯示的一次性初始密碼。登入後依「管理 → 機房 → 機櫃 → 型號 → 設備」建立自己的配置。未連接 Zabbix 時也能管理資產。要連接監控，請執行 `npm run configure --prefix backend`，依提示輸入 HTTPS 網址及唯讀權杖，再重啟後端。到「管理 → Zabbix → Zabbix API」測試連線，調整同步間隔、逾時與批次大小。測試不會改動設備資料。

See [Security](SECURITY.md) before using real inventory or publishing changes.
