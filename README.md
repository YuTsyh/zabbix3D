# zabbix3D

**Find the rack behind a Zabbix alert.** Open a host or VM, inspect its metrics, and follow the power and network cables to the next device. The room, rack positions and cabling are inventory you manage. Zabbix supplies monitoring data through a read-only connection.

[繁體中文](README.zh-TW.md) · [Quick start](#quick-start) · [Try Demo Lab](#try-demo-lab) · [Operations](docs/operations.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

![Demo Lab with three racks and an operations queue showing a disk alert, a VM warning and an expiring contract](docs/images/overview.png)

Self-hosted · **v0.9.1 beta** · English and Traditional Chinese · Works without a Zabbix server

Open **Room capacity** to find a rack with enough consecutive units and free network ports. Select a result to locate it in 3D and return to the filtered list. Counts include free endpoints on both hosts and switches in that rack. Enter zero ports to check space alone. Monitoring updates reuse the current wiring diagram, and edits in other tabs refresh it automatically.

Choose a count in the operations overview to filter one device list. **Priority** shows current alerts and due contracts together, once per device. Check **Data gaps** for stale or missing readings. Select a row to locate the device in 3D or use its diagnosis button. Star up to 12 devices to check whether CPU, memory or disk on the primary host has reached 95% or may do so within seven days.

This browser remembers pins and views separately for each account and monitoring site. Shared links open at the specified location. Clear the list under **Pinned** or clear a room's views from the view menu. Earlier views without a site remain in browser storage. Save them again on the appropriate site after upgrading.

Select a monitored device and choose **AI diagnostics** to open its alerts and trends directly. Long inspection lists show 50 devices at a time. Hidden tabs pause heatmap updates, idle interface checks and replay. After a Zabbix site change, readings can appear as unknown until the new site syncs.

Choose **AI diagnostics** in the operations center to investigate possible causes and forecast resource pressure. Correlation and forecasts run locally. When a model is enabled, preview the anonymized evidence before requesting a review. See [AI diagnostics](docs/operations.md#ai-diagnostics) for scope and data requirements.

Open **3D heatmap · Faults · Replay** in the operations overview to compare CPU, memory, disk and health risk, simulate a device or cable failure, or replay recorded states on the current layout. [3D analysis](docs/operations.md#3d-analysis) explains the limits of the simulation and the five-minute samples.

Open **Alerts · AI diagnostics · Health · Reports** in the operations overview to trace events to devices, inspect health deductions and download daily or weekly reports. The server samples hourly and retains 35 calendar days. See [Operations center](docs/operations.md#operations-center) for data sources, scoring and retention.

## Quick start

Clone the repository and run commands from its root. You need a browser with WebGL support.

```sh
git clone https://github.com/YuTsyh/zabbix3D.git
cd zabbix3D
```

### Docker Compose

```sh
docker compose up -d --build --wait
docker compose exec api cat /keys/first-login.txt
```

Open [localhost:8080](http://127.0.0.1:8080/) and sign in as `admin`. Save the generated password privately, change it from your username menu, then remove the initial login file from the secrets volume. Setup only creates it on first use. The web port is bound to loopback.

For an **empty inventory**, put `TWIN_EMPTY=true` in the root `.env` before the first start. Keep both the `inventory` and `secrets` volumes across upgrades.

### Node.js

Use Node.js 24 and npm. SQLite runs locally. Save the initial administrator password printed by setup.

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm run setup --prefix backend
npm run dev --prefix backend
```

In a second terminal, run `npm run dev --prefix frontend` from the repository root. Sign in as `admin` at [localhost:5173](http://127.0.0.1:5173/). To start empty, replace the setup command with `npm run setup --prefix backend -- --empty`.

## Try Demo Lab

A fresh installation with no Zabbix credentials includes **3 racks, 17 devices, 29 cables and 18 simulated hosts**. Sample readings change every 30 seconds. All screenshots on this page use this built-in inventory.

1. Select **Demo Storage-B** in **Operations** to locate the disk alert in rack B, U5–8.
2. Open **Demo Compute-A → VMs** and find the memory warning on **Demo-Queue**. Select a CPU, RAM, disk or network reading to open its trend. Switch interfaces to compare inbound and outbound traffic. Admins can rename disks and network interfaces on hosts and VMs directly in the trend dialog.
3. Search for **Demo Switch-B** and select **2D map**. Follow a port to its peer, preview the effect of disconnecting the switch, or locate a device in 3D.
4. Open **Demo API-C** to inspect its contract. Pull the lamp cord to switch to the [light theme](docs/images/overview-zh.png).

**Shared pins:** Item stars are shared by all signed-in users for a device or VM host.
Changing a star updates the shared list (up to 40 keys per target, 256 characters each).
Viewing a device does not upload old browser-only pins. If a change cannot be confirmed,
check the current selection before retrying. The offline fallback is read-only.

| Network history | Power and network connections |
| --- | --- |
| [![Compute-A traffic with separate inbound and outbound lines and two network interfaces](docs/images/traffic.png)](docs/images/traffic.png) | [![Switch-B and seven links, including an outlet and six network peers](docs/images/topology.png)](docs/images/topology.png) |

Power arrows run from output to input. Network links show connected ports. The impact preview uses recorded cables and cannot verify routing, failover or actual outages.

## Connect your own equipment

1. For a live deployment, start empty or remove the sample room after testing. Use **Admin** to create rooms, racks, models and devices.
2. Open **Admin → Zabbix → Zabbix API** on localhost or over HTTPS. Enter the HTTPS frontend URL and a read-only API token. Choose **Test connection**, then **Verify and save**.
3. Link hosts under **Devices**, or preview **Bulk import** by group, tag or CSV. Check the physical placement and connect the ports. Host discovery cannot infer your rack layout or wiring.
4. Use the trend panel’s **⋯** menu to customize metric sources and tables. Set a shared contract reminder window, arrange the inspection order and generate a handover summary.

[Configuration, permissions and troubleshooting](docs/operations.md) · [Security](SECURITY.md)

## Optional AI analysis

Press **/** to search, Tab or the arrow keys to select equipment and Enter to locate it. **With no matches and the Ask AI hint visible, Enter sends your text and a monitoring summary directly to the enabled AI service.** Keep secrets out of the search field. Select **AI** or press **Alt+Enter** to draft in place. Tab fills the suggested question, Shift+Enter inserts a line and Esc returns to search. Select a device or camera angle in the answer to locate it.

Click the camera to restore the default view. Right-click or hold it to save the current angle per room and account in this browser.

1. As an administrator, open AI settings and enter a [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) base URL such as `https://api.openai.com/v1` or a full URL ending in `/chat/completions` and an optional API key. Click **Find models** to query the [model list](https://developers.openai.com/api/reference/resources/models/methods/list/) under the same API base. Search and select a result with the mouse or arrow keys and Enter. This sends no monitoring data and does not save settings. If the list is missing or incomplete, enter a model ID manually.
2. Test with a short fixed prompt. This can incur a charge. Only text responses are supported. Saved keys appear as dots. Use **×** in the key field to clear it, then save to apply or choose **Undo** to keep it. New configurations use `max_completion_tokens`. In **Advanced** you can adjust the reply limit (128–4096 tokens), timeout (10–120 seconds, default 45), previous turns (0–3, default 3) and temperature (0–2, omitted when blank). Review costs and provider data policies before enabling and saving. Access defaults to off. Once enabled, all signed-in users can ask questions.
3. HTTPS is the default. Set `LLM_ALLOWED_ORIGINS` to restrict connections to a comma-separated list of exact origins without paths. HTTP and numeric loopback addresses require an explicit entry such as `http://127.0.0.1:11434` for isolated tests. Loopback inside a container points to that container. Use HTTPS for both the dashboard and provider in production. Restart the API after changing environment variables.

The assistant narrows each question to relevant fields and matched devices within the current room or selected device. Test messages send a fixed short prompt without inventory. “Last five events” reads [Zabbix event.get](https://www.zabbix.com/documentation/current/en/manual/api/reference/event/get) for linked hosts, including resolved incidents, ordered by start time. It lists up to 20 events, one entry per problem. Empty results and fallback to cached open alerts are labeled separately. Event titles stay local.

“Explain current critical alerts” filters to unsuppressed S4–S5 incidents. Alert counts deduplicate event IDs per device and exclude S0–S1. The signed-in UI shows the original title and source host. The model receives structured facts such as category, severity, host slot, acknowledgement and timing. Duration is measured up to the last cache update for the affected host.

Multi-step read-only analysis is on by default. Simple metric questions use one request. For complex questions, Chat Completions function calls can first check alerts, then inspect the affected devices using only returned references. The server validates every tool, parameter and device reference. Event summaries expose only a device code, time, severity, recovery and demo flags. Each question has a shared timeout and a maximum of three tool rounds, five reads and four model requests. Repeated reads end exploration early. Unsupported tools fall back to local matching or clarification. No MCP server is required. The provider may receive question text, operator preferences and up to three prior turns within the same scope. Keep sensitive information out of prompts. The default shortlist contains five devices per metric or eight for overall status, with up to 16 secondary hosts for a device. Verify readings before acting. Cached readings cannot establish historical trends. A rate-limited analysis can show local values without automatically retrying.

SQLite stores the last 20 exchanges per account and room encrypted, including the alert details and device links shown at the time. Opening AI after reloading or returning to a room restores the transcript without contacting the model. New chat resets model context and folds previous replies. The trash button asks for confirmation and clears only your history in this room. Deleting an account or room, including replacing rooms on restore, removes its history. For native upgrades, back up your database and keys, then run `npm run build` and `npm run db:push` in backend to create the new table.

Model context stays in memory for up to 15 minutes of inactivity. Provider retention policies apply independently. Each account can submit ten questions per minute. Settings checks have a separate allowance. Each server process permits six concurrent requests with a default timeout of 45 seconds. Only settings changes enter the system log. Settings and transcripts are excluded from inventory exports. Keep a backup of `LLM_ENCRYPTION_KEY` (optional, 32 or more characters) or the default key source, `COOKIE_SECRET`.

## Backup and restore

Use the [server backup and offline drill](docs/recovery.md) to preserve SQLite, inspection history, replay frames and optional GLB models. You can rehearse sign-in, alert links and history with disposable data. No backup schedule is enabled by default.

From **Admin → Export**, save a **JSON v3.0** inventory backup. **Replace** restores inventory and portable settings, checks the result before committing and rolls back on a mismatch. **Merge** keeps the destination settings. Always export the destination first.

Accounts, connection credentials, system logs, bug reports, monitoring cache and external model files stay outside the JSON file. Protect backups as sensitive data. See [what to back up](docs/operations.md#backup-and-restore) before moving servers.

## Add a language pack

Create `frontend/src/i18n/ja/` for Japanese, or use another canonical locale tag such as `pt-BR`. Only JSON files are needed. Start with these two files.

**`locale.json`** gives the language its name in the picker.

```json
{ "name": "日本語" }
```

**`common.json`** can start with a single translation.

```json
{ "loginView.signIn": "ログイン" }
```

Run `npm run check:i18n --prefix frontend` after installing frontend dependencies. Rebuild with `npm run build --prefix frontend` or `docker compose up -d --build`. A third pack turns the two-language toggle into a picker on both the sign-in screen and dashboard. The browser downloads additional packs only when selected. Omitted messages fall back to English.

See the [translation guide](CONTRIBUTING.md#localizing-the-interface) for available files, plural rules, the handbook and how to test your pack.

## Project

React, TypeScript and Three.js render the room. Fastify serves the API and Prisma stores inventory in SQLite. The backend polls Zabbix and fetches metric history on demand. The application is an independent project with optional Zabbix integration.

[Contribution guide](CONTRIBUTING.md) · [MIT license](LICENSE) · [Report a security concern](SECURITY.md)

## Views and operations

Use **Views** beside the room selector to save camera angles, share a device link, choose a time zone or compare free rack units and contiguous space. Admins can review device changes. Open Zabbix from an alert or check for shared power and network peers in the 2D impact preview. See [operations and deployment](docs/operations.md) for configuration.
