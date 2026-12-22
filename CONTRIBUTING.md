# Contributing

Use [Demo Lab](README.md#try-demo-lab) to reproduce issues. Reports and pull requests in English or Traditional Chinese are welcome.

## Report a bug

Include the commit or version, browser, operating system, deployment method and the smallest sequence of steps that reproduces the problem. Describe the expected and observed results. For a rendering issue, mention the theme, viewport and whether hardware acceleration is available.

Use fictional data. Keep live inventory, hostnames, addresses, logs, credentials and customer screenshots out of public reports. For a possible vulnerability, follow [SECURITY.md](SECURITY.md).

## Work on a change

1. Follow the [Node.js setup](README.md#nodejs) in an isolated checkout with its own SQLite database. Run tests only in a development environment.
2. Keep changes focused and add a regression test when fixing a bug. Update both languages when changing user-facing text. For 3D changes, check dense racks, angled views and both themes.
3. Run the checks below from the repository root with Node.js 24 and Git. Include the results and any checks you could not run in your pull request.

```sh
node scripts/check-public.mjs
npm run build --prefix backend
npm run build --prefix frontend
npm test --prefix backend
npm test --prefix frontend
```

## Browser acceptance

After the builds above, run the production UI against a **temporary, disconnected** Demo Lab.
Use the default frontend environment (Traditional Chinese, no custom title). Install the
Playwright browser once with `cd frontend && npx playwright install chromium`, then run
this from the repository root:

```sh
node frontend/e2e/demo-smoke.mjs
```

To use an already installed compatible browser, set `TWIN_CHROMIUM_EXECUTABLE` to its
executable path instead. The test starts loopback-only servers with a new SQLite database,
random test credentials and no Zabbix connection. It checks the pre-login JavaScript
budget (350 KiB decoded), a desktop and mobile layout, WebGL interactions, alert
navigation, metric history, pins, cables, language, theme and sign-out. Browser failures
or unexpected external requests fail the run. Software rendering tests behavior, not GPU speed. Set
`TWIN_EVIDENCE_DIR=.run/browser-evidence` to save original PNGs in a new subfolder.
The manifest is written only after the complete test passes and records the commit,
viewport, test checkpoint, and SHA-256 of each capture.

### Dense room and topology

With a production frontend build, run the disposable 50-rack, 1,000-device,
2,000-link SQLite fixture:

```sh
node frontend/e2e/topology-large-room.mjs
```

The test signs in, renders the real WebGL room, searches from the dashboard, checks
the four direct cable paths and verifies that one 999-device network partition is
available in Impact Preview. It compares member button counts before and after
expansion, and exercises the next page. The fixture registers 2,000 cables, not 2,000
simultaneous drawn lines. It is not an estimate of production GPU performance.

Set `TWIN_CONTROL_FRONTEND` to another checkout's built `frontend` directory to
compare browser stages with one shared synthetic API. The test alternates the
order over two repeat rounds by default and prints per-stage JSON, not a single
aggregate score. Set `TWIN_STRESS_REPEATS=1` with `TWIN_STRESS_EVIDENCE_DIR=.run/topology-images`
for a separate PNG capture pass; do not time that capture as a comparison. Keep
reports and temporary screenshots outside the tracked tree.

### Switch aliases and time presentation

After building, run `node frontend/e2e/operator-clarity.mjs` against a new
disconnected Demo Lab. It checks authorized rename / restore, original label
and metric key retention, a real read-only session, persisted values, and exact
history timestamps on desktop and in touch mode. Set `TWIN_EVIDENCE_DIR` to
retain original PNGs and their checkpoint manifest.

## Where to look

| Path | Responsibility |
| --- | --- |
| [frontend/src/components](frontend/src/components) | Dashboard, administration, 3D scenes, charts and connection maps |
| [frontend/src/data](frontend/src/data) | Bilingual help, walkthrough text and release notes |
| [backend/src/routes](backend/src/routes) | Account access, inventory, monitoring, imports and exports |
| [backend/src/services](backend/src/services) | Zabbix client, demo data and inventory snapshots |
| [backend/prisma/schema.prisma](backend/prisma/schema.prisma) | SQLite schema |

## Review public files

The publication check uses an explicit list of allowed files and scans both the working tree and the Git index. For a new file, add only the path or narrow pattern required. Demo screenshots must come from a fresh, disconnected installation. Check every visible label and remove any personal metadata. After reviewing the image, update its SHA-256 entry in [the checker](scripts/check-public.mjs). Never add a general binary or screenshot exception.

Review `git diff --cached` before publishing. The checker cannot establish that a screenshot, free-text note or previous commit is safe to disclose.

## Localizing the interface

Edit the same namespace in `frontend/src/i18n/zh-TW` and `frontend/src/i18n/en`. Use stable semantic keys and interpolate dynamic data with named placeholders. For example, call `monitoringText(language, 'contract.upcoming', { count: days })` and define both `contract.upcoming_one` and `contract.upcoming_other`. Pass user-entered names and monitoring data as values. Keep protocol keys, units and host IDs intact.

Import the typed catalog from the feature that uses it. Each feature ships with both languages, so switching languages needs no translation request. Keep initial dashboard actions in `adminShell` and editor-only labels in `admin` or `zabbix`. Use the shared numeric and timestamp formatters for display. The `app_language` preference still stores `zh` or `en`.

The handbook stores structured articles separately from UI labels. Its IDs are also used for saved administrator edits and must stay stable. Keep access rules and navigation targets in TypeScript.

Run `npm run check:i18n --prefix frontend`, the frontend build and the test suite before submitting. The operator browser test also covers live language changes in the admin editor, help, reload and log shortcuts.
