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

### Open topology directly

Find a device with recorded cables, press Shift+Enter, or tap the **2D** action
next to the search field. The map opens without changing the selected 3D device
or camera. Choose **Locate in 3D** when you actually need to move there.
Regular Enter still opens the standard device details.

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
aggregate score. Set `TWIN_STRESS_DIRECT=1` to compare the candidate shortcut
against the original details-then-map path, and `TWIN_REDUCED_MOTION=no-preference`
to compare with animation enabled. Use result-to-map for a like-for-like operator
outcome; the paths do not have the same number of intermediate states. Set `TWIN_STRESS_REPEATS=1` with `TWIN_STRESS_EVIDENCE_DIR=.run/topology-images`
for a separate PNG capture pass; do not time that capture as a comparison. Keep
reports and temporary screenshots outside the tracked tree.

### Switch aliases and time presentation

After building, run `node frontend/e2e/operator-clarity.mjs` against a new
disconnected Demo Lab. It checks authorized rename / restore, original label
and metric key retention, a real read-only session, persisted values, and exact
history timestamps on desktop and in touch mode. Set `TWIN_EVIDENCE_DIR` to
retain original PNGs and their checkpoint manifest.

## Evidence gates for changes to core workflows

The goal is for an operator to identify the right device, understand its status or
connections, and act without losing context. Keep the main path short; reveal raw
identifiers, exact timestamps and technical details where they help verification.

1. **Compare before integrating.** Pin the baseline commit, choose one operator task,
   give each candidate a separate worktree, and decide what would count as an
   improvement before reading results. Compare small alternatives first; don't keep
   extra controls or architecture unless they beat the simpler option on evidence.
2. **Keep the rules that must not change explicit.** A device ID survives refresh,
   independent peers keep distinct ports, topology preserves cable directions and
   partition membership, a return action restores the previous context, and a
   stale response must not overwrite a newer selection. Aliases never replace the
   IDs used to fetch original telemetry. Separate expected behavior from
   performance goals.
3. **Prove behavior by replay.** Use disconnected fixtures with ordinary operator
   actions. Put failing generated cases into permanent tests and record the seed,
   case number, inputs and expected output. A passing finite suite is evidence,
   not a mathematical proof. Keep generated model cases inside the test process.
4. **Measure the complete workflow and its parts.** Capture search, selection,
   trusted input up to the resulting DOM, and the subsequent frame opportunity;
   do not equate them with GPU presentation. Test ambient motion and reduced motion,
   cold and settled conditions, using identical data and alternating candidate order.
   Separate screenshots from latency runs. Preserve raw timing ranges when too
   variable for a speed claim.
5. **Verify the built candidate before publishing.** Clean build, full regression,
   desktop keyboard, mobile touch, API responses and logs, plus screenshots labelled
   with revision, viewport and scenario. Keep production Zabbix and customer
   screenshots out of this process. Disk, GPU and CI checks are named separately;
   skipped or inconclusive checks never count as passes.

The topology model runs 10,000 cases by default with seed `20261217`. Each failure
prints its fixture and an exact replay command. To run one example:

```sh
TWIN_TOPOLOGY_SEED=20261217 TWIN_TOPOLOGY_CASE=3141 \
  npm test --prefix frontend -- src/lib/connectionGraph.properties.test.ts
```

**給維運的判定準則：** 先顯示操作結果，再顯示技術細節；用顏色、文字與鍵盤焦點清楚保留目前位置。
先選同一條真實操作路徑，再做平行候選，只有經驗證的版本整合。大規模案例用本機模型和合成機房，
記錄可重播的種子與反例；實機沒有量測，不寫成效能保證。不為了湊數降低資訊、控制或測試品質。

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
