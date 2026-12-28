# Scene performance and regression checks

## Original local benchmark before integration

The scene now draws connected plugs in two instanced meshes per canvas, picks a single chassis hit box per device and reuses the label layout while the projection is unchanged. Dragging a device updates the layout and connector transforms. The dashboard indexes cables by endpoint and computes compatible free ports in one pass per inventory query.

These baseline figures predate the monitoring and topology branch merge. The comparison uses the 29 commits through `4b7e73c` as the available public history. Counting physical lines under both `src` directories, excluding tests and generated files, gives 28,000 before and 26,980 after. The import route went from 1,175 to 542 lines by sharing floor and rack writes and validating the final state of a merge in the database transaction. Overall production source shrank by 3.6%. The measurements below do not establish a 100× speedup for the application.

## Reproduce

Use Node 24 and the locked packages in an isolated development checkout. The backend suite creates and resets test databases. The browser fixture runs without a server, credentials or a live inventory. It needs Playwright Chromium installed. Run from the repository root.

```sh
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix backend
npm run build --prefix frontend
cd frontend
node scripts/bench-scene.mjs
node scripts/bench-scene.mjs --light
node scripts/bench-scene.mjs --drag
npm test -- src/components/scene/largeRoom.test.ts --reporter=verbose
cd ../backend
node --import tsx ../scripts/bench-pairing.mts
cd ..
python -m pip install z3-solver==4.13.4.0
python scripts/prove.py
```

## Observed performance

The fixture builds the production ThreeCanvas in memory with Vite. It uses an angled view at 960 × 540 in headless Chromium with SwiftShader and reduced motion. Ten racks hold 200 servers with 400 connections. Both versions submitted 102,248 triangles and picked devices 70, 90, 110 and 130 in order. Each timing is a median of 15 hovers after three warmups, running dark before/after and then light after/before on the same machine.

| Measurement | Dark before | Dark after | Light before | Light after |
| --- | ---: | ---: | ---: | ---: |
| Draw calls | 2,674 | 1,076 | 2,674 | 1,076 |
| Pointer dispatch (ms) | 1.1 | 0.5 | 1.1 | 0.5 |
| Scene render callbacks, start to finish (ms) | 14.0 | 6.4 | 14.0 | 5.9 |
| Pointer to submission of correct highlight (ms) | 35.8 | 25.7 | 36.5 | 24.2 |
| Pointer to animation callback after that submission (ms) | 135.9 | 111.8 | 139.5 | 105.7 |

A renderer can submit an old frame before React commits the requested highlight. An initial experiment timing any submission gave 17.0 → 23.5 ms in dark mode and 16.8 → 26.2 ms in light mode. The final fixture checks the highlighted chassis on each submission in both versions. The animation callback includes browser scheduling. Neither callback measures physical display latency. Hardware acceleration, custom models, camera movement and live polling can produce different results.

The pairing benchmark uses six ports per device and two wires per device. It checks every returned device and port, then reports the median of seven measured runs after three warmups. The baseline used the previous panel's filter with `deviceHasFreeCompatiblePort` followed by `freePortsOfType`. The new query uses `compatiblePeers`.

| Devices | Wires | Before (ms) | After (ms) |
| ---: | ---: | ---: | ---: |
| 100 | 200 | 0.652 | 0.095 |
| 1,000 | 2,000 | 40.555 | 0.838 |
| 5,000 | 10,000 | 1,019.530 | 3.692 |

The largest query ran about 276× faster. Separately, a 1,000-label stationary view measured 1.147 ms for forced projection versus 0.00074 ms for reusing the result, averaging 100 cache checks per pose. Moving the camera or changing a label still requires layout. Timing values are observations, never pass/fail thresholds.

## Large scenes and long-running monitors

From `frontend`, run `node scripts/bench-scene.mjs --devices=1000` or use `--devices=5000` on a machine with enough memory. The fixture uses the production scene components and synthetic connections. Chromium renders through SwiftShader. Each cycle checks hover, selection, geometry and texture counts, and WebGL context loss. It reports the JS heap at the end of the cycle. Garbage collection affects individual samples. Geometry counts measure renderer resources, not bytes of video memory. The redraw rate during simulated hover does not measure physical display FPS.

For a 24-hour run, use `node scripts/bench-scene.mjs --devices=1000 --soak=86400`. Use `--soak=259200` for 72 hours. The duration is a minimum in seconds. The last cycle finishes before exit. These runs do not connect to the API. Separately, `dashboardRefresh.test.tsx` advances the status poll through 72 hours on a virtual clock and checks stalled responses, recovery and unmount.

## Dashboard visibility and recovery

After installing both sets of dependencies, building the frontend and installing Playwright Chromium, run from the project root.

```sh
node frontend/e2e/visibility-soak.mjs
node frontend/e2e/visibility-soak.mjs --hours=24
```

Without flags the test runs a one-minute cycle. For a real-time run choose 24 to 72 whole hours. Keep the computer awake, leave the build in place and capture standard output as private JSON Lines. Check the exit code and final `pass` record. An interrupted run is incomplete.

The browser stays on one dashboard backed by a temporary loopback Demo Lab. The harness simulates Page Visibility events with real timers. It does not reproduce operating system background throttling. It checks that hidden tabs send no API reads, visible tabs resume inventory and status reads, and a temporary 503 clears on retry. Long runs alternate every minute, inject one failure per hour and renew the test account session every 12 hours without reloading the scene.

Each sample records the JavaScript heap after garbage collection, WebGL allocations minus explicit deletes, context losses and request counts. The test fails if the visible heap grows by more than 64 MiB over baseline or any tracked WebGL object count grows by more than 64. These are test limits, not measurements of system memory or GPU bytes. A lost context, replaced canvas or missed deadline also fails the run. The separate 72-hour virtual timer test covers repeated status errors and tab switches without waiting for real time.

## Regression coverage

These are generated inputs and enumerated state spaces exercised against the TypeScript code. The history column points to representative changes that motivate the checks.

| Area and history | Properties exercised | Tests |
| --- | --- | --- |
| Selection, navigation and labels · `d20229a`, `d30f777`, `cc4dfd1`, `b375756` | All 243 five-hit sequences over three IDs lock the first. Camera fits and gesture recognition survive aspect changes. Dense rows retain order and positive scales. Cached and fresh projections agree, including after movement and resizing. | `interaction.property.test.ts`, `largeRoom.test.ts`, `bench-scene.mjs` |
| Connections and inspection · `3e5a4d6`, `4b7e73c` | All 128 orientations of a seven-link graph preserve power direction, alternative supplies, network segments and shared peers. Occupancy survives reversal and duplicates. Port transforms follow chassis yaw. Undo retries use the latest recreated ID. | `interaction.property.test.ts`, `pairing.property.test.ts`, `devicePorts.test.ts`, `useDeviceConnections.test.ts` |
| Theme and placement · `b660b65`, `f16b709`, `b375756` | Long pulls toggle once. Cancellation never toggles. Gentle releases stay stable and an occupied slot excludes another bag. Floor and rack drags commit only on release. | `ThemeContext.test.tsx`, `snackMotion.test.ts`, `bench-scene.mjs --drag` |
| Monitoring · `d5d4f18`, `561d0db`, `f3ca984`, `6fc5fc5` | Severity is order-independent. Missing readings remain distinct from zero. Permuting items preserves file-system totals and traffic pairs. Host names, events and pinned keys retain identity. Clock skew and sample-age boundaries preserve classification. | `invariants.property.test.ts`, `inventory.test.ts`, `operations.test.ts` |
| Inventory and accounts · `015d10f`, `819cec4`, `6fc5fc5`, `4b7e73c` | A slot oracle checks all pairs of spans up to 4U in racks up to 6U. Invalid imports roll back. Omitted fields survive merge. Preview counts invert on swapping snapshots. Revocation holds for four account changes across twelve GET routes. Each qualifying device occurs once in the priority list. | `invariants.property.test.ts`, `importExport.test.ts`, `inventory.test.ts`, `auth.test.ts`, `operations.test.ts` |

## Counterexamples and proof scope

* A selected top label near the viewport edge could give the compressed stack a negative span. The layout now keeps the packed rows when the proposed endpoints cross.
* Room and rack pairs `("North::A","B")` and `("North","A::B")` used the same legacy lookup key. The importer now uses structural keys and skips ambiguous matches. The preview also distinguishes bag keys `("a/room","bag")` and `("a","room/bag")`.
* At the maximum safe integer, adding the device height before subtracting one could round an overflowing placement back into the rack. Compute the inclusive end from the zero-based start and reject unsafe integers.
* An unrecognized cached status such as `constructor` could enter severity aggregation. It now maps to UNKNOWN. Invalid contract dates return a validation error and preserve the snapshot.
* A chassis press stopped propagation before the floor drag handler could see it. The shared hit box now owns the gesture for both mounting modes. The browser check also covers cancellation and a fresh drag immediately afterwards.

`scripts/prove.py` checks that each premise set is satisfiable and then asks Z3 for a counterexample to each conclusion. It establishes 18 statements about interval separation, selection locks, severity ranks, occupancy, label compression, outage partitioning, priority counts and yaw in integer, Boolean and exact real models. It also requires witnesses for the old negative scale and a hypothetical one-sided occupancy check. The latter illustrates why both ends of a wire matter.

The models assume sorted intervals, unique IDs for priority rows, valid ranks, a positive packed span and a unit rotation. They do not verify arbitrary JavaScript arithmetic, browser rendering, database isolation or the full graph algorithm. Generated tests connect these rules to selected real code paths. There is no complete historical bug ledger. Panel animation seams, responsive toolbar layout, Compose startup races, live monitoring failures and behavior before the initial public release remain outside the generated coverage.
