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
python3 -B scripts/recovery_test.py
python3 -B scripts/deploy_ui_test.py
npm run build --prefix backend
npm run build --prefix frontend
npm test --prefix backend
npm test --prefix frontend
```

## Browser acceptance

The Check workflow runs all three browser tests on pushes and pull requests.
It uses the built UI, a temporary SQLite database per test, and Chromium with
software rendering. The tests block browser requests outside their loopback servers.
CI runs the dense room once with `TWIN_STRESS_REPEATS=1`.

To reproduce the checks locally, build with the default frontend environment
(Traditional Chinese, no custom title). Install the browser once from
`frontend` with `npx --no-install playwright install --only-shell chromium`.
On Linux, add `--with-deps` to install the system libraries. Run the checks
from the repository root.

```sh
node frontend/e2e/demo-smoke.mjs
node frontend/e2e/operator-clarity.mjs
node frontend/e2e/topology-large-room.mjs
```

To use an already installed compatible browser, set `TWIN_CHROMIUM_EXECUTABLE` to its
executable path instead. The Demo Lab smoke test uses random test credentials
and no Zabbix connection. It checks the pre-login JavaScript
and CSS budgets (350 KiB and 32 KiB decoded), desktop and mobile layouts, WebGL interactions,
rapid selection with reduced motion, keyboard controls, alert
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

A language contribution can consist entirely of JSON files. See the [two-file example](README.md#add-a-language-pack). Use a canonical locale directory name such as `ja`, `zh-CN` or `pt-BR`. The folder supplies the language tag. In `locale.json`, provide the language's own `name` and an optional two-letter uppercase `region` to override its default flag. The legacy preference `zh` is reserved for `zh-TW`.

### Translating a pack

- Use [English](frontend/src/i18n/en) as the reference for file names and keys. Supply at least one message or handbook article. Both built-in packs stay complete. Extra packs may omit files or individual keys. Omit untranslated entries instead of writing blank strings.
- Keep the flat keys and named placeholders such as `{{count}}` unchanged. Translate the surrounding words. Use plain text. Preserve host names, identifiers and monitoring expressions.
- For a plural message, include the cardinal categories of the target locale. Run `node -p "new Intl.PluralRules('ja').resolvedOptions().pluralCategories"` to list them. For example, Japanese can supply `"contract.upcoming_other": "期限まであと {{count}} 日"` in `monitoring.json`. Additional plural forms use the same variables as the English `_other` message.
- `guide.json` contains help controls. `tours.json` contains guided steps. In `handbook.json`, translate whole articles under the same section IDs with a `title`, `control` and a nonempty array of `points`. A missing article uses the English version, including saved edits. The administrator editor retains its existing English and Traditional Chinese fields.
- The saved user choice takes priority over the build setting `VITE_DEFAULT_LANGUAGE`, then browser preferences, then Traditional Chinese. A removed language is ignored. Test detection in a fresh browser profile without a configured default.

### Checking your changes

From the repository root, install dependencies with `npm ci --prefix frontend`, then run

```sh
npm run check:i18n --prefix frontend
npm run build --prefix frontend
npm test --prefix frontend
```

Rebuild after adding or removing a pack. Verify both language controls, reload, open Help and run a tour. Check a missing translation in English. Submit only your pack folder in a translation PR. CI checks duplicate keys, unsupported files, placeholders, plural forms and article structure.

When adding a feature, define keys in both built-in catalogs first. Import the typed translator for the feature and pass the active locale explicitly. Use `monitoringText(language, 'contract.upcoming', { count: days })` for dynamic copy, or `toursText.message(key)` for a label evaluated later. Keep navigation, permission rules and stored article IDs independent of translated text.

## Inventory and monitoring

The dashboard requests `/api/rooms?view=dashboard`. It keeps the static room layout by version and sends the last version on subsequent polls. A response can omit the layout only when the version matches. The telemetry overlay retains alert, search and device summaries. The selected device loads full metrics separately and is included in subsequent updates. The original rooms endpoint still returns a full array for existing clients.

Test a telemetry-only refresh, a layout change, rapid selection and an expired session when modifying this path. Geometry calculations must depend on layout, selection and cables. Keep live status and hover feedback separate.

Administrative delete commands use a server-held snapshot of affected assets, cables and interface aliases. Restore requires the original administrator and an unchanged inventory. History is session-scoped and bounded to 30 minutes, 100 entries and 32 MiB per server process. A restart discards it. Export a backup before bulk changes.

The flag shows the active language. The two built-in languages have a direct toggle. With three or more packs, the flag opens a list with the current language checked. Verify the flag changes only after a pack loads successfully.
