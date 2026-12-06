# Atlas renderer performance notes

> Historical baseline: the measurements below predate schema v3 and the structural removal of war fog. Current builds have no fog controls, masks, visibility channel, or fog render pass; `/renderer-stage5-benchmark.html` now runs only PNG export stress, and the Stage 5.5/asset benchmarks use fog-free scenes. Do not treat historical fog timings as measurements of the current renderer.

## Current fog-free verification

An earlier fog-free Stage 5.5 matrix was run in Chromium 150 / Electron 43.7.7 on Windows x64 with three repeats of 20 measured frames after five warmups, using a 960 × 640 viewport over a 2,400 × 1,800 map. The representative assets/lights/walls case measured **2.1 / 2.5 / 7.4 ms** median/p95/p99; the dense 778-object case measured **3.7 / 4.0 / 11.5 ms**. These timings are not a controlled before/after comparison and measure synchronous Canvas submission rather than GPU completion or physical pointer latency.

The PNG stress harness was rerun on 28/10/2026 for 1,400 × 1,000, 2,400 × 1,800, 8,200 × 1,200, and 256 × 8,200 exports. All four decoded dimensions and progress-band totals matched expectations; the sampled seam pixels were identical to the Canvas reference (maximum channel delta 0), and no viewport cache tiles were created or reused. Elapsed times were 32.4, 83.0, 149.4, and 129.2 ms respectively. These are single-run local timings, not universal performance guarantees or a controlled optimization comparison.

## Pre-WebGL stabilization follow-up (2026-11-01)

### Selective visibility and day/night shadow-mask updates

A synthetic 2,000 × 1,200 scene used 100 lights, 500 blockers, and day/night lighting. After warm-up, ten static frames averaged 8.48 ms (8.2 ms median; 10.2 ms p95 and maximum). Changing the day/night transition took 7.6 ms. Moving a light took 8.4 ms and rebuilt one visibility result while reusing 99. A nearby blocker move took 14.2 ms, rebuilding two light visibilities and reusing 98; a remote blocker move took 11 ms, rebuilding none and reusing all 100. Earlier readings from the same synthetic setup were 115.2 ms and 72.9 ms for the nearby and remote blocker cases. These are synchronous local render timings, not physical input latency or GPU completion.

The day/night mask now patches the changed region with a blur margin and keeps unaffected pixels. Against full mask reconstruction, the nearby case was pixel-identical; the remote case differed at 232 pixels by no more than one channel level. The selective-visibility regression also compares affected and unaffected lights. `performance.memory` ranged from about 36.8 MB to 102.5 MB during the stress run, while the estimated renderer cache reached about 11.2 MB; these are transient JavaScript-heap/cache estimates, not total-process or GPU memory and not a leak measurement.

### Terrain-blend preview and lighting composition

Terrain previews with active lighting are now drawn at their layer position before the lighting pass, matching the composition used after rasterization. Unlit previews retain the existing overlay/cache path. A browser regression compares an interior pixel in the preview and definitive raster under night lighting (maximum channel delta 4), then compares the corresponding exported PNG pixel with the definitive raster (maximum delta 1). In an editor smoke check with dynamic lighting active, the sampled preview and committed pixel were identical. The preview remains half-resolution; these focused pixel checks do not claim whole-image identity.

The complete browser suite completed **135/135 tests** on a visible Chromium page on 2026-11-01: 91 synchronous and all 44 asynchronous tests, with no failures or skipped/pending cases. Since the earlier 131-test run, the wall-topology follow-up added endpoint-tolerance/cycle/rollback checks, shared-node and opening movement, relation cleanup, and a connected-wall PNG test that places the joint on a tile boundary at 2× output. The earlier 131/131 result remains the baseline before that follow-up. Compared with the README's historical 117-test record, the intervening 12-test delta is documented only by subsystem groups in the available records (walls/textures, PNG/assets, terrain/eraser, stamps, and lighting); this workspace has no Git metadata to establish an exact historical test-by-test diff. Manual checks in the retained local test project covered incremental stamp feedback with `blocksLight` both enabled and disabled, distribution undo/redo, a 96 px terrain-eraser gesture with undo/redo, terrain/path noise-color persistence, wall connection/disconnection, cancel, undo/redo, save/reopen, and door/window auto-linking. Endpoint movement with linked openings is covered by the automated topology test, not a separate manual UI check. These checks do not cover every requested brush size, density, shape, speed, or boundary case. A full-map visual comparison of smart-blend preview versus PNG export, and the remaining manual matrices, are still outstanding.

The first wall-topology increment adds metadata validation and stable IDs during wall creation/copy/Prefab insertion. The second adds explicit endpoint editing, a centralized 14-map-pixel snap tolerance, shared-node movement, and linked-opening updates. Cycle checking builds a temporary adjacency map for the current wall graph; topology validation still runs after edits. There is no dedicated performance benchmark for large wall graphs or pointer-move latency, so no editor FPS or interaction-latency claim is made. Existing illumination timings and the angular-index microbenchmark do not measure either topology increment.

## Angular candidate index for light occlusion

The confirmed blocker-heavy cost was the ray-casting loop in `visibilityPolygon`: every endpoint/sample ray tested every segment, yielding work proportional to rays × blockers. The existing 16 px grid still filters blocker bounds near the light; an angular index now narrows each ray to segments whose endpoint-angle interval can reach it. Every candidate still goes through the unchanged exact segment-intersection test, with conservative one-bin padding. Segments that pass through the light are shared candidates for all angles. Index construction is capped at `max(65,536, 64 × segment count)` bin entries and falls back to the original direct loop if that cap or the global-segment threshold is exceeded; geometries below the existing indexing threshold also retain the direct path. The angular buckets are temporary to a polygon cache miss, so no additional persistent per-light cache is retained. Diagnostics record spatial cells/entries, angular entries/fallbacks, and ray queries/candidates. No asset, blocker, or visibility-polygon cache is invalidated just by adding a light.

The initial one-off complex scene had 43 objects (12 blocking images, 30 walls, four alpha assets, and one light), 10,368 expanded blocker segments and 854 extracted alpha segments. Its first render took **1,499.9 ms**, of which **1,473.3 ms** was `cachedVisibilityPolygon`; blocker creation itself took 7.9 ms. This was the diagnostic sample that identified the ray loop, not a repeated baseline. The same complete scene was not re-created for an after measurement, so the result below is the controlled direct-versus-angular comparison for the algorithm, not a claimed 20× end-to-end editor improvement.

A controlled side-by-side geometry benchmark used 10,368 deterministic short blocker segments, radius 700, and 96 circle samples (62,304 total rays). Both paths processed the same segments and ray angles in five alternating runs in Chromium 150 / Electron 43.7.7:

| Method | Median | p95 | Samples |
|---|---:|---:|---:|
| Direct ray × all-segments reference | 5,515.3 ms | 8,872.9 ms | 5,536.3; 5,515.3; 5,424.7; 8,872.9; 4,830.0 |
| Angular-bin candidate index | 273.3 ms | 274.1 ms | 274.1; 268.0; 273.7; 273.3; 265.4 |

The angular index examined 1.67% as many segment candidates and built 353,576 bin entries; all index construction is included in the indexed timing. Maximum vertex-position difference was 0 in this fixture. Median geometry time was about 20.2× lower in this highly blocker-dense fixture. This is a deterministic geometry microbenchmark, not a full editor input-to-feedback measurement, and is not representative of every map. The direct p95 is dominated by one slow sample; report it as observed rather than as a stable latency bound.

The current Stage 5.5 renderer matrix also completed after the change (five warmups and 60 measured Canvas submissions per scenario). In this matrix, local blocker sets stayed below the 256-segment angular-index threshold, so it checks the ordinary/sparse renderer path rather than exercising the dense-ray optimization. The 24-light/180-wall case built 720 blocker segments and measured 3.7 / 4.5 ms median/p95; the dense 48-light/260-wall case built 2,080 blocker segments and measured 6.8 / 7.3 ms median/p95. Neither scenario created an angular index. There is no matched historical run of these exact source bytes, so these results do not establish an end-to-end before/after speedup. They measure synchronous Canvas submission, not GPU completion or physical input latency. The separate microbenchmark provides the controlled algorithm comparison.

## Persisted terrain and cartographic paths

Terrain brush gestures are now composed into authoritative 512 × 512 PNG tiles in the project model; viewport-decoded images remain a separate, discardable cache. The browser regression suite verifies painting across a tile boundary, rebuilding after cache invalidation, legacy-stroke migration, undo/redo, and high-resolution export. The path renderer additionally has distinct blended and deterministic worn edges, and the editor supports anchor-based and freehand path creation.

The browser suite also performs a real IndexedDB write, aborts a separate transaction, closes and reopens the database, reloads a project with raster terrain, an asset, a rasterized freehand path, a Bézier path and noise-pattern metadata, and exports the reopened project. Its 2× export-versus-viewport pixel comparison uses 128 px bands and waits for all persisted path tiles to decode before drawing the viewport reference, so the intentional vector fallback during image loading is not mistaken for a steady-state rendering difference. A prior strict exact-pixel check showed a maximum channel delta of 22 across 3,152 of 307,200 pixels (about 1.03%), confined to the stroked-path bounds; representative stroke-interior samples matched. The regression criterion therefore permits at most 24 channel levels, no more than 2% differing pixels, and at most 1 level at those interior samples, accommodating Canvas edge antialiasing without accepting a fill mismatch. Noise PNGs are loaded from the local manifest, validated before decode, cached under a 32 MiB estimated target, and loaded before export; absent/invalid patterns warn and use the renderer fallback. The integrated Chromium suite passed 80/80 in a historical run, including explicit Bézier handle persistence/validation. An earlier 95/95 run on 28/10/2026 added persisted v1 migration and history-cap regressions; it predates the latest tests and fixes below. These are functional validations, not a quota/full-disk test or reload-the-entire-page test.

New freehand roads/rivers retain their normalized editable point geometry and persist an additional object-local PNG surface in 512 × 512 tiles. Bézier-created and legacy paths stay vector. Styling and resize operations regenerate the immutable raster payload; move/rotation reuse it through the object's transform. The renderer decodes only tiles intersecting each viewport/export mosaic and releases the export's decoded path-tile images after each completed band. A synthetic 950 px road crosses the 512 px tile boundary; after JSON reopen, its raster is compared with the vector reference on a 1,100 × 300 map. The regression permits at most 3% differing pixels, delta 24, and delta 2 at sampled path-interior pixels to accommodate Canvas antialiasing/compositing; these are bounds for this fixture, not a general guarantee of identical appearance. Freehand paths composite independently over the map background, while Bézier and legacy paths retain their prior compositing behavior. **Different path objects also composite independently:** same-type connected/overlapping road or river objects are not geometrically united, and alpha may accumulate at crossings. A 28/10/2026 pixel probe remains recorded in [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md); this is a known cartographic rendering limitation, not a persistence failure. Path raster payloads are limited to 40,000 tiles, 100 MiB and 5 million point/tile intersections; each decoded 512² tile costs an estimated 1 MiB, and export estimates up to 40 MiB for the working set. The tests include path raster serialization/validation, undo/redo, restyling, high-resolution export and a real IndexedDB close/reopen/export case. No broad interaction or large-map path benchmark has been run.

Alpha occlusion now samples at most 256 × 256 cells (up from 64 × 64) and caps generated geometry at 8,192 segments; a more complex silhouette falls back to the asset bounds rather than creating unbounded geometry. The object properties panel explains that fallback, and canvas-read failures are reported in the console. In an integrated Chromium run, a synthetic 1,024 × 1,024 ring (784 output segments) took a median 17.1 ms over five runs at a 256-cell cap, versus 16.7 ms at 64 and 33.4 ms at 512. These single-case numbers include browser canvas readback and are not general performance guarantees. Tests confirm that a one-pixel feature in a 512 × 512 source remains represented and that a highly fragmented silhouette triggers the segment cap.

No matched before/after timing, median/p95 benchmark, or repeated-edit memory profile has been collected for alpha-contour extraction itself. The historical renderer and export timings above are not a baseline for that rasterization cost. Noise-pattern viewer timings are local single-frame diagnostics, not renderer benchmarks or total-process-memory measurements.

## Local noise-pattern and brush inspection

The browser viewer inspected all four generated 256 × 256 RGBA patterns, their repeat preview, and terrain/path composition through the production Canvas renderer. Its diagnostic mean RGB difference between opposite edges was:

| Pattern | Left/right | Top/bottom |
|---|---:|---:|
| Terrain grain | 0.3 | 0.3 |
| Water ripple | 2.9 | 1.7 |
| Erosion | 2.0 | 3.1 |
| Soft cloud | 0.2 | 0.3 |

Values are averages of adjacent outermost source pixels from one Chromium run; they help locate likely seams but do not prove seamlessness after arbitrary transforms or antialiasing. The original ripple generator used a non-integral horizontal/vertical period; the visual diagnostic measured 11.6 / 3.5 before correction. The local generator now uses five horizontal and three vertical cycles per 256 px tile, reducing the observed averages to 2.9 / 1.7. The eight-preset gallery was rendered with identical trajectories, fixed seeds and settings, both with and without the erosion pattern; screenshots were visually spot-checked. This was not a complete per-preset stress matrix across speeds, tile boundaries, zooms, history and exported pixels, so formal preset review remains open.

## Current implementation audit — 28/10/2026

The following statements were checked against the current source and the completed browser suite. The workspace has no Git metadata, so this run is identified by its date and test command rather than a commit.

- **Light occlusion and cache invalidation — confirmed.** `blocksLight`, geometry, alpha-occlusion inputs, door/window state and `lightPasses` feed the blocker signature. The renderer filters objects and openings on hidden layers before building light geometry; changing `blocksLight` rebuilds dependent blocker/visibility results without clearing terrain or image caches. Doors, windows and their light-passing exceptions retain their existing behavior. Images/tokens, polygons, lines, drawing strokes and terrain are eligible types; incompatible types are ignored by bulk editing. There is no active `vision` channel: `blocksVision` references in old benchmark sections are historical and legacy project fields are removed by migration/validation.
- **Batch editing and stamps — confirmed functionally, not benchmarked.** Multi-selection presents an explicit mixed state and applies the light flag through one history operation; the no-op path preserves the existing object array. The Carimbo option is available before insertion after selecting an asset and is copied onto each new image instance, independently of prior instances. Tests exercise mixed/unsupported/locked selections, single undo/redo, IndexedDB close/reopen, independent stamp-instance flags and PNG lighting output. A browser UI smoke check exercised the mixed-state control, a real bulk action, undo/redo and stamp insertion with the option on/off.
- **Persistence, project switching and PNG — partial evidence.** The relevant autosave and editor-reset paths are present, and tests cover IndexedDB reopen and PNG rendering. The exporter renders from project state in overlapped bands and does not consume viewport tiles; a hidden document now yields via `setTimeout` rather than waiting on a suspended `requestAnimationFrame`. This prevents a backgrounded export from stalling at a band boundary. Quota exhaustion, prolonged project-switch races and forced Blob/encoder failures were not injected in this audit.
- **Terrain cache — confirmed with scoped evidence.** The viewport cache is derived and discardable; the project model remains authoritative, tiles can be reconstructed after invalidation, and PNG export uses source data rather than viewport cache tiles. Existing regional invalidation and reconstruction tests pass. Memory values remain estimates, and the available synthetic benchmarks do not establish improvement in representative dense maps.
- **Test result — current intervention.** `/tests.html` completed **110/110**; `tools/scripts/check-js.cmd` passed. The previous stalled run and the historical 95/95, 102/102, 105/105, and 106/106 results refer to different test revisions. The full suite includes automated unit/integration regressions, but it does not replace large-map visual review or quota/lifecycle testing.
- **Batch-planner microbenchmark — limited synthetic evidence.** In local integrated Chromium 150.0.7871.250 / Electron 43.7.7 (Windows x64), the same 10,000-image scene with 40 selected items was run after five warmups for 30 samples. Simulating 40 sequential single-item plans took 5.9 / 7.2 / 7.8 ms median/p95/p99; one batch plan took 0.2 / 0.3 / 0.4 ms. This compares planner work on identical input, not two source revisions, and excludes snapshot cloning/history, renderer execution, autosave, and UI interaction. It does not measure `blockingSegments` rebuild or invalidation counts.
- **Performance limitation.** No matched end-to-end before/after benchmark of batch-edit latency, blocker-build count, or cache invalidations was collected. The 2.1 / 2.5 / 7.4 ms and 3.7 / 4.0 / 11.5 ms figures above are separate fog-free renderer submissions, not batch-edit measurements and not proof of optimization.

> The remaining sections are an archived record of the renderer before fog removal. References there to fog controls, inputs, code paths, or timings describe the historical build only and are not current editor functionality.

## Measurement method

The historical measurements below were taken before fog removal. Their deterministic synthetic scene used a 2,400 × 1,800 world, a 960 × 640 viewport at zoom 0.55, 414 objects (180 walls, 210 drawing strokes, 24 lights), six layers, 28 fog regions, and 12 manual fog strokes. Five warm-up renders preceded each set of 30 timed renders. Times were wall-clock `performance.now()` measurements, not a target-FPS claim.

These measurements describe this browser and machine only. Canvas/GPU scheduling, background work, and browser load introduce noise; compare repeated runs of this same scene rather than treating a single run as a universal benchmark.

## Baseline and instrumentation profile

| Run | Diagnostics | Median render | p95 render | Notes |
|---|---:|---:|---:|---|
| Initial reference | Off (instrumentation not yet present) | 35.30 ms | 59.50 ms | First recorded set; 30 frames |
| Instrumented code, baseline scene | Off | 29.00 ms | 32.90 ms | Same scene builder; separate run |
| Instrumented code, baseline scene | On | 28.00 ms | 32.20 ms | Instrumentation-on sample; not evidence of a speedup |
| Per-render blocker reuse | Off | 16.60 ms | 23.30 ms | Repeated geometry signatures reduced from 8 to 1 per frame |
| Visibility cache key by obstacle-set identity | Off | 12.10 ms | 15.00 ms | Same scene builder; subsequent run |
| Fog-candidate rollback check, before scene-index experiment | On | 13.10 ms | 14.10 ms | Fresh browser page; deterministic 414-object scene |
| Final current code after scene-index rollback | On | 18.10 ms | 29.90 ms | Same generator; noisy run, not evidence of a regression |

The first and later samples varied materially, so the first reference is retained as historical context, not used to claim improvement. The matched diagnostics-off/on samples are close enough that these runs do not show a measurable instrumentation penalty, but are not a controlled statistical overhead study. The two optimization runs use the same synthetic scene and 30-frame procedure; the observed median changed from 29.00 ms to 16.60 ms after per-render blocker reuse, then to 12.10 ms after eliminating repeated obstacle-coordinate serialization from visibility-cache keys. These are measured results for this workload, not a guaranteed improvement for other maps.

The diagnostics-on run measured the following aggregate work over 30 frames:

| Phase/counter | Observed |
|---|---:|
| `renderMap` mean / p95 | 28.40 ms / 32.20 ms |
| `drawFog` mean | 24.48 ms |
| `drawAutomaticFog` mean | 7.13 ms |
| `drawMapContent` inclusive mean | 52.62 ms |
| Fog-triggered base-scene redraws | 210 (7 per frame) |
| Blocking-geometry signature calls | 240 (8 per frame) |
| Visibility-cache hits | 5,040 |
| Spatial-index candidates accumulated | 584,160 |

Phase times are inclusive: `drawFog` includes its redraw callbacks, and `drawMapContent` includes nested compositions. Do not add these phase values together. The data points to repeated fog compositing as the main measured cost in this scene and repeated geometry signature checks as a secondary cost. The query/candidate totals are workloads, not durations.

## Diagnostics

Open the editor with `?rendererDebug=1` to enable aggregated diagnostics. `window.AtlasRendererDiagnostics.get()` returns counters, bounded rolling phase samples (including median-independent p95), cache entry counts, and a rough raster/geometry memory estimate. `window.AtlasRendererDiagnostics.reset()` clears counters and samples. Diagnostics are off by default; there is no per-frame console logging. Estimated cache bytes omit substantial JavaScript object overhead and are not a process-memory measurement.

## Stage results

## Geometry-stage profile

After per-render blocker reuse, the same diagnostics-on run recorded 30 signature calculations in 30 frames instead of 240; 210 subsequent blocker requests in those frames were served from the render-local cache. The bounded visibility cache still used 21 entries in this scene.

Changing the visibility-cache key to `(obstacle-set identity, exact origin, exact radius)` removed the per-light coordinate-string serialization while retaining the 128-entry LRU limit. In the diagnostics-on run, `cachedVisibilityPolygon` averaged 0.009 ms per call, compared with 0.034 ms before that change. The filter/index phase remained approximately 0.008 ms per query. New obstacle arrays are produced when the geometry signature changes, so their identity cannot reuse visibility results from prior geometry.

## Fog composition decision

The diagnostics run found 210 fog-triggered base-scene redraws over 30 frames (7 per frame); `drawFog` averaged 24.48 ms before geometry-stage optimization. An ephemeral viewport-sized base-scene bitmap was prototyped to share the composition among reveal masks. It changed 860 pixels across the tested 320 × 240 image, with a maximum channel delta of 36, concentrated around clipped fog boundaries. The prototype was removed to preserve exact Canvas 2D output. A direct comparison after rollback and the later scene-preparation experiment reported zero differing channels, zero differing pixels, and zero maximum channel delta against the original renderer for the reference map.

## Derived-scene preparation decision

A per-render scene index (ordered layers, objects by layer/type, assets by ID, and memoized bounds) was evaluated and then removed. On the deterministic 414-object scene, the pre-change check was 13.10 ms median / 14.10 ms p95 with diagnostics enabled. Repeated candidate runs were 14.9–15.5 ms median / 25.9–30.5 ms p95. The final post-rollback check was 18.10 ms / 29.90 ms, showing material run-to-run variance even after the candidate was removed. The samples do not establish a reliable benefit or regression, so the index was not retained. The existing small-map path and its allocation pattern remain unchanged; a better isolated A/B harness is needed before revisiting derived-scene caches.

## Interaction and history assessment

The historical scheduler kept one pending `requestAnimationFrame` and aggregated schedule/coalescing/execution counters when diagnostics were enabled. Pointer-move handling consumed browser-coalesced samples for draw, terrain, erase, and fog strokes, then interpolated between points before updating the document. The current editor has no fog input path; the scheduler and remaining pointer handlers continue to interpolate active drawing and terrain tools. No evidence justified a spatial hit-test index, and object hit testing currently runs on pointer-down rather than every pointer-move.

`DocumentHistory.record()` currently compares serialized snapshots, then stores two structured clones. A browser measurement on the 414-object/6-layer fixture over 30 history records observed a 2.60 ms median and 3.90 ms p95 per `record()` call (the creation of the `before` snapshot was outside the timed interval). This workload did not justify a riskier command/patch-history migration. Autosave remains debounced by the existing 1,200 ms timer.

Additional repeated runs and changes will be appended here. The original project is retained as `atlas-original-20261020.zip` in the session files for recovery.

## PixiJS proof-of-concept comparison

One browser run was recorded with the local equivalence page after the PixiJS adapter and fixture were integrated. Environment: Windows x64, VS Code integrated Chromium 150.0.7871.250 / Electron 43.7.7. The scene was the same `.atlas.json` project, plus one deterministic 24 × 24 sprite, six layers, and a 640 × 400 viewport at 1.25 zoom. Each backend received five warm-up renders and 30 timed renders; `performance.now()` measured synchronous submission only.

| Backend | Median | p95 | Mean | Initialization |
|---|---:|---:|---:|---:|
| Canvas 2D reference | 0.000 ms | 0.100 ms | 0.043 ms | Already initialized |
| PixiJS 8.22.0 PoC | 0.200 ms | 0.300 ms | 0.217 ms | 42.7 ms |

The Canvas median is below the timer's observed 0.1 ms resolution and should be read as approximately zero at this precision, not as a precise 0.000 ms cost. The Pixi sprite decoded in 25 ms in this run. Its 2,304-byte RGBA estimate covers the decoded 24 × 24 source pixels only, not GPU allocations or renderer overhead.

The comparison reported 11,140 changed pixels (4.352% of 640 × 400), 28,950 changed channels, maximum channel delta 255, and a changed-pixel bounding box from x=29 to 555 and y=19 to 345. These differences are visible and are not treated as equivalent. PixiJS renders a limited subset with different rasterization/composition; the Canvas renderer remains authoritative. This single, small-scene run does not demonstrate that either backend is generally faster.

The app was also opened with `?renderer=pixi`: the experimental canvas initialized, the existing editor camera updated Pixi coordinates during a space-drag pan, and the demo project composed its six layers. A separately induced Pixi module-load failure left Canvas 2D visible and reported the fallback. These are functional smoke checks, not a continuous-motion latency study.

Automated browser regression after the renderer integration: **46/46 tests passed**, including hex geometry/snapping, Pixi layer/sprite/camera/grid behavior, exact Canvas-adapter pixel check, lighting/fog regressions, and tiled PNG export. No cross-backend test covers the complete lighting, occlusion, fog, terrain, text, or editor-overlay feature set.

Not measured: interaction latency distribution during sustained pan/zoom, process heap or total GPU memory, GPU completion time, multi-run confidence intervals, asset churn across repeated project switches, and large-map Pixi performance. The comparison tool's frame times do not include asynchronous GPU completion. Repeat the run in a dedicated benchmark environment before making backend-promotion or performance claims.

## Hex-grid geometry comparison

After fixing the pointy-top cell geometry, both renderers use the same clipped world-space line segments. A controlled grid-only comparison used a 1,400 × 1,000 map, 48 px side length, and 640 × 400 viewport at 100% zoom. The raw images differed in 12,994 pixels / 38,761 channels; maximum channel delta was 182 at the map's top-left border. Excluding a three-pixel viewport border, 11,680 pixels differed, 25 had a maximum channel delta above 32, and the maximum interior delta was 54. These values are reported without an accepted tolerance; Canvas 2D remains authoritative.

The visual development page also rendered the 1,800 × 1,200 map with 48 px hexes at 0.38×, 0.456×, and 0.317× zoom, then panned the camera. Both viewports followed the same global-origin geometry; the Pixi diagnostic reported no unsupported grid feature. This was a visual/functional smoke check, not a timing benchmark.

## Regional viewport tile-cache experiment

The opt-in Canvas viewport cache is a bounded experiment, not the default renderer path. Enable it for local comparison with `?viewportCache=1`; without that query parameter, the existing Canvas composition is unchanged. The PNG exporter remains a separate full-map, tiled/banded path and does not consume viewport tiles.

The candidate uses 256 × 256 world-coordinate tiles with 16 px bleed, a 128-entry LRU limit, and a 32 MiB estimated-raster limit. Each entry is a canvas; eviction and explicit cache clearing shrink its backing store. No storage is allocated for the full map. The cache is eligible only for editor viewports at zoom 1, pixel-aligned camera coordinates, DPR 1–2, solid-color backgrounds, and vector draw/line/polygon content on drawing layers. Assets, terrain, dynamic lighting, fog, walls/occlusion, textured polygon fills, day/night effects, other zooms, and non-editor rendering use the reference path. Selection, previews, cursors, grid, and other editor overlays are composed outside the cached content.

Since editor mutations are not centralized, signatures are rebuilt from currently visible world-space tiles and serialized eligible objects on every eligible render. Object bounds plus stroke padding identify affected tiles; a change to dimensions, background, or layer order/visibility/opacity changes the global signature. This detects direct mutation, undo/redo, removal, and restoration without relying on every command to send an invalidation event. More complex content bypasses the candidate instead of sharing an unsafe cache.

### Reproducible A/B result

Run `/renderer-cache-benchmark.html` locally. The deterministic harness uses five warm-up frames and 20 measured frames per scenario, repeated three times. It reports median and p95 synchronous Canvas submission time; it does not measure GPU completion. Environment: Windows x64, VS Code 1.142.0 integrated Chromium 150.0.7871.250 / Electron 43.7.7. Viewport: 960 × 640. Results are milliseconds; each cell is `median / p95`, reference first and cache second.

| Scene | Scenario | Reference | Cache candidate |
|---|---|---:|---:|
| 210 strokes, 2,400 × 1,800 | Static | 0.3 / 0.4 | 0.9 / 1.3 |
| 210 strokes, 2,400 × 1,800 | Pan | 0.4 / 0.6 | 0.6 / 1.5 |
| 210 strokes, 2,400 × 1,800 | Zoom | 0.7 / 0.9 | 0.7 / 1.0 |
| 210 strokes, 2,400 × 1,800 | Localized edit | 0.2 / 0.4 | 1.4 / 1.8 |
| 210 strokes, 2,400 × 1,800 | Global layer visibility | 0.2 / 0.6 | 1.1 / 4.5 |
| 1,500 strokes, 1,200 × 800 | Static | 4.6 / 5.7 | 5.2 / 6.1 |
| 1,500 strokes, 1,200 × 800 | Pan | 4.5 / 5.2 | 5.2 / 7.9 |
| 1,500 strokes, 1,200 × 800 | Zoom | 5.0 / 5.5 | 4.9 / 5.2 |
| 1,500 strokes, 1,200 × 800 | Localized edit | 4.5 / 5.3 | 5.2 / 6.5 |
| 1,500 strokes, 1,200 × 800 | Global layer visibility | 4.3 / 5.0 | 1.5 / 21.8 |
| 210 strokes + walls, lights, asset and fog | Static | 6.3 / 7.2 | 6.1 / 6.5 |
| 210 strokes + walls, lights, asset and fog | Pan | 3.6 / 4.3 | 3.7 / 4.6 |
| 210 strokes + walls, lights, asset and fog | Zoom | 5.9 / 8.1 | 6.0 / 7.4 |
| 210 strokes + walls, lights, asset and fog | Localized edit | 6.1 / 7.3 | 6.0 / 8.6 |
| 210 strokes + walls, lights, asset and fog | Global layer visibility | 4.0 / 6.3 | 4.8 / 7.7 |

The simple-scene cache run recorded 2,685 hits, 1,050 misses, 897 invalidations, and 75 bypassed frames; the dense scene recorded 2,754 hits, 981 misses, 828 invalidations, and 75 bypassed frames. At the end of each run the cache held 12 entries using an estimated 3,981,312 raster bytes (3.80 MiB), below the 32 MiB limit. This is an estimate of canvas backing pixels, not process or GPU memory. In the simple scene, `prepareViewportTileCache` averaged 1.490 ms (p95 4.2 ms), compared with `drawMapContent` at 0.197 ms average; signature collection/serialization therefore costs more than recomposing these simple tiles. The dense scene showed the same pattern: cache preparation averaged 7.302 ms (p95 21.6 ms), while `drawMapContent` averaged 0.994 ms. The complex scene bypassed the cache in all 375 measured/warm-up calls and held zero viewport tiles.

The measurements do not show a consistent benefit: the candidate is clearly slower for simple static and localized-edit cases, mostly slower for dense cases, and has a severe dense/global p95 outlier. Complex-scene differences are within noisy fallback measurements and are not a cache gain. The observed global median in the dense case is not a reliable improvement because its p95 and mean (10.682 ms) are much worse than the reference mean (2.483 ms). Content-category render time is not separately measured; diagnostics expose inclusive renderer phases and object/counter totals only. **Keep the cache disabled by default.** No GPU-completion claim is made.

The browser suite passes **49/49 tests**, including exact same-browser Canvas pixel comparison for cold/warm cache, local edits, stroke movement/removal, history, layers, pan/zoom, fallback, project changes, LRU eviction/resource release, and PNG export dimensions. PNG grid and wide-tile regression tests remain unchanged. A hidden-page test run exposed that the PNG encoder intentionally yields through `requestAnimationFrame` after every fourth band; the cache-separation assertion uses a three-band map so the test runner does not stall when its tab is backgrounded. This only constrains the fixture; it does not alter export behavior.

## Stage 5: fog composition and large PNG exports

The deterministic local harness is `/renderer-stage5-benchmark.html`. It is separate from the editor and leaves the regional viewport cache disabled. Environment for the recorded runs: Windows x64, VS Code 1.142.0 integrated Chromium 150.0.7871.250 / Electron 43.7.7; world 2,400 × 1,800, viewport 960 × 640, zoom 0.55. Each profile uses five warm-up frames and 20 measured frames per pass, repeated three times. The reported median and p95 aggregate those measurements. `performance.now()` measures synchronous Canvas submission, not GPU completion.

### Fog baseline and final reference path

The table compares the initial benchmark before fog instrumentation with a later run of the unchanged reference composition after the candidate was removed. These separate runs are subject to browser noise; the similar timings do not establish a speedup or regression. The latest final-reference run also includes a simple profile and paired fog-off/fog-on measurements:

| Profile | Objects / fog inputs | Initial reference median / p95 | Final, fog off median / p95 | Final, fog on median / p95 | Fog-on median increment |
|---|---|---:|---:|---:|---:|
| Simple | 60 strokes; no fog | Not recorded | 0.3 / 0.5 ms | 0.4 / 0.7 ms | 0.1 ms |
| Representative | 414 objects; 28 explored regions, 8 visible regions, 12 manual strokes | 32.8 / 58.9 ms | 2.6 / 6.5 ms | 32.7 / 53.9 ms | 30.1 ms |
| Dense | 444 objects; 100 explored regions, 36 visible regions, 64 manual strokes | 113.5 / 133.2 ms | 3.3 / 12.8 ms | 114.9 / 138.2 ms | 111.6 ms |

The no-fog column is a separate pass over the same generated scene with fog composition disabled; it is not a before/after code comparison. The fog increment is the difference between the paired medians in that final run.

Over 60 measured frames, the representative run recorded 840 base-scene recompositions (14 per frame), comprising 60 explored-region, 60 visible-region, 240 manual-reveal, 240 manual-restore-to-explored, and 240 manual-restore-to-visible redraws. The dense run recorded 2,880 recompositions (48 per frame): 60 each for explored and visible regions, 960 manual reveals, and 900 each for manual restoration to explored and visible state. These are distinct mask/compositing operations and preserve the current manual/automatic composition order; the count alone does not prove they are redundant.

| Inclusive phase (mean per call) | Representative | Dense |
|---|---:|---:|
| `prepareFogMasks` | 0.085 ms | 0.248 ms |
| `drawAutomaticFog` | 3.877 ms | 4.657 ms |
| `drawFog` | 27.770 ms | 110.508 ms |
| `renderMap` | 33.253 ms | 117.000 ms |

Phase measurements are inclusive and must not be summed. In the representative run, `drawMapContent` averaged 4.023 ms across 900 calls; in the dense run it averaged 4.551 ms across 2,940 calls. Visibility polygon cache lookup averaged 0.005 ms (16,200 calls) and 0.004 ms (52,920 calls), respectively. The render-local blocker cache reduced geometry-signature work to one call per measured frame. Together these measurements point to repeated full base-scene composition for fog masks, rather than mask preparation or cached visibility lookup, as the main measured expense.

A `Path2D` reuse candidate reduced repeated path construction but did not produce a consistent total-frame improvement: the representative profile worsened, while the dense profile's median change was accompanied by a worse p95. The candidate was removed. Its raw per-run results were not retained, so a numeric candidate-versus-reference matrix across all three profiles cannot be reproduced; the simple profile in the table is a final-reference measurement only. No new fog cache or composition-order change is retained; the Canvas reference remains authoritative. The regional viewport cache remains disabled by default and was not extended to fog, lighting, assets, or terrain.

### PNG stress and pixel checks

The same local harness progressively exported a small, medium, wide, and tall map, with 1,024 px tiles and 128 px bands. The PNG was decoded after each export and its dimensions were checked. A deterministic line crosses the wide-map tile boundary. Two 16 × 16 sample regions were compared against a direct Canvas render in a larger 20 × 20 reference canvas, with a 2 px bleed around the comparison to avoid clipping the reference at the sample edge.

| Case | PNG dimensions | Time | Blob bytes | Bands | Estimated retained band / largest tile canvas / scanline |
|---|---:|---:|---:|---:|---:|
| Small | 1,400 × 1,000 | 41.9 ms | 26,538 | 8/8 | 716,800 / 542,784 / 5,601 bytes |
| Medium | 2,400 × 1,800 | 115.3 ms | 79,875 | 15/15 | 1,228,800 / 542,784 / 9,601 bytes |
| Wide | 8,200 × 1,200 | 185.2 ms | 185,321 | 10/10 | 4,198,400 / 542,784 / 32,801 bytes |
| Tall | 256 × 8,200 | 9,852.4 ms | 42,520 | 65/65 | 131,072 / 137,280 / 1,025 bytes |

All four PNGs decoded to the expected dimensions. Every sampled region had zero differing pixels/channels and zero maximum channel delta; the line remained continuous across the wide-map tile boundary. These are bounded sample comparisons, not a whole-image pixel proof. The export created no viewport tiles, recomposed no viewport tiles, and reported zero renderer-cache bytes after each case. The narrow tall export took about 9.9 seconds in this run; export duration depends on browser scheduling and is not a throughput guarantee.

Working-set values are estimates derived from band pixels, the largest tile canvas, and a PNG scanline; they exclude the final compressed Blob, browser/GPU internals, object overhead, and other resources. Available `performance.memory.usedJSHeapSize` before/after snapshots varied non-monotonically across the batch (approximately 7.4–54.8 MB); they are not peak or total-process memory measurements. The 100,000 px logical dimension limit was not allocated or stress-tested. Encoding/resource failure injection and repeated asset-heavy project switching, asset replacement/removal, restore, and repeated-export lifecycle campaigns were not run. The existing exporter and its cleanup paths were not changed.

The browser regression page reports **40/40 tests passed** in the final run. It includes fog semantics and exact Canvas-adapter output, edits/history/pan/restore, wall and door occlusion, persistence, and PNG decoding/grid/tile-boundary coverage. The 20 × 20 bleed-adjusted pixel comparisons above are additional benchmark samples, not a new exhaustive visual regression. No claim is made for unexecuted asset-memory or forced-encoding-failure tests.

## Stage 5.5: asset, lighting, fog, and layer-tool stabilization

The deterministic matrix is `/renderer-stage55-benchmark.html` (`wwwroot/renderer-stage55-benchmark.html` and `wwwroot/src/renderer-stage55-benchmark.js`). It renders a 2,400 × 1,800 world into a 960 × 640 viewport at 0.55× zoom, moves the camera for every sampled frame, uses five warm-ups and 20 measured frames across three repeats (60 samples), and reports median, p95, and p99. The environment was Windows x64, VS Code 1.142.0 integrated Chromium 150.0.7871.250 / Electron 43.7.7. Timings are synchronous Canvas submissions, not GPU completion or physical input latency.

| Scenario | Fixture | Pre-optimization baseline median / p95 / p99 (ms) | Indexed candidate median / p95 / p99 (ms) |
|---|---|---:|---:|
| Simple | 60 drawing objects | Not recorded | 0.1 / 0.3 / 1.2 |
| Assets 25 | 25 × 64 px assets and images; 60 drawings | Not recorded | 0.2 / 0.3 / 0.4 |
| Assets 100 | 100 × 64 px assets and images; 60 drawings | Not recorded | 0.3 / 0.8 / 1.6 |
| Assets 250 small | 250 × 64 px assets and images; 60 drawings | 0.7 / 1.4 / not recorded | 0.6 / 0.9 / 1.0 |
| Assets 4 large | 4 × 2,048 px assets; 8 images and 20 drawings | Not recorded | 0.1 / 0.2 / 0.2 |
| Lighting | 24 lights; 60 drawings | Not recorded | 0.6 / 0.8 / 0.9 |
| Lighting + blockers | 24 lights, 180 walls; 80 drawings | Not recorded | 1.7 / 2.8 / 3.8 |
| Assets + lighting + blockers | 100 × 128 px assets/images, 24 lights, 100 walls; 80 drawings | 1.8 / 2.2 / not recorded | 1.7 / 1.9 / 2.1 |
| Representative with fog | 100 × 128 px assets/images, 24 lights, 180 walls, 28 explored / 8 visible regions, 12 manual strokes; 120 drawings | 15.2 / 18.6 / 29.7 | 14.2 / 35.1 / 47.9 |
| Dense with fog | 250 × 128 px assets/images, 48 lights, 260 walls, 80 explored / 24 visible regions, 40 manual strokes; 220 drawings | 56.6 / 65.0 / 78.2 | 61.2 / 72.9 / 116.9 |

Baseline values are from the pre-optimization run documented above; unavailable percentiles are marked rather than inferred. The candidate has lower representative median but worse p95/p99, and the dense profile is worse at all three reported percentiles. A separate browser execution was reported to vary substantially, reinforcing that these runs do not prove stable end-to-end improvement. The candidate must not be described as resolving the editing hitch.

The confirmed repeated work was linear asset-ID lookup: the dense reference run scanned 20,752,020 asset entries; the render-local asset index reduced measured scans to zero. The renderer also builds object-by-layer/type and blocker/opening indexes once per `renderMap` call and reuses them during nested fog scene compositions. Those indexes are call-scoped and do not persist across edits or projects. This removed measured duplicate scanning, but did not remove the many distinct fog-mask compositions or demonstrate a dependable end-to-end p95/p99 gain. In the candidate run, `drawFog` averaged 56.013 ms in the dense profile and remained the dominant measured phase. The dense profile generated 2,204 fog-triggered scene redraws over 76 render calls, including warm-ups; that count is not evidence that semantically distinct masks can be merged.

| Asset profile | Decoded image observation | Estimated raster bytes |
|---|---:|---:|
| 250 small assets/images; 64 × 64 px source | 72 images decoded | 1,179,648 (1.125 MiB) |
| 4 large assets; 2,048 × 2,048 px source | 4 bitmaps | 67,108,864 (64 MiB) |
| Dense fog profile; 250 × 128 px assets/images | Not recorded separately | 4,880,928 (4.66 MiB) |

Decoded-image counts reflect viewport-visible asset use, not the full catalog. Raster-byte figures estimate decoded image backing storage; process/heap/GPU memory was not measured reliably. The candidate added no mipmaps, asset-size cap, or persistent project cache. Repeated asset replacement/removal and project-switch churn, physical drag latency, and the reported real map were not tested. PNG export code was not changed; the existing export and tile-boundary tests are included in the browser suite, but the Stage 5 PNG stress matrix was not rerun in this stage.

### Layer compatibility and contextual help inventory

All 18 registered tools have tool-specific contextual help in the settings panel. Restricted creation tools use the shared `layer-policy.js` resolver at activation, mode changes, pointer/keyboard execution, asset insertion, text confirmation, fog actions, history restoration, and project changes. A compatible destination must be visible and unlocked. The policy prefers a compatible editable duplicate, otherwise creates one where supported; the single logical fog layer cannot be duplicated. Selection, camera, and erase remain multi-layer tools and are not redirected.

| Tool(s) | Policy destination / behavior | Help |
|---|---|---|
| Select | Multiple visible layers; no redirect | Yes |
| Pan | No object destination; no redirect | Yes |
| Erase | Visible eligible drawing/terrain objects across layers; no redirect | Yes |
| Draw | Desenho livre | Yes |
| Line | Desenho livre; wall mode → Paredes e oclusão | Yes |
| Polygon | Desenho livre; wall mode → Paredes e oclusão | Yes |
| Terrain | Brush → Plano de fundo (drawing is compatible fallback); polygon → Desenho livre | Yes |
| Stamp / asset insertion | Imagens e tokens | Yes |
| Text | Desenho livre | Yes |
| Wall / door / window | Paredes e oclusão | Yes |
| Light / light region | Iluminação dinâmica | Yes |
| Viewpoint / fog reveal / fog hide / fog restore | Névoa de guerra (unique logical layer) | Yes |

The browser suite reports **44/44 tests passing**, including policy destination selection, hidden/locked fog behavior, terrain polygon mode, atomic transfer rejection, image/fog/lighting/occlusion rendering, history, and PNG regressions. A separate isolated-origin editor check verified tool activation and shortcut routing, layer changes during an active tool, a blocked fog write that remained absent after undoing the lock change, and all 18 help dialogs preserving their settings. Physical continuous pan/drag latency and extended asset lifecycle tests remain unmeasured.

**Stage 6 is not cleared.** The render-local indexes remove a confirmed quadratic lookup and avoid repeated per-mask indexing, but the primary fog cost remains, dense p95/p99 exceed the approximate 16.7 ms 60 FPS budget, and the earlier controlled baseline does not show reliable tail-latency improvement. Keep Canvas 2D authoritative, PixiJS opt-in, and the regional viewport cache disabled. Revisit fog optimization only with a pixel-exact, semantically safe candidate and repeated A/B runs; do not generalize these results to arbitrary maps.

## Stage 6 controlled continuation (2026-10-21)

The audit was run from the current Windows source tree; the workspace has no Git metadata, so there is no commit hash to identify the measured version. Browser: VS Code 1.142.0 integrated Chromium 150.0.7871.250 / Electron 43.7.7. The fog matrix used a 960 × 640 viewport, 2,400 × 1,800 world, 0.55× zoom, five warm-ups and 20 measured frames across three repeats (60 samples). Timings are synchronous Canvas submissions. The benchmark includes 76 renderer calls per profile (one setup render, 15 warm-ups, 60 samples); fog phase times include nested composition and must not be added to other phase totals.

| Profile | Baseline median / p95 / p99 (ms) | Current median / p95 / p99 (ms) | `drawFog` mean, baseline → current (ms) | Fog scene redraws, baseline → current |
|---|---:|---:|---:|---:|
| Simple, 60 drawings | 0.2 / 0.3 / 0.4 | 0.1 / 0.3 / 0.4 | — | — |
| Assets, lights and walls, no fog | 1.7 / 2.0 / 2.1 | 1.7 / 2.0 / 2.2 | — | — |
| Representative fog, 424 objects; 28 explored / 8 visible regions; 12 manual strokes | 13.1 / 15.3 / 19.7 | 12.9 / 16.2 / 19.3 | 11.055 → 10.845 | 1,064 → 1,064 |
| Dense fog, 778 objects; 80 explored / 24 visible regions; 40 manual strokes | 41.8 / 48.4 / 71.0 | 40.5 / 48.6 / 52.6 | 38.392 → 37.686 | 2,204 → 2,204 |

The small changes in inclusive frame times are within the run-to-run variation already observed in this renderer; they do **not** establish a reliable performance gain. The fog profile contains polygon regions and manual strokes, not RLE mask tiles, so it does not benefit from viewport mask culling. The dense profile still substantially exceeds a 16.7 ms frame budget. The `Path2D` work is transient per render: explored/visible paths are prepared once and reused by that render's composition, avoiding duplicate mask decoding when the same mask is applied to reveal and darken. It adds no persistent image cache and does not merge fog with lighting.

A regression fixture puts valid explored and visible RLE tiles outside the viewport: the visible pixels remain byte-identical to the same scene without those off-screen masks, no base-scene redraw is issued, and only the bounded viewport tile candidates are checked. A local explored-mask fixture verifies one decode for the shared path and byte-identical output between the `Path2D` path and the existing context-path fallback. Global exploration presence still uses an early-exit own-key check, because off-screen exploration must continue to keep the rest of the viewport dark.

### Viewport paint-tile size A/B

The existing optional cache rasterizes eligible vector drawing/line/polygon content as derived viewport tiles; project objects remain the source of truth. The A/B harness now compares 128, 256, and 512 px world tiles, each with 16 px bleed, against direct Canvas rendering. For each size and scene it uses three repeats, five warm-ups, and 20 samples per scenario. Figures below are medians in milliseconds; each reference uses the same scene and harness run.

| Scene / operation | Direct reference | 128 px | 256 px | 512 px |
|---|---:|---:|---:|---:|
| Simple, static | 0.3 | 0.6 | 0.5 | 0.4 |
| Simple, localized edit | 0.3 | 1.3 | 1.3 | 1.2 |
| Dense, static (1,500 strokes) | 4.7 | 5.8 | 5.4 | 5.2 |
| Dense, localized edit | 4.6 | 5.9 | 5.4 | 5.2 |
| Complex scene, static fallback | 6.7 | 6.2 | 6.3 | 6.2 |
| Complex scene, localized fallback | 6.2 | 6.3 | 6.4 | 6.2 |

512 px was closest to direct rendering for simple/dense static scenes, but localized edits remained slower because signatures still require scanning/serializing scene objects. The complex fixture is not eligible for cached rendering and therefore measures the unchanged fallback. Pan and global visibility/order changes also had mixed results and occasional high p95 outliers; no size produced a consistent benefit across scenes and operations. Thus the cache remains opt-in and the production default remains 256 px. Estimated backing-store memory per tile at DPR 1 is 100 KiB (128 px), 324 KiB (256 px), and about 1.13 MiB (512 px), before JavaScript/canvas overhead. The existing LRU bounds remain 128 entries / 32 MiB, so the byte limit permits fewer large tiles.

Pixel comparisons passed exactly for 128/256/512 px tiles, including warmed/cold paths and the existing mutation, history, removal, layer, pan/zoom, and PNG isolation cases. No terrain, textured brush, or new erase implementation was migrated; those paths continue to use the reference renderer. The evidence does not justify widening cache eligibility or enabling it by default.

### Asset lifecycle recheck

The local 44-fixture asset harness completed in 2,930 ms: 42 valid imports, two expected rejections (invalid text and an 8,193 × 1 PNG header), 42 decoded images, and an estimated 139,874,304 decoded bytes (133.3 MiB), which is 5,656,576 bytes above the 128 MiB estimate target. This is an active referenced set, not proof of process-wide memory use or the original OOM cause. Cache clearing returned controlled decoded-image and canvas estimates to zero; all three repeated import/cleanup cycles also ended at zero. PNG export decoded to 1,600 × 1,200. The assets-only renderer sample had a 123.7 ms p95 outlier among five samples, so that short measurement is not a stable performance characterization.

### Current conclusion

The complete browser suite passed **67/67 tests** after these changes. The bounded fog-mask work is correct for the tested RLE viewport cases, but the representative/dense fog timings and redraw counts show no measurable broad reduction. The existing drawing-tile renderer was verified at three sizes but did not justify production rollout. **Stage 6 remains incomplete**: terrain painting and partial erasing have not been migrated to tiles, prolonged real-project lifecycle and physical input latency were not measured, and the original OOM remains unconfirmed. Keep Canvas 2D as the reference and preserve all current cache fallbacks.

## Stage 6.5: derived terrain tiles and scaled PNG export (2026-10-21)

### Terrain representation and invalidation

Terrain strokes in `project.objects` remain the persisted, editable source of truth. The renderer builds transient, world-aligned 512 × 512 terrain tiles for eligible background layers; tiles are not serialized and can be reconstructed after LRU eviction or project-cache clearing. A tile's draw order is only equivalent when terrain strokes form the suffix of the background layer. Scene preparation indexes this eligibility once; a warm eligible frame composites the tiles without traversing the terrain-stroke suffix. Other ordering, active terrain edits/transforms, ineligible zoom scales, and PNG export use the direct vector path. Painting and erasing still update the authoritative objects and history; the app invalidates affected world regions on committed history changes, and layer changes invalidate the full terrain cache. Undo/redo invalidates from the restored snapshot. Asset-content replacement invalidates dependent derived tiles.

The terrain cache is independent of the decoded-image and viewport paint caches. Its estimated backing-store budget is 48 MiB; entries are LRU-discarded and their canvas dimensions are released. It is a cache budget, not a process-memory limit. Diagnostics expose resident tiles, estimated bytes and rebuild/hit/rasterized-stroke counts. The export path explicitly bypasses terrain tiles and rerasterizes authoritative strokes at export resolution.

### Controlled static-render A/B

The same synthetic project (2,400 × 1,800 world, 500 varied deterministic terrain strokes), 960 × 640 viewport, 0.55× zoom and integrated Chromium 150.0.7871.250 / Electron 43.7.7 were used for both paths. Measurements are synchronous Canvas submissions, not physical display/GPU completion. The two modes were interleaved over two passes, collecting 40 samples per mode after five initial warm-up frames per pass.

| Path | Median | p95 | p99 |
|---|---:|---:|---:|
| Direct vector terrain | 5.0 ms | 5.6 ms | 6.3 ms |
| Warm derived terrain tiles | 0.1 ms | 0.2 ms | 0.2 ms |

The tiled path rebuilt 20 tiles, recorded 722 cache hits and rasterized 574 stroke/tile intersections during the run. Scene indexing built one context and hit it 99 times; the direct-control frames drew 25,000 terrain strokes, while eligible tile frames did not traverse or draw the stroke suffix. At the end, 20 tiles occupied an estimated 28,277,552 bytes (about 27.0 MiB) of the 48 MiB target. These data demonstrate lower steady-state submission cost for this eligible, static synthetic terrain case only. They do not measure pointer-to-display latency, painting/erase latency, dense fog, nor map-switch cycles, and should not be generalized as an end-to-end editor speedup. A separate earlier synthetic direct-only baseline was 5.4/7.6/13.0 ms; it is not treated as a matched comparison because its asset-array identity differed, so the interleaved A/B above is the valid comparison.

### Scaled PNG export

The export UI accepts integer factors 1×–4× and mosaic sizes 128–2,048 output pixels. It reports final dimensions and megapixels, warns above 200 MP, updates progress per completed band, and supports cancellation via `AbortSignal`. Output dimensions and scanline arithmetic are validated before rasterization. The export uses bounded temporary mosaics/bands, releases each canvas after readback, streams scanlines to `CompressionStream`, and cleans accumulated chunks on failure/cancellation; the final Blob necessarily remains a browser capacity limit. It rerenders all map content with a camera scale equal to the output factor, does not alter the project/camera, and bypasses viewport terrain tiles. Raster assets retain their source resolution.

Automated checks passed for 1×, 2×, 3× and 4× PNG dimensions, tile validation, and cancellation without returning a partial PNG. A manual editor check changed the estimate with the resolution selector and completed a real 4× UI export of a 1,400 × 1,000 logical map; the status reported 5,600 × 4,000 pixels and 1.6 MB. This small export does not establish feasibility for very large maps or browser Blob limits.

### Verification and remaining scope

The full browser suite currently passes **80/80 tests**. The cache/diff test allows at most a one-channel-level raster rounding difference and under 0.1% changed channels for its deterministic soft-brush fixture; regional invalidation/rebuild and resident-byte limits are separately asserted. Export tests decode all scale outputs and verify dimensions; cancel tests abort after progress and verify rejection rather than a partial Blob.

This is a selective derived cache, not irreversible flattening or a persistent tile migration. The available automated tests do not constitute exhaustive manual validation of hundreds of physical paint/erase/undo cycles, project reopen after long editing, fog-heavy scenes, or all asset/layer-order combinations. The main dense-fog cost remains unresolved; the data here do not mark Stage 6 complete.

## Stage 7 — Tool 4 wall topology and incremental occlusion (2026-11-01)

The reproducible harness is `/wall-topology-benchmark.html`. It ran in VS Code Chromium 150.0.7871.250 / Electron 43.8.3 on Windows x64, with a 960 × 640 viewport at 0.6× zoom. Each of the 50/200/600-wall scenarios used 3 warm-up frames and 10 viewport samples; topology and blocker updates used 20 samples. Fixtures included respectively 64/253/753 unique topological node IDs, 5/20/60 linked openings, 6/25/75 additional line blockers, and four lights. `performance.now()` measured synchronous JavaScript and Canvas submission; no GPU completion or physical input latency was measured.

All times below are milliseconds, median / p95:

| Walls | Nodes / openings / other blockers | Topology connection | Local blocker update | Global wall move | Viewport, no light | Viewport, with light |
|---:|---:|---:|---:|---:|---:|---:|
| 50 | 64 / 5 / 6 | 0.4 / 0.6 | 0.4 / 0.6 | 0.6 / 0.9 | 0.9 / 2.1 | 0.8 / 1.3 |
| 200 | 253 / 20 / 25 | 1.2 / 2.0 | 0.9 / 1.2 | 2.7 / 3.1 | 1.4 / 1.7 | 1.6 / 2.2 |
| 600 | 753 / 60 / 75 | 3.5 / 3.9 | 2.2 / 2.8 | 12.3 / 17.0 | 5.5 / 7.4 | 5.8 / 10.4 |

The local update moved one isolated wall from the endpoint-pair fixture; each of its 20 samples rebuilt one blocker object and four expanded segments. It is not a shared-node drag measurement. The global update moved every wall and its linked openings: it rebuilt 55/220/660 objects per sample and 212/840/2,520 segments. Change detection still computes signatures across the blocking-object set, so selective rebuilding does not make signature discovery constant-time; the local-update median rose from 0.4 ms at 50 walls to 2.2 ms at 600. These are first reproducible measurements, not a before/after speedup comparison.

Viewport phase diagnostics were averaged per frame across the 13 warm-up/measured frames with lighting enabled. Geometry build counts are the objects intersecting the benchmark camera, not total project counts:

| Total walls | Wall geometries built / frame | Curve flatten | Opening geometry | Junction index | Junction patches | Lighting composition |
|---:|---:|---:|---:|---:|---:|---:|
| 50 | 48 | 0.023 | 0.092 | 0.023 | 0.123 | 0.438 |
| 200 | 98 | 0.046 | 0.408 | 0.069 | 0.246 | 1.046 |
| 600 | 245 | 0.215 | 2.692 | 0.185 | 0.631 | 2.285 |

The phase columns are aggregate diagnostics, not p95 values, and are not additive because renderer phases can be inclusive. Full reconstruction was used as the test oracle, not as a timed benchmark. The automated comparison checks exact segment-geometry keys and byte-identical RGBA output for its deterministic illuminated fixture; this proves equivalence for those fixtures, not every map or browser.

The renderer adds a convex-hull visual patch at each topological L/T/crossing node and draws it after the last incident wall. The test samples L, T, and four-way crossings with different thicknesses, verifies one patch per node, then disconnects the references and verifies that no additional patches are drawn. `blocksLight` remains based on the separate wall/opening segment geometry; changed segment bounds dirty only intersecting cached light results. The benchmark and test pages are documented in the README and the current approval gate is recorded in `docs/ETAPA-7-PLANO.md`.

Limitations: the benchmark does not measure a connected shared-node drag, door/window relinking during movement, object-dense interaction latency, or full-rebuild timing. Visual patches are omitted when any incident wall or layer is translucent, and the patch uses the representative wall's style; the opacity/material cases and the requested manual T/crossing/door/window/light/export matrix remain unverified. Therefore the Tool 4 increment 3 is **blocked**, not approved.

## Noise compositing audit (2026-11-01)

The reproduced cost is in `applyNoiseVariation`, not curve flattening: the renderer draws the path/terrain, builds a coverage mask and a noise sample, then synchronously reads both plus the destination pixels from the visible Canvas, applies a per-pixel RGB loop, and writes the patch back. In the initial Chromium reproduction, one noisy Bézier river measured **33.3 ms median / 33.8 ms p95**, three measured **100.0 / 101.4 ms**, and the same paths without noise measured **0.2–0.4 ms**. A separate probe attributed about **21.3 ms** to the destination `getImageData`, **5.4 ms** to coverage readback, **0.4 ms** to noise readback, and **0.1 ms** to the write. `willReadFrequently: true` on the main canvas did not resolve the destination-readback cost.

The local renderer benchmark is `/renderer-benchmark.html`; `?quick=1` runs its one-zoom comparative subset. It has deterministic empty, 1/3 terrain, terrain preview/drawing, 1/3 river, 1/3 road, imported-texture, combined, wall/light, off-viewport, hidden-layer, and no-noise curved-path cases. The full run also covers zoom 0.5/1/2. Each measured cell uses four warmups and twelve `performance.now()` samples, and reports median, p95, renderer phases, and work/cache counters. It compares identical editor renders with `bypassNoiseCompositeCache` on/off; timings are synchronous Canvas submission, not GPU completion, FPS, or physical input latency. Current final-run measurements and limitations are summarized in `docs/RENDERER-AUDIT-2026-11.md`.

The editor cache stores the already-composited `ImageData` patch only for a repeated project revision, exact viewport transform, canvas size, and render mode. It is LRU-bounded to 32 entries / 16 MiB, included in renderer memory diagnostics, cleared on project switches, scene/asset/noise invalidation and full cache cleanup, and bypassed for camera/zoom changes, transient previews/overlays, and PNG export. Pixel tests compare cached and uncached output exactly, verify project-change invalidation, bounds, pan isolation and export isolation. The cache reduces repeated same-view work, but does **not** solve first-render cost, moving-camera cost, or continuous terrain-preview cost; those scenarios remain above a 16.7 ms frame budget in the measured fixtures.

Wall seam reproduction found partially covered pixels at clipped internal triangle edges when each independently clipped mesh triangle was composited. The wall-material pass now expands each triangle clip by 0.75 device pixels before masking it back to the original structural wall surface. This preserves the mesh, texture mapping and outer wall silhouette while covering antialias gaps. Automated solid-material probes cover Bézier, polyline and closed walls, and the existing transparent-asset/tiled-PNG tests remain active.

The local historical archive available for this audit did not contain the earlier noise PNGs. The current generator and four 512 × 512 assets were left unchanged: their deterministic/offline properties remain covered, but the reported quality decrease cannot be attributed or claimed restored without the prior images or a trusted visual reference.

### Follow-up measurements and limitations (2026-11-01)

The quick renderer harness now has 33 representative fixture/mode cells at zoom 1, with 2 warm-ups and 8 samples. It covers first render, repeated static render, pan, zoom, deferred and complete terrain/river/road previews, 1/3 instances, rasterized terrain, combined content with/without lighting, hidden layers and off-viewport objects. This short run reports median/p95 but is not a robust percentile study; the full 0.5/1/2 zoom matrix remains unrun. See [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md) for the measured table.

The preview-raster fixture initially failed because it treated the `{ project, bypassTerrainTiles }` wrapper as a project. The harness now unwraps and returns the fixture correctly. Pan timing uses 300 blit frames per sample and reports the pre-existing source render separately from snapshot-copy time. The app copies the already-rendered viewport at gesture start; the benchmark's source render is setup, not pan-start latency. The copy was at most 0.1 ms in this run; average frame submission rounded below 0.01 ms, which is not evidence of physical input latency or GPU completion.

The optimization does not meet the 16.7 ms target for vector terrain preview, vector terrain pan/zoom, or combined content pan. Deferred noise brings raster-terrain, river and road previews to the timer floor, but does not avoid the expensive vector-terrain blend base. The exact-view cache helps static repeated rendering and is not a pan cache. These remaining cases are unresolved; do not describe the renderer as meeting the interactive budget.

The current four noise PNGs were reconstructed from the generator formulas and matched all 262,144 grayscale pixels per asset with zero difference. A browser comparison of low/mid/high frequency, multiscale, contrast, and intensity variants used the same terrain shape, scale, and compositor. It did not establish an approved visual target, so assets and parameters remain unchanged. No historical PNG reference was recovered.

Current verification: JavaScript syntax passed; `/tests.html` passed 144/144. Manual wall reinspection covered only six focused cases after the junction material-phase correction. Full junction/opening/light/export inspection, manual IndexedDB and history flow, the full zoom benchmark, and noise appearance comparison across every tool/zoom/export remain pending.

## Interaction audit: freehand path preview (2026-11-01)

The path-brush pointer handler appends every coalesced pointer sample, but it also rebuilt the preview object from the entire accumulated point list for every sample. Rendering is separately scheduled through `requestAnimationFrame`, so multiple input samples could trigger redundant bounds scans and point normalization before a single displayed frame. The preview is now rebuilt in `render()` from the latest point list, at most once per scheduled render. All samples and the existing path geometry are preserved. Bounds and normalized points are now computed by `normalizePointsToBounds`, which avoids the prior temporary arrays/spread and supports long point lists.

A synthetic helper benchmark in Chromium 150 / Electron 43.8.3, Windows x64, used a fixed 4,000-point list and seven runs per cell (median; no warmup). The old normalization took 35.2 ms for 120 rebuilds. The new helper took 4.7 ms for 120 rebuilds and 0.4 ms for eight rebuilds, modeling 120 input samples coalesced into eight rendered frames. This isolates preview-object geometry; it excludes pointer dispatch, Canvas rendering, rasterization, GPU completion, and physical latency. It is not a measured end-to-end FPS or application latency improvement.

The companion small-scene renderer probe used a 960 × 640 viewport at zoom 1, ten warmups and 30 samples, with lighting and path noise disabled. Median/p95 synchronous submission was 0.1/0.1 ms for one straight road, 0.1/0.2 ms for three roads, 0.1/0.1 ms for one river, 0.1/0.3 ms for three rivers, 0.2/0.3 ms for one straight wall, and 1.1/1.3 ms for three Bézier walls. This synthetic static-render fixture does not reproduce the full editor interaction and does not explain the reported lag by itself. Noise composition, live terrain preview, wall-node dragging, and real pointer latency remain separate profiling work.

The regression suite now checks normalization and bounds for 20,000 points. JavaScript syntax passed and `/tests.html` passed **145/145**. A browser smoke test created a freehand river with 100 pointer moves; the canvas changed, undo became available, and no alert was shown. The disposable test projects were removed afterward. This was not a visual-quality comparison, long-session memory run, or full application audit; broader work remains in progress.

## Stage 7.4.0.1 baseline (2026-11-01)

The [Stage 7.4.0 audit report](./ETAPA-7.4.0-AUDITORIA.md) records current renderer, noise-readback, terrain pan/zoom, freehand rasterization, culling, wall-topology, lighting, and asset measurements. It includes environment, fixture sizes, visible object counts when measured, percentiles for the 30- and 60-sample probes, phase averages where instrumented, and cache-memory estimates with their limits. The synchronous renderer matrix timed out at 120 seconds; targeted probes plus the Stage 5.5 and wall-topology harnesses supplied the baseline. This is a Canvas submission baseline, not a physical-latency, FPS, total-memory, or GPU-completion claim. Substep 7.4.0.1 is **Diagnóstico concluído**.

Substep 7.4.0.2 removed the separate coverage-mask readback by applying the mask to the noise sample using Canvas `destination-in`. In an eight-sample matched probe, median render time fell from 33.4 ms to 11.4 ms (65.9%); the maximum fell from 36.2 ms to 16.8 ms. A later 30-sample run measured 11.1/15.1/16.5 ms median/p95/p99. A pixel regression compares the optimized result against the former per-pixel formula with actual noise data, antialiased coverage, destination transparency, object opacity, and tint: alpha is identical and maximum RGB delta is one level. Side-by-side visual inspection found no perceptible change. `check-js.cmd` passed and `/tests.html` passed 146/146. This is a synchronous Canvas submission result; destination readback remains, and the measurements do not establish physical input latency or a universal 60-FPS guarantee. Substep 7.4.0.2 is **Validação manual aprovada**; the next authorized task is 7.4.0.3 (terrain pan/zoom).

## Stage 7.4.0.3 — terrain cache miss investigation (2026-11-01)

Using the application's default Canvas context (`getContext("2d")`), a warm terrain-tile cache reduced pan submission to the timer floor: below 0.1 ms median for one or three visible terrain strokes. Direct vector redraw measured 183 ms median for one noisy stroke and 530 ms for three. However, the cold render of three terrain strokes with noise took 1,078.9 ms to build four tiles (estimated 6.31 MiB). A cold three-stroke render without noise still took 351.4 ms with tiles; the direct render took 355.5 ms. Seven terrain stroke rasterizations were performed while building the four tiles.

The cold noisy tile build spent 677.1 ms in seven `applyNoiseVariation` calls (96.7 ms average); the inclusive `noiseCoverageMaskComposite` and destination readback phases averaged 59.8 ms and 35.2 ms per call. The `getPattern` phase also accumulated 399.7 ms across 14 calls with noise, versus 349.4 ms across seven calls without it. These inclusive phase totals identify repeated per-tile noise composition and pattern setup as major costs but do not isolate internal Canvas API work. Memory remained below the 48 MiB tile-cache budget. A warm-pan result does not characterize tile invalidation latency after an edit.

Default-context pixel comparison for noisy terrain matched exactly at zoom 1; at zoom 2 the maximum delta was two levels across 371 channels, with identical alpha. The `willReadFrequently: true` context used in many tests/benchmarks produced larger direct-vs-tile differences (up to five levels), even without noise. Since production `app.js` uses the default context, future comparisons must match the production context attributes.

The first cold-miss investigation found that `getPattern`/pattern preparation and per-tile noise work were both expensive. Terrain tile invalidation after editing a stroke is covered by the browser regression: only intersecting cached regions are invalidated, the edited tile is reconstructed from the authoritative object, and the distant tile remains a cache hit.

### Procedural opaque pattern preparation follow-up

`makeTile` fills a 96 × 96 canvas with an opaque base before drawing translucent details over it. The generic repeatable-texture preparation nevertheless mirrored through Canvas, checked alpha, and performed multiple `getImageData()`/`putImageData()` calls. A pixel-buffer path is now used only when the caller identifies this procedural canvas as opaque and both dimensions are at most 128 pixels. Semi-transparent inputs, assets, and larger textures retain the prior generic path; experiments did not establish exact output and a benefit for those inputs.

In Chromium 150 / Electron 43.8.3 on Windows x64, twelve alternating samples cleared the repeatable-texture cache before each call and used matched 96 × 96 procedural-style canvases. Median preparation time fell from **14.0 ms** on the unchanged generic path to **3.4 ms** on the opaque pixel path (**75.7%**); maximum per-channel pixel difference was **0**. This isolates pattern preparation; it is not a full-render before/after comparison.

A matched A/B used the production-default Canvas 2D context (`willReadFrequently: false`), 960 × 640 viewport, 1,800 × 1,200 map, three grass/sand/stone terrain strokes, ten alternating samples per mode, and a full renderer-cache clear before each render. With noise off, direct rendering measured **49.2 ms** median (p95 53.1 ms) and cold tile construction **51.2 ms** (p95 51.5 ms); the output pixels were identical. With `terrain-grain` at 0.28, direct rendering measured **69.1 ms** (p95 86.7 ms) and cold tile construction **132.0 ms** (p95 148.7 ms). The instrumented tile path applied noise six times, once for each stroke/tile intersection, versus three applications in direct rendering. In the first instrumented sample, destination readback averaged 10.267 ms per call. Pixel comparison found identical alpha but a maximum RGB delta of **7** across **79 channels**.

This is a reproducible cold-miss regression for the noisy fixture: tiles nearly doubled synchronous submission time compared with direct rendering, and their output was not pixel-identical. It does not negate the measured warm-pan benefit, but indicates that a noise-bearing tile rebuild can cost more than bypassing tiles. The existing regional invalidation regression passed, as did `check-js.cmd` and `/tests.html` (**146/146**). A separate manual UI inspection was not performed.

At the time of this initial report, substep 7.4.0.3 was **Parcialmente aprovado** and blocked because the matched noisy cold-tile path was 1.91× slower than direct rendering and differed by up to seven RGB levels. That status and its next action are superseded by the measured follow-up below; 7.4.0.4 remains unauthorized.

### 7.4.0.3 historical follow-up — noisy terrain tile bypass (2026-11-01; superseded below)

The cold tile builder rasterizes a terrain stroke separately in every intersecting tile, and each rasterization reapplies the noise composition. Noisy layers now bypass that builder and use the direct terrain draw path; non-noisy layers retain the existing selective tile cache. This does not change project data or PNG export.

The repeated benchmark used Chromium 150.0.7871.250 / Electron 43.8.3 on Windows x64, the default Canvas 2D context (`willReadFrequently: false`), 960 × 640 viewport, 1,800 × 1,200 map, zoom 1, 512 px terrain tiles, and ten alternating samples per condition with the renderer cache cleared before each cold sample. The scene had three 340 × 150 five-point organic strokes at `(80,80)`, `(270,240)`, and `(460,400)`, brush 64, opacity 0.84, roughness 0.35, softness 2, grass/sand/stone, and `terrain-grain` intensity 0.28. With ten samples, the reported nearest-rank p95 is the maximum observed.

| Mode | Median / p95 / max (ms) | Instrumentation |
|---|---:|---|
| Direct, noise on | 94.75 / 106.7 / 106.7 | 3 noise compositions; 3 destination readbacks |
| Automatic noisy-layer fallback | 97.05 / 100.9 / 100.9 | 3 compositions; zero terrain tile misses/rebuilds |
| Direct, noise off | 17.9 / 31.4 / 31.4 | No terrain tiles |
| Cold terrain tiles, noise off | 12.95 / 20.1 / 20.1 | 4 tile misses/rebuilds; 7 stroke/tile rasterizations |
| Warm same-view noisy render | 58.2 / 62.3 / 62.3 | 3 noise-composite cache hits per render |
| Warm noisy pan (camera changes) | 67.65 / 78.8 / 78.8 | 3 noise compositions; no noise-composite hits |
| Warm no-noise tile pan | <0.1 / 0.2 / 0.2 | 4 terrain tile hits per render |

The automatic noisy fallback was 2.4% slower than direct drawing by median in this run, rather than the historical 1.91× cold-tile regression. The warm same-view compositor retains three cached ImageData results (805,608 bytes, 0.77 MiB), but geometry redraw still costs 58.2 ms median. During pan, the cache key changes with the viewport, so noisy terrain remains on the direct path and does not retain the old <0.1 ms tile-pan result. The no-noise tile cache remains fast when warm.

Estimated memory after cold no-noise tile construction was 6,310,144 bytes (6.02 MiB) for terrain tiles and 6,863,104 bytes (6.55 MiB) for renderer caches overall. The noisy fallback had no terrain tiles and estimated 4,747,264 bytes total. The warm noisy compositor used 805,608 bytes and 5,552,872 bytes (5.29 MiB) total. These are renderer estimates, not process or GPU memory.

The first-render, fallback, and pan observations in this section describe the earlier bypass implementation. They are historical and are superseded by the incremental regional-cache results below.

## Stage 7.4.0.3 — incremental noisy-terrain regions (2026-11-02)

The cold path no longer blocks the first frame while synchronously building every visible tile. A cold noisy layer uses the direct renderer; region builds are queued one per idle task, and a frame with partial cache residency composites ready tiles while drawing only missing regions directly. Canvas presentation remains on the default context (`willReadFrequently: false`); destination readback uses a separate reusable readback canvas. Region position is camera-independent. Raster resolution remains a cache variant so returning to a prepared zoom reuses pixels without scaling a low-resolution noise raster into a visibly different result. A new zoom variant is prepared incrementally; until it is ready, that scale uses direct drawing for missing regions. Cache budget remains 48 MiB.

The cold first-vs-second direct-render difference (up to five RGB levels across 91,560 channels in the earlier probe) stopped reproducing after the destination read was moved off the presentation canvas. The regression fixture now checks direct first/repeated equality and alpha at 0.5×, 1×, and 2×. This experimentally isolates reading the displayed canvas as the trigger; the browser's internal backend transition is inferred because its implementation is not observable from JavaScript.

The A/B ran in Chromium 150.0.7871.250 / Electron 43.8.3, Windows x64, default Canvas 2D context, 960 × 640 viewport, 1,800 × 1,200 map, three grass/sand/stone strokes using `terrain-grain` intensity 0.28, 512 px world tiles, five warm-ups, and 30 alternating samples per path. Values are synchronous Canvas submission unless noted; they are not physical frame latency or GPU completion.

| Scenario | Median / p95 / p99 / max (ms) | Samples |
|---|---:|---:|
| Direct cold, noise on | 45.4 / 59.7 / 60.2 / 60.2 | 30 |
| Regional first frame (direct fallback, scheduling only) | 46.1 / 58.2 / 65.6 / 65.6 | 30 |
| Four-region preparation wall time | 211.2 / 245.6 / 249.0 / 249.0 | 30 |
| Four-region build phase total | 49.3 / 59.2 / 61.8 / 61.8 | 30 |
| Direct cold, noise off | 98.6 / 106.1 / 122.2 / 122.2 | 30 |
| Cold tiles, noise off | 100.8 / 116.8 / 118.9 / 118.9 | 30 |
| Warm render, noise on | 0.0 / 0.1 / 0.1 / 0.1 | 30 |
| Warm pan within prepared regions | 0.0 / 0.1 / 0.1 / 0.1 | 30 |

Timer-floor values are below reliable sub-millisecond resolution. Preparation wall time includes idle-scheduler waits and is deliberately separate from synchronous first-frame time. One isolated fixture run counted three direct noise destination copies and 201,402 processed noise pixels; four regional builds used seven copies/compositions and 292,982 noise pixels because strokes intersect multiple tiles. The four resident tiles used 6,310,144 estimated bytes; the broader renderer cache estimate in that run was 11,325,944 bytes. Neither estimate includes process, transient-canvas, or GPU memory.

Pixel comparison used the default context and a separate readback context. Direct vs fully prepared regional output with varying terrain intensities (0.12/0.28/0.45) had identical alpha: at 0.5×, 5 RGB channels differed by at most 1; at 1×, 47 channels by at most 1; at 2×, 489 channels by at most 2. A mixed pan frame across a tile boundary differed in 101 channels by at most 1. Returning to a prepared 0.5× variant after zooming through the other scales differed by at most 3 levels in the regression fixture. Manual side-by-side review at 1× found no perceptible change or seam. These nonzero deltas are not approved; explicit user approval is still required.

At this checkpoint, the browser suite passed **148/148** and `tools/scripts/check-js.cmd` passed. Coverage includes cold direct fallback, regional preparation, pan across a boundary, editing/invalidation, scale variants at 0.5×/1×/2×, reuse when returning to a prepared zoom, and cache bounds. A dedicated integration test saves and reopens a noisy-terrain project in IndexedDB, exports a 2× PNG, confirms the noise pattern is reloaded, and confirms export does not hit the editor's regional tile cache. Manual save/reopen/export inspection had not yet been performed at that checkpoint; it is recorded in the final revalidation below.

Workers/OffscreenCanvas were considered only after measuring the incremental path. One four-region preparation phase measured 66.5 ms total (16.6 ms average per region, 29.4 ms maximum); the work is already spread over idle tasks, and no worker A/B established a net gain after transferring geometry and local pattern/asset bitmaps. No worker migration is proposed or implemented. WebGL was not started.

**Status at this measurement: 7.4.0.3 remains blocked.** First-frame stability and warm pan reuse are improved, but resolution-specific variants still require preparation on a first visit to a scale, and pixel output has a measured maximum delta of 3 in the repeated-zoom fixture. The later final revalidation below supersedes the pending manual-check status in this historical section; the remaining RGB delta still blocks approval. Do not start 7.4.0.4.

### Final regional-cache revalidation (2026-11-02)

This final run used the same production Canvas 2D attributes (`alpha: true`, `srgb`, `unorm8`, `willReadFrequently: false`) for direct and regional drawing. The fixture had three terrain materials and a reusable readback canvas. Direct vs. fully prepared regional output with `terrain-grain` intensity 0.28 differed in 3/41/489 RGB channels at 0.5×/1×/2×, respectively, with maxima of 1/1/2; alpha was identical. With noise disabled, 0.5× and 1× were pixel-identical, while 2× differed in 488 RGB channels by at most 1. The bounded cause is the distinct raster/composition pipeline: regional drawing rasterizes into separate surfaces before compositing, unlike the direct path. The no-noise comparison rules out the noise formula as the primary source. Canvas does not expose enough detail to distinguish per-pixel antialias coverage from alpha/RGB rounding, and the browser's internal rasterizer cannot be inspected. Moving the regional translation into the transform matrix did not change the deltas and that experiment was reverted. No arbitrary tolerance was added.

The A/B conditions were Chromium 150.0.7871.250 / Electron 43.8.3 on Windows x64, 960 × 640 viewport/canvas, 1,800 × 1,200 map, three grass/sand/stone strokes using `terrain-grain` intensity 0.28, five warm-ups, and 30 samples per scenario. Cold direct and regional paths were alternated, clearing the cache per sample. All timings below are synchronous Canvas submission, not FPS, physical latency, or GPU completion; p99 with 30 samples is close to the maximum.

| Scenario | Median / p95 / p99 / max (ms) | Samples |
|---|---:|---:|
| Direct cold, noise on | 114.9 / 133.4 / 134.1 / 134.1 | 30 |
| Regional first frame, noise on | 116.0 / 136.0 / 150.1 / 150.1 | 30 |
| Warm pan within prepared regions | 0.1 / 0.1 / 0.2 / 0.2 | 30 |
| Pan to new tile column, first frame / warmed frame | 0.2 / 0.4 / 0.7 / 0.7; 0.1 / 0.4 / 0.4 / 0.4 | 30 each |
| Local edit, first frame after invalidation | 49.2 / 66.1 / 98.8 / 98.8 | 30 |
| Return to prepared scale | 0.1 / 0.1 / 0.2 / 0.2 | 30 |
| First visit to 1.5× scale | 96.6 / 129.5 / 129.7 / 129.7 | 30 |
| Direct cold, noise off | 48.6 / 59.7 / 60.6 / 60.6 | 30 |
| Cold tiles, noise off | 51.1 / 60.4 / 70.5 / 70.5 | 30 |

The pan benchmark's newly exposed tile column contained no stroke geometry, so its timing is not evidence of the cost of rasterizing newly visible content; automated boundary tests cover partial composition correctness. A localized edit invalidated exactly one region. Four resident regions estimated 6,310,144 bytes; 17 prepared variants at 0.5×/1×/2× estimated 16,327,872 bytes, within the 48 MiB limit. New scale variants remain incrementally prepared; the first frame uses direct drawing for missing regions rather than blocking on a full build.

Manual browser validation created and saved an 1,800 × 1,200 noisy-terrain project, navigated the editor page to `about:blank`, opened a fresh page, and reopened the IndexedDB project. The reopened map was visually inspected while panning and zooming at 56%, 96%, and 200%; a localized edit was undone/redone and saved. Editor PNG exports were generated at 1× (1,800 × 1,200) and 2× (3,600 × 2,400), then compared against direct `renderMap` output: 71 RGB channels differed by at most 1 at 1×, 118 by at most 1 at 2×, and alpha was identical. The 2× export preview showed no visible cuts or seams. This manual fixture used rasterized terrain surfaces; regional invalidation and export isolation from editor tile-cache hits are covered by the automated vector-terrain integration test, not claimed as manually verified.

`tools/scripts/check-js.cmd` passed and `/tests.html` passed **148/148**. Two test fixture PNG reads were changed to decode Base64 directly into a `Blob`, avoiding `fetch(data:)` being blocked by the local CSP; production rendering and persisted project format were unchanged. The final manual save/reopen, history, pan/zoom, and export sequence is documented in the [audit report](./ETAPA-7.4.0-AUDITORIA.md).

**Status at the earlier viewport-only validation:** 7.4.0.3 remained blocked, with a maximum regional delta of 3 RGB levels in the return-to-prepared-scale fixture. The full-map validation below supersedes that scope: it finds a larger noisy-terrain difference at 2×. The stage remains blocked and 7.4.0.4 remains unauthorized.

### Additional reversible experiment and tolerance proposal (2026-11-02)

A further deterministic reproduction used the production Canvas context (`alpha: true`, `srgb`, `unorm8`, `willReadFrequently: false`) for direct and regional rendering and a separate readback context. Direct repeated renders matched exactly. In this repeat fixture, noisy direct/regional output differed in 5/47/489 RGB channels at 0.5×/1×/2× (maximum deltas 1/1/2); alpha matched. Without noise, 0.5× and 1× matched exactly, while 2× differed in 488 RGB channels with maximum delta 1. The earlier recorded repeat was 3/41/489; these distinct observations are both retained rather than hidden by a relaxed test threshold. The no-noise result supports the already bounded diagnosis of separate raster/composition stages, not noise composition alone; Canvas evidence does not establish a specific Chromium-internal cause.

The reversible hypothesis was that keeping original world-space coordinates and moving regional offset into the build transform could change coordinate arithmetic sufficiently to match the direct raster. Pixel counts and maximum deltas were unchanged, including 488 differing RGB channels in the no-noise 2× case. The experiment was reverted; there is no net `renderer.js` change.

At 2×, the noisy case affected 340/614,400 pixels (0.05534%) and 489/2,457,600 RGBA channels (0.01990%); 486 channel deltas were 1 and three were 2. The observed bounds were x=129–959, y=259–639. The no-noise case affected 339 pixels (0.05518%) and 488 channels (0.01986%), all by 1. Alpha was identical. No internal tile boundary fell within the 2× viewport, so this comparison does not establish an internal seam. Side-by-side inspection found no obvious seam or perceptible difference, which remains qualitative evidence only.

An additional five-warm-up/30-sample timing run occurred while the reversible candidate was present. It was not a same-run interleaved A/B against the unmodified renderer and had substantial variance, so it cannot establish a performance change:

| Scenario | Median / p95 / p99 / max (ms) |
|---|---:|
| Direct cold, noise on | 116.8 / 136.1 / 152.4 / 152.4 |
| Regional first frame, noise on | 116.7 / 134.2 / 137.4 / 137.4 |
| Warm pan | 0.0 / 0.1 / 0.1 / 0.1 |
| Pan across boundary | 0.1 / 0.1 / 0.2 / 0.2 |
| First visit to 1.5× | 215.6 / 234.0 / 235.9 / 235.9 |
| Return to prepared scale | 0.1 / 0.2 / 0.2 / 0.2 |
| Local edit after invalidation | 100.1 / 117.5 / 119.7 / 119.7 |

One region was still pending at measurement end; estimated cache bytes were 8,282,064. The new-scale and local-edit results differ substantially from the earlier 96.6 ms and 49.2 ms medians, but are not comparable A/B evidence. All measurements are synchronous Canvas submission, not FPS, physical latency, or GPU completion.

In the actual editor, a 1,400 × 1,000 vector-terrain fixture with noisy grass/sand/stone was saved and reopened after reloading the editor. Pan/zoom at 50%, 103%, and 257%, local editing, undo/redo, and PNG exports at 1× (1,400 × 1,000) and 2× (2,800 × 2,000) were exercised. The UI reported both exports successful, with no obvious cuts or seams in visual inspection. This fixture's export pixels were not compared against direct rendering. A subsequent re-export attempt did not complete; cancellation was requested, but the UI remained in its canceling state during this session, so it is not counted as a completed comparison. The previous manual PNG/direct pixel comparison remains limited to the separate raster-surface fixture (71 RGB channels, max delta 1 at 1×; 118 channels, max delta 1 at 2×; identical alpha).

**Earlier viewport-only tolerance proposal; suspended and not adopted:** maximum RGB delta 2, identical alpha, and at most 0.02% divergent RGBA channels at 2×. This proposal does not cover the full-map regional result below (maximum delta 73) and must not be used as an acceptance threshold. Tests and thresholds were not relaxed.

### Exact vector fixture: full-map regional and PNG validation (2026-11-02)

The deterministic fixture was recreated in memory from the existing `tests.js` test `cache regional de terrenos ruidosos mantém pixels estáveis em zoom, pan e edição local`: map 1,800 × 1,200, solid `#b9a17c` background, grid/lighting off, three 340 × 150 organic terrain strokes (brush 64, opacity 0.84, roughness 0.35, softness 2, seeds 47–49), grass/sand/stone at (80,80), (270,240), (460,400), `terrain-grain` scale 0.75, intensities 0.12/0.28/0.45, and the same five normalized points per stroke. Noise-off comparisons clone the same data and set only noise intensity to 0. No persisted raster-surface project was used as a substitute: the similarly named IndexedDB project was inspected and contains four raster `terrainSurfaces` and zero vector objects.

Direct and regional render paths used Canvas 2D attributes `alpha:true`, `colorSpace:"srgb"`, `colorType:"unorm8"`, `willReadFrequently:false`. The direct path bypassed terrain tiles; the regional path waited for tile preparation. Results:

| Output | Noise | Zoom | RGB channels differing | Pixels affected | Max delta | Alpha channels |
|---|---|---:|---:|---:|---:|---:|
| 960 × 640 viewport | On | 0.5× | 5 | 5 | 1 | 0 |
| 960 × 640 viewport | On | 1× | 47 | 26 | 1 | 0 |
| 960 × 640 viewport | On | 2× | 489 | 340 | 2 | 0 |
| 960 × 640 viewport | Off | 0.5× | 0 | 0 | 0 | 0 |
| 960 × 640 viewport | Off | 1× | 0 | 0 | 0 | 0 |
| 960 × 640 viewport | Off | 2× | 488 | 339 | 1 | 0 |
| Full map 1,800 × 1,200 | On | 1× | 47 | 26 | 1 | 0 |
| Full map 1,800 × 1,200 | Off | 1× | 0 | 0 | 0 | 0 |
| Full map 3,600 × 2,400 | On | 2× | 359,003 | 122,411 (1.4168%) | 73 | 0 |
| Full map 3,600 × 2,400 | Off | 2× | 2,638 | 1,908 (0.0221%) | 2 | 0 |

At full-map 2×, noisy RGB differences occupied x=128–1,634, y=178–1,090 (1.0388% of all RGBA channels); without noise, x=128–1,627, y=178–1,090 (0.00763% of RGBA channels). Alpha remained identical. The 960 × 640, 2× viewport covers only 480 × 320 map units from the origin and does not exercise the third stone stroke fully. The whole-document comparison therefore exposed a coverage gap in the previous visual-equivalence test. The full-map noisy result repeated with the same 359,003 differing channels and maximum delta 73. Side-by-side inspection showed visible loss of portions of the stone stroke in the regional output; this is not only an imperceptible edge delta.

The full-map 2× regional cache retained 10 of 12 visible regions, with 46,701,056 estimated bytes against the 50,331,648-byte (48 MiB) limit. The limit/eviction state is a possible contributor but was not isolated as the cause. The PNG exporter bypasses the viewport regional cache.

PNG output was generated through `renderFullMap` at 1×/2× with noise on/off, `tileSize:512`, no grid/lighting. Direct full-map references used the same attributes as the export's internal tile contexts (`alpha:true`, `srgb`, `unorm8`, `willReadFrequently:true`); PNGs were decoded without rescaling:

| PNG vs full-map direct | Noise | RGB channels differing | Pixels | Pixel % | Max delta | Alpha |
|---|---|---:|---:|---:|---:|---:|
| 1× | On | 1,294 | 936 | 0.0433% | 2 | 0 |
| 1× | Off | 961 | 737 | 0.0341% | 1 | 0 |
| 2× | On | 5,864 | 4,029 | 0.0466% | 9 | 0 |
| 2× | Off | 4,855 | 3,298 | 0.0382% | 10 | 0 |

The difference bounds were limited to terrain content: x=120–809, y=90–536 (1× on), x=120–803, y=90–513 (1× off), x=141–1,623, y=180–1,080 (2× on), x=141–1,613, y=180–1,036 (2× off). Comparing the export (`willReadFrequently:true`) against the app's production context (`false`) is not context-equivalent and produced substantially more differences; it is excluded from the matched-context table. Browser visual inspection of full-map direct/PNG pairs showed no obvious seams, halos, or cuts, but did not make their pixels identical.

Two reversible alternatives were evaluated:

1. **Compensate noise-pattern offsets for the local tile origin and bleed.** This intended to preserve world-space pattern phase. It worsened output and was reverted: full-map 2× noisy channels changed from 359,003 to 382,840 (max remained 73); no-noise 2× changed from 2,638 to 351,076 (max 7); noisy 1× changed from 47 to 162,386 (max 8). There is no net change in `renderer.js`.
2. **Use the available 2,048 px PNG output tile size.** Pixel differences decreased but did not reach zero: 1× on/off had 219 channels (max 2/1); 2× on had 2,385 (max 3), off 2,356 (max 2). Output-tile count fell from 40 to 10 at 1× and 152 to 38 at 2×; band height remained 128 px. Estimated export peak memory increased by 680,064 bytes at 1× and 811,008 bytes at 2×. No default was changed.

The output-tile option received a paired 2× export benchmark: five warm-ups and 30 measured exports per tile size, alternated, same fixture. Values include band rasterization, PNG compression, and asynchronous yields:

| Noise | Tile size | Median / p95 / p99 / max (ms) |
|---|---:|---:|
| On | 512 px | 246.0 / 263.6 / 277.5 / 277.5 |
| On | 2,048 px | 271.6 / 309.4 / 310.7 / 310.7 |
| Off | 512 px | 184.5 / 204.0 / 211.7 / 211.7 |
| Off | 2,048 px | 215.0 / 244.3 / 260.5 / 260.5 |

The larger tile was slower in this fixture (+10.4% noisy median; +16.5% no-noise median) and used up to 0.81 MB more estimated peak memory. This option is not a suitable default workaround. Historical viewport-cache benchmarks remain as previously documented: cold regional frame 116.0 ms median, warm-pan p95 0.1 ms, first 1.5× visit 96.6 ms, localized edit 49.2 ms, and 17 variants about 16.3 MB. These measurements describe earlier viewport workloads and do not offset the full-map discrepancy.

The suite passed **148/148**, with zero failures/pending; `tools/scripts/check-js.cmd` passed after the production renderer was restored. The existing suite does not assert full-map regional 2× noisy equivalence. The renderer experiment was reverted; PNG tile size was not changed in production. The precise split between tile-local raster/composition, clipping/origin, and cache pressure remains unproven; the offset hypothesis was rejected.

**Recommendation C: validation is inconclusive and revealed a relevant full-map discrepancy. Keep Stage 7.4.0.3 blocked; do not approve the prior viewport-only tolerance; do not start Stage 7.4.0.4 without a later explicit authorization.**

### 7.4.0.3 follow-up — avoid hybrid noisy fallback under cache pressure (2026-11-02)

This addendum supersedes the earlier hypothesis that the full-map loss was still unisolated; the historical measurements above remain unchanged. The deterministic fixture is the full 1,800 × 1,200 map with `#b9a17c`, three organic grass/sand/stone strokes, `terrain-grain`, seeds 47–49, opacity 0.84, 64 px brush, roughness 0.35, softness 2, and noise intensities 0.12/0.28/0.45.

**Root cause and fix.** The previous noisy path could combine resident tiles with per-region direct fallback while the cache was incomplete or evicting entries. `applyNoiseVariation` writes its finished noisy pixels with `putImageData`, which is not constrained by the context clip; a per-tile fallback could therefore write beyond the intended fallback region and overpaint cached content. The old full-map 2× noisy output had 359,003 differing RGB channels, 122,411 affected pixels, maximum delta 73, and identical alpha. Preventing the hybrid path reproduced exact full-map output against the direct renderer.

`drawTerrainLayerTiles` now estimates the visible working set from stroke expansion, raster resolution, and visible tile count. If the estimate exceeds the 48 MiB budget, it schedules no tiles and draws the entire layer directly. If it fits, noisy tiles are composited only when every visible tile is resident; until then the whole layer uses the direct renderer. No cache limit, tile size, noise offset, bleed, persistent project data, or PNG export behavior changed.

At full-map 2×, the estimate is **75,721,728 bytes** versus a **50,331,648-byte** budget; the safe path leaves zero tiles resident and exactly matches the direct output. The cache-pressure regression changes scale to induce actual eviction and compares full output by 128-row strips, avoiding multiple full-size readback buffers. The viewport tile cache remains bounded at 48 MiB.

The post-fix pixel matrix is recorded in `docs/ETAPA-7.4.0-AUDITORIA.md`. Full-map 2× with noise is pixel-identical; full-map 1× noisy still differs by 47 RGB channels (max 1), full-map 2× without noise by 2,638 (max 2), and cached viewport cases by up to 489 channels (max 2). Alpha is identical. These residuals have not been approved as a tolerance; the stage remains blocked.

**Paired synchronous Canvas benchmark.** Chromium 150 / Electron 43.8.3, Windows x64, same three-stroke project and standard production Canvas attributes (`willReadFrequently: false`). Each mode had five warm-ups and 30 measured samples; modes were interleaved. Timings are synchronous render/Canvas submission, not GPU completion, FPS, or physical interaction latency. p99 with 30 samples is close to the maximum.

| Scenario | Direct median / p95 / p99 / max (ms) | Regional median / p95 / p99 / max (ms) | Cache/memory observation |
|---|---:|---:|---|
| Full map 3,600 × 2,400, 2×, noise on | 98.3 / 128.4 / 129.8 / 129.8 | 99.0 / 138.4 / 147.9 / 147.9 (whole-layer direct fallback) | 0 resident bytes; 75,721,728-byte working-set estimate |
| Warm pan within prepared regions, 960 × 640 | 47.5 / 53.6 / 60.6 / 60.6 | 0.1 / 0.2 / 0.4 / 0.4 | 4 tiles; 6,310,144 estimated bytes |
| Pan crossing a prepared tile boundary, first frame | — | 32.3 | 2 missing tiles scheduled; 1 whole-layer cold fallback; no partial noisy composite |
| Same boundary after preparation | 32.4 / 33.6 / 34.3 / 34.3 | 0.1 / 0.2 / 0.2 / 0.2 | 6 tiles; 8,440,192 estimated bytes |
| First visit to 1.5× scale, 960 × 640 | 100.4 / 117.2 / 117.2 / 117.2 | 116.1 / 132.9 / 149.3 / 149.3 (whole-layer direct fallback) | New scale is prepared asynchronously |
| Local edit, first frame after invalidation | 50.9 / 55.0 / 55.0 / 55.0 | 50.0 / 50.5 / 64.3 / 64.3 (whole-layer direct fallback) | Exactly 1 tile invalidated per edit; 4 resident tiles, 6,310,144 bytes |

The edit scenario changed only the grass stroke's noise intensity between 0.12 and 0.13; 35 iterations invalidated one tile each, with five warm-up iterations and 30 recorded pairs. The crossing-boundary diagnostics were reset for that event: exactly two tile misses/builds were scheduled, one cold fallback occurred, and the prepared frame then recorded four tile hits. Estimates describe backing stores, not total process or GPU memory. Full-map 2× direct and fallback medians were close; the regional path has intentionally surrendered tile preparation for this over-budget view to preserve complete content.

**Regression and manual evidence.** `tools/scripts/check-js.cmd` passed. `/tests.html` passed **149/149** with zero failures/pending, including exact full-map 2× noisy comparison, pressure/eviction, reopen and PNG isolation. A browser side-by-side inspection of the full-map 1× direct and warmed regional outputs showed all three strokes intact and no obvious cut/seam; pixel comparison still found 47 RGB channels across 26 pixels (max 1, alpha identical). This did not constitute a manual editor save/reopen/undo/redo or 1×/2× UI export run. Automated export tests continue to use `renderFullMap` independently of the viewport regional cache; export code was not changed.

**Status:** the severe content loss is fixed with an exact regression, but residual RGB differences in other scenarios and incomplete manual editor validation remain. Keep Stage 7.4.0.3 **partially corrected and blocked**. Do not start Stage 7.4.0.4 without explicit authorization.

### Stage 7.4.0.3 closeout follow-up — residual distribution and editor validation (2026-11-02)

This addendum records a fresh automated run and the editor actions completed after the preceding report. It preserves all earlier measurements and makes no production-code change.

`tools/scripts/check-js.cmd` passed again. `/tests.html` passed **149/149**, with no failures or pending tests. The exact full-map 2× noisy regression and the cache-pressure/eviction regression remain active; persistence and PNG tests also pass. No comparison thresholds or tests were relaxed.

#### Residual RGB characterization

The deterministic comparisons are reproducible in the recorded runs. Alpha is identical in every scenario. Channel percentages use RGB channels only; pixel percentages use the complete output dimensions.

| Scenario | Differing RGB channels (% of RGB channels) | Affected pixels (% of pixels) | Maximum delta | Observed distribution |
|---|---:|---:|---:|---|
| Full map 1×, noise on (1,800 × 1,200) | 47 / 6,480,000 (0.000725%) | 26 / 2,160,000 (0.001204%) | 1 | In two tiles; no recorded edge/interior classification. |
| Full map 1×, noise off | 0 / 6,480,000 (0%) | 0 / 2,160,000 (0%) | 0 | Exact. |
| Full map 2×, noise on (3,600 × 2,400) | 0 / 25,920,000 (0%) | 0 / 8,640,000 (0%) | 0 | Exact; remains the mandatory exact regression. |
| Full map 2×, noise off | 2,638 / 25,920,000 (0.010177%) | 1,908 / 8,640,000 (0.022083%) | 2 | 623 pixels (32.65%) are within 2 px of the solid background; 1,285 (67.35%) are farther away. Only 15 (0.79%) are within 2 px of a tile seam. |
| 960 × 640 viewport 2×, noise on | 489 / 1,843,200 (0.026530%) | 340 / 614,400 (0.055339%) | 2 | 87 pixels (25.59%) near the background, 253 (74.41%) farther away; none within 2 px of a seam. |
| 960 × 640 viewport 2×, noise off | 488 / 1,843,200 (0.026476%) | 339 / 614,400 (0.055176%) | 1 | 87 pixels (25.66%) near the background, 252 (74.34%) farther away; none within 2 px of a seam. |

These residuals do not reproduce the broad content loss or large color deltas from the fixed hybrid-fallback bug. However, the data do not establish that all remaining differences are Canvas antialiasing: most affected pixels in the full-map 2× no-noise case are away from the background, and almost all are away from tile seams. The exact mapping to fill, contour, or edge pixels and the cause (intermediate rasterization/composition versus sampling phase) remain unresolved. No small, safe correction with demonstrated visual benefit was identified. **No tolerance is proposed or approved**: without a proven cause and pixel classification, a threshold cannot be shown not to mask future content loss. The full-map 2× noisy comparison remains exact; the historical viewport threshold is not transferred to full-map cases.

#### Manual editor and PNG status

The temporary 1,800 × 1,200 fixture was opened in the actual editor. Existing `openProjectById`/`migrateTerrainIfNeeded` behavior converted its legacy vector terrain strokes into four persistent `terrainSurfaces` tiles and left zero vector objects. The fit view showed all three strokes; zoom/pan was exercised at 96% and 200% across the materials. A faint horizontal line crossing the migrated stone surface was visible at 200% and remained after moving the pointer. Its cause was not isolated. Because the fixture had migrated to raster surfaces, this observation does not validate or invalidate the regional vector cache.

A terrain edit was made through the UI and followed by undo, redo, and undo. The original state was saved and reopened from the local-project library; all three original strokes remained visible. UI PNG export completed at **1,800 × 1,200 px (1×)** and **3,600 × 2,400 px (2×)**, with success status and dimensions confirmed. The downloaded PNG files were not decoded for manual pixel inspection or visually compared against the direct renderer during this run. Automated persistence and PNG comparisons continue to pass, and the export path remains independent of viewport regional tiles.

Manual actions completed: fit view, 96%/200% zoom, pan, terrain edit, undo/redo, save/reopen, and initiating/completing 1×/2× interface exports. Still incomplete in the real editor: warming and traversing the vector regional cache; manually comparing direct and regional renders; testing prepared/new vector-cache scales; reopening an unmigrated vector fixture; inspecting exported PNG pixels and comparing them visually with the direct reference. Automated coverage does not substitute for these missing manual checks.

#### Performance, memory, and recommendation

Production code did not change in this addendum, so the existing paired benchmarks were not rerun. The documented figures remain: full-map noisy 2× direct versus regional whole-layer fallback median **98.3/99.0 ms**; warm pan **47.5/0.1 ms**; first frame across a tile boundary **32.3 ms**, then **0.1 ms** after preparation; first 1.5× visit **100.4/116.1 ms**; localized edit **50.9/50.0 ms**. The full-map 2× working-set estimate remains **75,721,728 bytes**, above the **50,331,648-byte** budget; the safe path keeps zero tiles resident and draws the entire layer directly. These are synchronous Canvas render/submission times, not FPS or GPU completion.

**Final recommendation: C — still blocked.** The primary fix remains validated by exact automated equivalence, pressure/eviction, persistence, and export regressions. Residual RGB differences are not sufficiently attributed, the editor fixture migration prevents the required manual vector-cache validation, and the exported images were not manually inspected. No tolerance was approved. Do not begin Stage 7.4.0.4 without explicit authorization.

### Raster-surface tile resampling follow-up (2026-11-02)

The earlier editor observation of a faint line across migrated stone is still recorded above as pre-fix evidence. A controlled Canvas regression now establishes that independently scaling adjacent tile images can produce a discontinuity at their shared boundary. `drawTerrainSurfaceTiles` was changed to assemble visible tiles at native resolution in one temporary canvas, then scale that combined surface once. The test uses two adjacent 512 × 512 gradient tiles at 2× and requires exact pixel equality against a continuous single-image reference. This verifies the seam mechanism and its prevention in the synthetic case; it does not by itself prove that every pixel of the previously observed persisted stone fixture is fixed.

After the code change, the actual editor was reopened with the temporary fixture. At fit scale, all three strokes were visible and no line was obvious. A post-fix 200% inspection and manual PNG-pixel inspection were not completed. The fixture still migrates vector strokes to raster surfaces on open, so this is not manual validation of the regional vector cache.

`tools/scripts/check-js.cmd` passed. `/tests.html` passed **150/150**; the exact full-map 2× noisy regression and pressure/eviction regression remain active, along with persistence and PNG tests. No thresholds were changed.

An isolated Canvas 2D comparison in the current Chromium page used a 960 × 640 output at 2× with two adjacent 512 × 512 tiles. Direct per-tile drawing measured a 0.01 ms median per frame; native-resolution composition into a 512 × 1,024 canvas followed by one scaled draw measured 0.13 ms. This is a synthetic Canvas submission microbenchmark without noise, full-renderer work, or GPU completion; it is not an end-to-end performance claim. The transient RGBA canvas is 2,097,152 bytes for this two-tile case. Production code sizes it to the bounding rectangle of visible tiles and shrinks it to 1 × 1 after the draw; the figure is not a total-process memory measurement.

The historical paired renderer benchmarks above were not rerun because the change concerns rasterized `terrainSurfaces`, not the vector regional cache paths measured there. Residual regional RGB deltas remain unattributed and no tolerance is approved. The stage remains blocked pending human resolution of those deltas and the outstanding manual editor/cache/export inspections; Stage 7.4.0.4 has not started.

## Procedural CanvasPattern lifecycle (2026-11-02)

The investigation found that procedural source pixels were already reused, but the renderer created a new `CanvasPattern` for each material-texture request. The 96 × 96 material tiles are deterministic and cached by material name/base color in a 64-entry LRU. `prepareRepeatableTexture` retains seamless prepared sources up to 16 MiB. Noise PNGs are decoded and retained by catalog ID in a separate 32 MiB LRU; noise composition still uses transient contexts and per-operation work. Neither viewport scale nor an object's stroke seed regenerates material tile pixels. Base-color changes select another source variant; scale, rotation, and offsets affect the pattern transform only.

`renderer.js` now has a 64-entry global LRU for procedural `CanvasPattern` instances. Entries are scoped by Canvas context, prepared source, repeat mode, and the complete transform, so mutable transforms are not shared accidentally. Compatible terrain and path requests can share an entry. Source-tile eviction removes its dependent entries, and `clearRendererCache()` releases all pattern references, including during project/editor teardown. The cache is transient and does not change project data, undo/redo, save/reopen, PNG dimensions, or composition. Each `renderMap` context, including export contexts, has a separate cache identity; PNG export does not depend on viewport regional tiles. Assets and noise patterns are not included. Diagnostics expose pattern requests, creations, hits, misses, evictions, tile generation, and estimated referenced-source bytes. The byte estimate is not native CanvasPattern memory and may count a shared source more than once.

### Controlled before/after

The paired local benchmark used the production Canvas 2D context settings, a 960 × 640 viewport, procedural background, and 24 grass/stone textured polygons. It used 20 warm-ups, 60 measured samples per path, and alternated the direct bypass and cache paths. Values are median / p95 synchronous Canvas submission times:

| Path | Median | p95 |
|---|---:|---:|
| Direct, creating a pattern per request | 0.3 ms | 0.6 ms |
| Warm procedural pattern cache | 0.1 ms | 0.5 ms |

The direct and cached outputs had **zero differing channels**. In the repeated fixture the warmed cache retained two transform/source variants and its diagnostic source-reference estimate was 294,912 bytes; this is neither additional pixel storage nor total browser memory. A separate pan/zoom A/B measured 0.2/0.7 ms direct and 0.1/0.8 ms cached (median/p95), so the change does not demonstrate a consistent p95 improvement across scenarios. Earlier warm-baseline measurements were 0.4/0.9 ms for the renderer fixture and 11.4 ms total across 1,500 `getPattern` calls (about 7.6 µs each); these older observations are preserved rather than substituted for the paired comparison. Canvas timings include JIT and timer-resolution noise and do not measure GPU completion, frame rate, or full-editor responsiveness.

The browser regression suite passed **151/151**; `tools/scripts/check-js.cmd` passed. Regressions cover exact cache/bypass pixels, terrain/path sharing, transform and seed behavior, separate-context isolation, LRU bounds, and cache cleanup. Existing persistence, undo/redo, noise, and PNG regressions remained enabled; no visual tolerance was added or changed. Manual save/reopen or PNG inspection was not part of this cache-focused run. No new full-editor benchmark or cross-browser memory measurement was performed.

This is a narrow optimization of repeated pattern-instance construction, not a claim that procedural pixels were being regenerated, nor a universal rendering-speedup claim. The PNG-decoding, composition/readback, transient-noise-context, and native CanvasPattern-memory costs remain separate and unoptimized.

## CanvasPattern context-lifecycle correction (2026-11-05)

The prior cache benchmark covered a persistent context. A separate lifecycle probe found that PNG export creates one temporary canvas/context per tile but called `renderMap` with procedural-pattern caching enabled. In a reproducible 9,000 × 100 map with 128 px output tiles (71 contexts), a warmed editor pattern was evicted: the export context batch produced 71 misses, 8 LRU evictions, and left 64 `CanvasPattern` entries. The entry-count limit worked, but it allowed temporary contexts to churn the global LRU and retain patterns/sources after the export canvas was resized to 1 × 1.

`renderFullMapImpl` now opts out of this LRU for each tile render. Patterns are still created for rasterization; only retention in the shared cache is skipped. After the change, the repeated-export regression confirms that two complete 71-tile PNG exports leave the editor's one warmed entry intact, and the next editor draw is an exact cache hit. The production context remains stable across viewport renders. The prefab preview and noise-pattern viewer also reuse their DOM canvases; PNG tile contexts are the repeated short-lived production path identified here.

### Paired lifecycle probe

The alternating local Chromium probe used the same prepared grass source, same 9,000 × 100 project, 71 distinct 160 × 132 contexts per sample (128 px output plus bleed), four warm-up samples, and 20 measured samples per path. Times include canvas/context creation, `renderMap` submission, and canvas shrink; they exclude pixel readback, PNG compression, and Blob assembly:

| Temporary-context behavior | Median | p95 |
|---|---:|---:|
| Old behavior, global LRU enabled | 47.3 ms | 51.1 ms |
| Corrected behavior, cache bypass | 46.7 ms | 51.2 ms |

This shows no meaningful render-time improvement; the p95 is effectively unchanged. The justified benefit is removal of LRU churn and preservation of the warmed editor entry, not faster export rasterization. A separate persistent-editor probe used 20 measured batches of 50 frames after four warm-up batches and returned 0.020/0.028 ms median/p95 per cached frame and 0.028/0.038 ms with bypass. Those per-frame values are below useful timer resolution for a performance claim; they do not establish an editor-frame gain.

The cache-key review found another concrete edge case: `JSON.stringify` maps non-finite numeric values to `null`. Although `validateProject` rejects non-finite texture transforms, internal in-memory rendering can bypass project validation. A browser reproduction rendered NaN then Infinity offsets through the same cached path and differed from the direct Infinity reference in 11,724 RGB channels (maximum delta 40). Such transforms now bypass the cache, preserving direct rendering behavior without normalizing the invalid values. Finite values remain exact keys; there is no rounding, and a fresh `DOMMatrix` is assigned only when creating a pattern.

`/tests.html` passed **153/153**; `tools/scripts/check-js.cmd` passed. New tests cover repeated multi-tile PNG exports retaining the editor cache hit and exact output, plus direct-reference parity and project-validation rejection for non-finite transforms. No project data, generated source pixels, renderer composition, export dimensions, tolerances, LRU limit, asset cache, or noise cache changed.

The LRU still limits entries rather than native memory. Its map entries retain a pattern, seamless source, and owner tile; the diagnostics' source-byte estimate can count a shared source once per transform and is not CanvasPattern memory, JS heap total, or GPU allocation. This audit demonstrates references retained by the cache and editor-entry eviction, but does not measure native context retention, immediate garbage collection, or total process memory. On export failure/cancellation, each tile uses the bypass path and its canvas is shrunk in `finally`; this prevents those transient patterns from entering the renderer cache while leaving the editor cache untouched. Stage 7.4.0.3 remains blocked and Stage 7.4.0.4 has not started.

### Final regression coverage (2026-11-05)

The final review found no additional production-code defect, so the 64-entry cache, export bypass, and non-finite-transform bypass were kept unchanged. The production PNG route has one `renderMap` call site per export mosaic; the procedural-cache bypass is unconditional there, including scenes with lighting, vector/raster terrain, paths, and other objects. Each temporary canvas is reduced to 1 × 1 in `finally`; export abort/failure follows the same cleanup path.

The lifecycle test now covers two complete 71-mosaic exports, followed by a textured export cancellation and a callback failure after a band. The editor cache remains at one entry and hits on the next persistent-context render. This measures JavaScript Map membership and renderer-cache behavior, not native context release or memory reclamation.

The invalid-transform regression now checks all 12 combinations of NaN, positive infinity, and negative infinity across X/Y offsets, rotation, and scale. On the tested Chromium build, `DOMMatrix` produces non-finite matrix entries and `CanvasPattern.setTransform` does not throw; drawing may nevertheless yield unusual results. The renderer preserves the direct-call behavior and does not normalize invalid values, while ensuring these variants never enter the LRU. The model validator rejects them. Another test verifies missing properties versus explicit defaults, `0` versus `-0`, exact pixels, and a cache hit.

A source-lifecycle regression promotes a pattern via a cache hit, then evicts its owning procedural tile by creating 65 material-color variants. The dependent pattern is removed despite its recent pattern-cache access; rebuilding after eviction and after `clearRendererCache()` remains pixel-identical. The suite passed **155/155**, and `tools/scripts/check-js.cmd` passed. No production code or benchmark changed in this final verification; prior timing remains a non-significant difference, not a general performance claim.

Manual editor validation of the terrain-specific 7.4.0.3 gate remains outstanding. The stage stays blocked; Stage 7.4.0.4 has not started.

## High-frequency control render coalescing (2026-11-05)

Brush/path color, path opacity and texture scale, eraser size, path/terrain noise parameters, path-edge settings, ambient light, and day/night input handlers now update state synchronously and use the existing animation-frame render scheduler. An immediate render supersedes and cancels an outstanding scheduled frame; resetting transient editor state also cancels it. History remains on `change`, settings/autosave behavior is unchanged, and the final scheduled callback reads current project state.

The browser regression for the scheduler verifies that three same-frame updates create one callback, the callback observes the final value, a later frame can be scheduled, and a pending frame can be canceled. An integrated Chromium 150 / Electron 43.8.3 probe created a disposable empty 1,400 × 1,000 map and dispatched 10 color `input` events synchronously in one task: 10 requests, 9 coalesced requests, 1 scheduled execution, and 1 `renderMap` call. The single empty-map render submitted in 0.2 ms. A second same-task probe dispatched three color events then invoked the zoom button: it recorded 3 requests, 2 coalesced requests, 1 canceled pending frame, and exactly 1 immediate render, with no delayed duplicate. The equivalent pre-change handlers called `render()` per input, so the first burst would have submitted 10 renders; this is a source-derived count comparison, not a paired timing benchmark. The 90% reduction in render submissions for that burst does not make an individual render cheaper.

`/tests.html` passed **156/156** and `tools/scripts/check-js.cmd` passed. The test map was deleted. This historical run validates coalescing and cancellation, not visual equivalence on a populated map or improved real-map latency. At that time, no real user project was available; a later audit with `testes2.atlas.json` is recorded below. Path recoloring/raster regeneration, noise readbacks, terrain blend/preview, and integrated lighting/history costs were not changed or newly measured in this run. Stage 7.4.0.3 remains blocked; Stage 7.4.0.4 was not started.

### Freehand-path recoloring investigation

No color-only optimization was applied. `updateObject()` treats `color` as raster-affecting for freehand paths with persisted `pathRaster`, and `rasterizePathObject()` regenerates the PNG tiles. The tile renderer draws the complete path style into each 512 × 512 canvas and stores encoded PNG data URLs; color is therefore already baked into the persisted pixels. The existing browser test “caminho livre rasteriza em tiles persistentes sem perder sua geometria original” verifies that changing the path color produces different tile PNGs. Skipping rasterization would leave stale colors in rendering/export; separating color would require a persisted representation change, which is outside the authorized scope. No before/after timing was claimed because preserving current pixels requires the existing rerasterization.

### Remaining synthetic interaction profiles

The prior controlled diagnostics used synthetic projects, not the user's map. A 234-object scene (192 walls, 32 lights, 10 noisy paths) during an actual pointer drag produced 19 renders totaling 706 ms, with a 64.1 ms maximum. Nested `noiseDestinationReadback` phases totaled 375.8 ms across 120 reads; the pixel composite processed 1,286,016 pixels. These nested phase times must not be added to renderer totals. The implementation already reuses a bounded destination-readback canvas; each changed exact region still requires destination and noise pixel reads. No buffer or composition change was made without an exact pixel-equivalence candidate and a paired result.

A separate 12-frame, noise-free terrain fixture measured smart-blend preview at 13.9 ms median / 22.8 ms p95 / 26 ms maximum, versus 9.8 / 13.1 / 14.1 ms without blend. This small fixture does not establish blend as the dominant real-map cost. A 12-toggle day/night probe measured full renders at 18.2 ms median / 27.7 ms p95 / 47.6 ms maximum; `drawDayNight` itself was 0.5–2.9 ms, with 2.4–2.9 ms for the measured angle-driven mask rebuild. Composition dominates those samples more than the mask, so lighting was not rewritten. A separate 30-event brush-color probe measured renderer median 12.8 ms / p95 26 ms / maximum 29.6 ms; this is not directly comparable to the later empty-map coalescing probe. None of these synthetic measurements reproduces or resolves the reported real-map stalls.

## Noise readback investigation (2026-11-06)

The requested timestamped report snapshots were not present; this investigation updates the current canonical reports. No scheduler, regional terrain cache, export path, persisted format, noise seed, or noise formula was changed.

### Measurements

The controlled baseline used the reconstructed synthetic 234-object editor fixture (192 walls, 32 lights, 10 noisy paths), Chromium 150 / Electron 43.8.3, a 960 × 640 viewport, 2,400 × 1,800 project, zoom 1, `transition-erosion`, lighting off, and the production-default main context (`alpha:true`, `srgb`, `unorm8`, `willReadFrequently:false`). This is not a real user map and is not assumed to be the exact fixture from the earlier 706 ms observation.

On the baseline fixture, a cold render after cache clear measured 130.8 ms. Six visible paths each performed one pattern and one destination readback over 122 × 63 pixels (7,686 pixels each). The destination-readback parent phase was 81.3 ms, with 80.3 ms in its nested `getImageData`; destination copy was 0.8 ms, pattern readback 1.4 ms, and the pixel loop 3.6 ms. These nested phases overlap and must not be added to the full renderer time. A subsequent diagnostic run on the same reconstructed scene measured six destination `getImageData` calls at 13.3 ms total / 3.6 ms maximum, with a 14.6 ms inclusive destination-readback phase. The large cold-run variance is retained rather than averaged away.

The separate 5-warmup / 30-sample interaction profile measured warmed static renders at 1.4 ms median / 2.2 ms p95; 19-render drags at 191.6 / 241.7 ms median / p95 per gesture (299.9 ms maximum); zoom changes at 9.9 / 13.3 ms; and intensity changes at 11.5 / 14.7 ms. Across 570 drag renders there were 3,420 destination and 3,420 pattern reads, 25,545,618 pixels accumulated across the counted read/copy/composite work, and 12,049,990 modified pixels. These remain synthetic renderer timings, not physical input latency or FPS.

The diagnostic change now records, during the existing pixel loop, each nonzero-alpha sample's bounding rectangle and active-pixel count. In one cold scene pass, each 122 × 63 region had 3,602 nonzero-alpha pixels and a 118 × 55 bounding rectangle (6,490 pixels, 84.4% of the region). Thus an alpha-bounds crop could reduce destination area by at most 15.6% here, but it requires scanning the full sample before destination readback. The existing pixel loop already scans that full region.

### Candidate and decision

The only small candidate considered was to scan the composited sample for alpha bounds, then crop destination copy/read/write to that rectangle. A readback-only browser microbenchmark used the same six regions, 5 warmups, 30 measured samples, alternating full and cropped operations, and a `willReadFrequently:true` temporary destination context. Full-region and cropped reads had the same 2.4 ms median; p95 was 4.7 ms and 3.9 ms, respectively. A crop used 6,490 rather than 7,686 pixels per region. The copied crop matched the corresponding full-copy pixels exactly (zero channel mismatches).

This microbenchmark is not a full renderer A/B: its alpha mask used the measured rectangle, not the exact per-pixel sample, and it did not include complete noise composition, cache hits, pan/zoom, or export. It shows no reproducible median gain, while the candidate adds a full-region scan and does not establish end-to-end equivalence. Therefore the crop was not implemented. Reading the main canvas directly instead of the existing reusable readback buffer was also rejected: prior probes showed output differences, so its convenience cannot justify changing the reference. The reusable bounded readback canvas was already present and is not counted as a new optimization.

No operation was proven redundant. The sample read supplies per-pixel luma and alpha; the destination read supplies current RGB and transparency; the destination copy/clear protects buffer contents; the pixel loop applies the existing formula and skips zero-alpha pixels; and `putImageData` commits the result. Their exact costs are separately visible in diagnostics, including region dimensions, read/copy pixel counts, loop counts, and modified pixels. Pattern creation/preparation and drawing the base path are measured independently. Parent and nested phase times remain inclusive.

### Code, tests, and limits

`renderer.js` only gained diagnostic counters for nonzero-alpha pixels and their bounds; the output path is unchanged. The existing noise-composition regression now checks readback call/area counts and active-bound reporting. `tools/scripts/check-js.cmd` passed. `/tests.html` passed 155/156; the sole failure is the existing PixiJS render test's unavailable fixture (HTTP 403). The noise-composition regression passed, including the existing RGB tolerance; no tolerance was widened.

The complete cropped-composition output was not pixel-compared because no candidate was retained. The readback-copy microbenchmark's zero-delta result is limited to the copied region and is not a proof of full renderer equivalence. There was no real-map validation; the synthetic fixture has lighting disabled. No conclusion is made about real-map latency, 60 FPS, native Canvas memory, or export performance. Recommendation: keep the current readback/composition implementation and retain diagnostics; do not adopt the crop absent a full controlled A/B with a consistent gain and exact complete-frame equivalence. Stage 7.4.0.3 remains blocked; Stage 7.4.0.4 was not started.

## Noise diagnostic audit and fixture 403 follow-up (2026-11-06)

The requested report snapshots `ETAPA-7.4.0-AUDITORIA(8).md` and `RENDERER-PERFORMANCE(20261106-040512).md` are not present in the workspace; this addendum records the follow-up in the canonical reports.

### Diagnostic audit

The first active-bounds implementation added a per-pixel conditional and coordinate/min/max updates inside the production noise-composition loop, even when diagnostics were disabled. It also accumulated a `noisePixelsModified` value that counted pixels eligible for the formula, not pixels whose RGB actually changed. This was diagnostic overhead and ambiguous naming, not a visual defect.

The correction removes all bounds/count accumulation from the composition loop. With diagnostics enabled only, a separate `noiseActiveRegionDiagnostics` phase scans the already-read composite and destination `ImageData` after the formula loop. With diagnostics disabled, that scan and its per-pixel work are skipped. The formula, iteration order, alpha handling, `putImageData`, pattern/destination reads, caching, and export behavior are unchanged. The diagnostic-only scan is separately timed; it is not part of `noisePixelComposite` or the inclusive `noiseDestinationReadback` phase.

Counter meanings are now explicit: `noisePatternReadPixels` and `noiseDestinationReadPixels` are cumulative readback areas; `noiseDestinationCopiedPixels` is area copied into the readback canvas; `noisePixelsProcessed` is the full region scanned by the formula loop; `noisePixelsWithAlpha` counts nonzero-alpha pixels in the combined noise/coverage sample; `noisePixelsComposited` counts those sample pixels whose destination alpha is also nonzero and for which the formula runs (not necessarily an RGB value change); and `noiseCompositeWrittenPixels` is the full `ImageData` area submitted to `putImageData`, not a count of changed pixels. Each `noiseActiveRegions` record reports the exact sample dimensions, nonzero-alpha pixel count, minimum enclosing bounds, and the bounds rectangle's area. Region arrays retain only the last 200 entries while counters remain cumulative. Parent and nested phase timings remain inclusive and must not be added together.

The noise regression now checks the diagnostics against the exact post-mask alpha and destination-alpha data, checks that the diagnostic pass is measured, verifies no counters/phases are recorded when disabled, and compares all output RGBA bytes with diagnostics enabled versus disabled. The pre-existing comparison to the formula reference still uses its original maximum RGB delta of one; no RGB or alpha tolerance was widened.

### PixiJS fixture failure

The failing test resource was the checked-in local `wwwroot/tests/fixtures/renderer-basic.atlas.json`; it is not an external server or package. Under the `file:///D:/CriadorDeMapas/wwwroot/tests.html` run, `fetch("/tests/fixtures/renderer-basic.atlas.json")` resolved to `file:///D:/tests/fixtures/renderer-basic.atlas.json`; Chromium returned 403 with “File does not reside within a trusted folder.” Fetching the actual file URL succeeded, and the local HTTP endpoint returned 200. PixiJS itself is imported from the checked-in `wwwroot/vendor/pixi/pixi.js`.

Both `tests.js` and `renderer-equivalence.js` now resolve this fixture relative to their own module URL, so the same checked-in file works in both `file://` and HTTP test runs. No test was removed or skipped. The required `tools/scripts/check-js.cmd` passed. The full `/tests.html` run at `http://localhost:5175/tests.html` passed **156/156**, including the PixiJS test and noise regression, with zero failures.

### Remaining real-map validation

At the time of this noise-readback follow-up, no real user project was available. A later audit was performed with `testes2.atlas.json`; see the addendum below. That audit does not retroactively change the synthetic-only scope or claims of the noise microbenchmark.

The changed files for this follow-up are `renderer.js` (diagnostic-only accounting), `tests.js` and `renderer-equivalence.js` (fixture URL and regressions), and the canonical audit/performance reports. No composition pixels, tolerances, persistence, PNG export, scheduler, or cache policy changed. Stage 7.4.0.3 remains blocked pending real-map manual validation; Stage 7.4.0.4 was not started.

## Real-map follow-up — `testes2.atlas.json` (2026-11-06)

This addendum records a separate real-project audit. It does not claim that the noise readback crop candidate was implemented or that its synthetic benchmark predicts performance on this map.

### Map, preservation, and round-trip

The original is 109,168,851 bytes, format v3, 1,400 × 1,000. The original, backup, and validation copy were rechecked with SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`; the original was not overwritten. Inventory: 39 objects, 1,244 assets, six raster-surface tiles, 84 raster path tiles, 17 paths (15 rivers, two roads; 5,810 points), 10 images, three walls, one door, eight lights, six layers, one `grass` raster surface, lighting/day-night, 10 `water-ripple` paths, three `transition-erosion` paths, and four paths without a noise pattern. There are no vector terrain objects or text objects. Compared with the earlier `testes.atlas.json` (108,807,782 bytes; 19 paths, 7,136 points, 93 path raster tiles, 1,244 assets, six layers), this sample has fewer path points/tiles but adds a raster surface, walls, a door, lights, and active day/night; the earlier sample had no surface raster, walls, or lights and its day/night lighting was off.

The portable file limit remains 320 MiB. The map is below it, but embedded assets total 104,849,556 characters—8,044 characters below the 100 MiB category limit. Path raster tiles total 3,032,996 characters and the surface raster 632,380. Opening and validation succeeded without a size error. The application exported a 109,168,851-byte JSON file; `parseProjectFile` and `validateProject` reopened it and confirmed v3, dimensions, and object/asset/tile counts. The exported file was validated in memory rather than imported as another persistent project, avoiding a second 109 MB storage copy. The locally saved project remained intact after browser reload.

### Confirmed defects and code changes

The previously fixed persisted-tile cache churn was checked on this map. Before the fix, an idle interval of about four seconds produced 120 renders and 170 tile releases/decodes. The cause was cache cleanup not treating persisted raster path/surface tile IDs as active map references. `renderer.js` now preserves those references independently of the last-frame asset IDs, without changing band-export release behavior. After warming the cache, a 2.507-second idle interval had zero renders, releases, reloads, or readbacks. The regression in `tests.js` fails before and passes after the fix. This confirms idle stability, not an overall cold-open or interaction speedup.

A separate history bug occurred when switching projects: `clearHistory` cleared history stacks but did not refresh toolbar state or the lighting/day-night snapshots. A stale snapshot could be applied after a scripted setting change without a fresh focus event; the stored `testes` project remained intact. `app.js` now synchronizes controls and snapshots on clear and snapshot restoration, with a `DocumentHistory.clear` regression in `tests.js`. In the browser, opening the map left Undo/Redo disabled; a day/night edit followed by Undo/Redo/Undo preserved the map's counts and returned to `day`.

### Measurements and interpretation

Environment: Windows x64, Chromium 150 / Electron 43.8.3, viewport 872 × 780, DPR 1. Samples measure synchronous JavaScript and Canvas 2D submission, not physical input latency, GPU completion, or FPS. Five warmup pairs followed by 30 zoom pairs produced 60 `renderMap` calls: mean 31.96 ms, p95 40.1 ms, maximum 50.1 ms. `drawLighting` measured mean 8.42 ms, p95 11.9 ms, maximum 16.3 ms.

Thirty pan gestures after five warmups produced 65 renders: `renderMap` mean 140.3 ms, p95 411.2 ms, maximum 444.6 ms; `drawLighting` mean 92.1 ms, p95 328 ms, maximum 414.2 ms. There were 137 scheduled render requests, 56 coalesced, 79 scheduled executions, 28 preview frames, and 32 day/night mask builds/evictions. Playwright gesture durations (p50/p95/max 268/956/961 ms) include driver overhead and waits, and are not physical input latency. The lighting phase was the dominant measured pan cost, but there was no equivalent before/after profile to justify an optimization. Estimated cache residency was 94,497,920 bytes for 92 pinned images versus a 128 MiB target. `performance.memory` reported 127,171,728 bytes used in one reading, not a peak. Estimated PNG export memory was 262 MiB at 1× and 299 MiB at 2×; these are estimates, not measured process peaks.

### Editing, exports, and remaining coverage

Manual edits to a path (color/noise intensity), wall thickness, door state, light intensity, and day/night were undone/redone and restored; save/reopen preserved the project counts and final values. PNG exports decoded in Chromium: `testes2-real-audit-1x.png`, 1,400 × 1,000 (1,897,230 bytes), and `testes2-real-audit-2x.png`, 2,800 × 2,000 (6,444,436 bytes). Visual inspection of the 2× output found no obvious clipping in inspected areas. The existing `testes2.png` reference is 4,200 × 3,000 (3×), so no same-scale pixel comparison was possible. The raster-surface brush attempt did not change hashes for the six tiles; manual raster-surface editing is unverified. Regional vector-terrain cache validation is not applicable to this map, and text rendering, exhaustive off-document clipping, and the full manual interaction matrix remain unverified.

`tools/scripts/check-js.cmd` passed and `/tests.html` passed 160/160 with no failures or skipped tests. A non-blocking Chromium `getImageData`/`willReadFrequently` warning was observed. The audit changed `renderer.js`, `app.js`, and `tests.js`, plus the canonical reports; it did not alter persisted format, noise formulas, tolerances, PNG fidelity, or the renderer architecture. Stage 7.4.0.3 remains blocked by incomplete visual/manual coverage; Stage 7.4.0.4 has not started. No general performance gain or full renderer validation is claimed.

## Real-map continuation — cache lifecycle, lighting A/B, raster edit (2026-11-06)

The original and backup remained 109,168,851 bytes with SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. Work used the local `testes` copy. After save and reopening from the project library, it retained 39 objects, 1,244 assets, six raster-surface tiles, 17 paths, and enabled lighting/day-night at `day`; all six tile hashes matched baseline. The brush color `#d8992c`/override, size 36, softness 4, `soft` preset, and `grass` texture were restored before saving and checked after reopening with the terrain tool selected.

### Cache lifecycle on the populated map

After warming, resetting diagnostics, and waiting idle for 3 seconds, there were zero renders/releases; 92 decoded images remained pinned, an estimated 94,497,920 decoded bytes. Opening `Mapa sem título` reduced decoded/pinned images to zero; reopening `testes` loaded and pinned 92 images again. This verifies retention while referenced and release on project switch. Total cache and `performance.memory` readings are estimates/snapshots, not peaks. No externally forced memory-pressure or concurrent LRU-eviction test was performed.

### Controlled pan A/B

Chromium 150 / Electron 43.8.3 on Windows x64; 872 × 780 viewport, DPR 1, fixed zoom and reversible pan trajectories. Four conditions used five warmup pairs and 15 measured samples each. Values are median / p95 / max milliseconds. These are synchronous JavaScript/Canvas 2D submission timings, not FPS, physical input latency, or GPU completion. Inclusive/nested phase timings must not be added.

| Dynamic lighting | Day/night | `renderMap` | `drawLighting` | `drawDayNight` | `drawPointLights` | Renders / scheduled requests / coalesced |
|---|---|---:|---:|---:|---:|---:|
| On | On | 90.95 / 92.15 / 92.15 | 7.83 / 7.95 / 7.95 | 6.75 / 7.00 / 7.00 | 0.95 / 1.05 / 1.05 | 31 / 225 / 126 |
| Off | On | 89.90 / 93.63 / 93.63 | 6.85 / 15.10 / 15.10 | 6.80 / 15.03 / 15.03 | 0 / 0 / 0 | 35 / 225 / 127 |
| On | Off | 72.13 / 83.60 / 83.60 | 1.13 / 2.05 / 2.05 | ≈0 | 1.05 / 1.85 / 1.85 | 41 / 225 / 125 |
| Off | Off | 71.90 / 80.27 / 80.27 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 42 / 225 / 136 |

A real angle change from 135° to 145° caused one cold mask rebuild: `drawDayNight` took 329.8 ms and inclusive `renderMap` took 452.8 ms. In the following warmed pan, all 15 observed calls hit the mask cache and `drawDayNight` averaged 7.93 ms. The warm A/B shows small lighting-phase cost relative to the variable overall render time; the cold rebuild is expensive, but no minimal renderer change was demonstrated to reduce warm pan safely. No renderer code was changed. The earlier 140.3 ms mean pan figure came from a different continuous-gesture procedure and is not directly comparable to these reversible warmed trajectories.

### Raster surface, export, and asset limit

A real magenta brush edit changed only surface tile `(0,0)`, from 85,518 to 92,746 characters; the other five tiles were unchanged. Undo and Redo were exercised. The final saved state restored all six baseline hashes, including `(0,0)` SHA-256 `73c4a4176b2bfe0a69af1b515ff4a7558557b3d63266ba1f474df8174b737285`.

The reopened saved copy was visually confirmed to retain the edit. The edited export blobs were produced through the application UI from the page that still held that saved copy open, then compared with same-resolution references. The 1× output (1,400 × 1,000) differed by 6,144 pixels in a 98 × 81 bounding box at `(67,40)`, with 5,961 magenta pixels. At 2× (2,800 × 2,000), the edited crop differed by 25,296 pixels and contained 23,672 magenta pixels; a distant 100 × 100 crop had zero differences. After Undo and restoration, full pixel comparisons against the 1× and 2× references had zero differing pixels; output sizes were 1,897,230 and 6,444,436 bytes. The browser harness captured/decoded the export blobs but did not provide a download event to persist new PNG copies.

The project's embedded assets total 104,849,556 `dataUrl.length` characters, 8,044 below 100 MiB (104,857,600). The validator, UI asset importer, and portable exporter now share the same character-count predicate. Since validated Base64/Data URL strings are ASCII, that count equals bytes in the string representation, not decoded PNG bytes. Importing a 1,897,230-byte PNG through the UI was rejected with a clear 100 MiB message. The project remained at 1,244 assets and 104,849,556 characters; the import limit check precedes `saveAsset` and `project.assets` mutation.

The export mismatch was reproduced before the change: `serializeProjectFile` emitted a 104,859,553-byte file containing 104,857,601 `dataUrl` characters, despite the separate 100 MiB asset-category cap. `project-file.js` now checks the aggregate before starting serialization, while preserving the 320 MiB portable-file limit. `model.js` exposes the shared boundary predicate used by validation, import, and export. Regression coverage accepts one character below and the exact 100 MiB ceiling, rejects one character above, and verifies that over-limit export is rejected before producing a file. The limit and linear Base64 validation were not changed.

`tools/scripts/check-js.cmd` passed; `/tests.html` passed 161/161 with no failures. This continuation changed `model.js`, `app.js`, `project-file.js`, and `tests.js` for the shared asset-size guard; the renderer was unchanged. Forced memory pressure, vector-terrain regional-cache validation (no vector terrain is present), text rendering, and the full visual matrix remain pending. Stage 7.4.0.3 remains blocked; Stage 7.4.0.4 has not started.

## Validation closure attempt — vector cache and memory pressure (2026-11-06)

No persisted genuine vector-terrain project fixture was found in the repository or available real projects. `testes2` contains raster surface tiles, not vector terrain, and was not treated as a substitute. The existing deterministic in-memory test fixture was used as synthetic coverage: 1,800 × 1,200 map, three actual `type:"terrain"` objects (grass/sand/stone), `terrain-grain` intensities 0.12/0.28/0.45, and zero raster surfaces. It was not persisted, so there is no fixture file size/hash to report.

Direct and regional paths used equivalent production Canvas 2D contexts (`willReadFrequently:false`), viewport 960 × 640, same camera origin, and fully prepared regions. At 0.5×/1×/2×, cache entries were 12/4/1, with zero pending builds. The comparison found 5/47/489 differing RGB channels, max deltas 1/1/2, and zero differing alpha channels. These are nonzero deltas; no equivalence claim or tolerance approval is made. A side-by-side browser screenshot at 1× showed no obvious macroscopic loss in the inspected crop, but the screenshot is session evidence rather than a versioned file. Automated matrix coverage also exercises pan within prepared regions, a crossing at x = -512, pending-region fallback, return to a prepared scale, and local invalidation/rebuild. No production renderer policy changed.

Noise-off and whole-map 2× comparisons remain prior evidence from 2026-11-02, not a complete repeat or visual inspection in this session. Screenshots for every zoom/edit/save/reopen/export state were not captured. No real persisted vector project was visually inspected, and the visual boundary matrix remains incomplete.

### Controlled cache and decoded-image pressure

A disposable in-memory vector fixture was used for cache-budget pressure. At 1.5×, 12 prepared regions estimated 33,368,256 bytes and total renderer caches estimated 38,719,520 bytes. Switching to 1.25× caused one LRU eviction; during preparation there were three pending builds, 20 entries, and 48,049,856 regional-cache bytes. Once settled, two evictions had occurred, 22 entries used 49,508,192 bytes, within the 50,331,648-byte regional limit. The pressure regression asserts direct-fallback pixels have zero differing channels while builds are pending. It now additionally exports PNG after eviction, verifies 1,800 × 1,200 output, and asserts zero viewport-tile hit delta; the observed blob was 117,296 bytes.

A separate disposable fixture referenced seven generated 2,304 × 2,304 PNGs as active image objects. Estimated decoded image bytes reached 148,635,648, exceeding the 134,217,728-byte target by 14,417,920. All seven remained pinned and zero were released. Explicit cache clear then left zero decoded images and zero estimated image bytes. `performance.memory.usedJSHeapSize` was 6,633,421 bytes before, 7,591,620 during, and 7,591,620 after; these readings do not include decoded native image/canvas/GPU memory. `performance.measureUserAgentSpecificMemory` was unavailable because `crossOriginIsolated` was false, and total browser/process RSS was not observable. Thus, decoded-cache over-target behavior, LRU eviction, active-image pinning, and reconstruction/export after eviction were exercised; physical system-memory exhaustion was not simulated.

### Asset boundary recheck and final status

The original and backup were rechecked at 109,168,851 bytes and SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. The original was imported as a disposable browser copy; the UI rejected an additional PNG with the expected 100 MiB message. The stored project remained at 1,244 assets / 104,849,556 `dataUrl` characters. The test copy was deleted and the isolated browser library/storage returned to empty. Automated boundary tests passed below the ceiling, at exactly 100 MiB, and one character above; over-limit serialization rejects before producing a Blob and does not mutate its input. The 100 MiB asset ceiling, 320 MiB file limit, and linear Base64 validation were unchanged.

`tests.js` is the only code file changed in this closure attempt: it now verifies PNG export after regional LRU eviction without reusing viewport tiles. A first run in a reused browser tab stopped advancing during an existing persistent-tile resampling test; that tab was navigated away, and a fresh isolated `/tests.html` run completed 161/161. `tools/scripts/check-js.cmd` passed. No renderer implementation or visual tolerance was changed.

**Stage 7.4.0.3 remains blocked.** Remaining evidence: a genuine persisted vector-terrain project with recorded size/hash; the complete manual visual matrix at 0.5×/1×/2× with noise on/off, region boundaries, editing/history/save/reopen/export; and process-wide memory observation in an environment that exposes it. The measured RGB deltas remain unapproved. The minimum next step is obtaining a genuine vector project (or explicit authorization to use the synthetic fixture as complementary coverage only) and completing the screen-level matrix with same-resolution exports. Stage 7.4.0.4 has not started.

## Focused follow-up — cache accounting and real-map smoke test (2026-11-06)

The two over-budget figures refer to different caches. The regional terrain cache ended at 49,508,192 bytes after two LRU evictions, below its hard 48 MiB/50,331,648-byte cap. The 14,417,920-byte overage was decoded-image RGBA estimation: seven distinct active 2,304 × 2,304 images accounted for 148,635,648 estimated bytes against the best-effort 128 MiB/134,217,728-byte target. The estimate sums `naturalWidth × naturalHeight × 4` for each entry in `loadedImages`; the diagnostic marks the target approximate. All seven images were live map references and remained pinned in `activeMapImageIds`/`lastRenderedAssetIds`. No duplicate accounting or regional eviction failure was evidenced in this fixture.

This image target is not a hard cap for a live working set. Evicting a still-referenced image could trigger repeated decode/invalidate work without reducing the map's working set. Unreferenced images are released by periodic cleanup; `clearRendererCache` releases decoded images and resets those references on project changes. Zoom-specific regional tiles remain subject to the separate strict LRU budget. Available tests do not demonstrate unbounded persistent growth, although a project whose active decoded assets exceed 128 MiB can remain over target. No cache limit, tile size, pinning rule, or renderer code changed.

A disposable copy of `testes2.validation-copy.atlas.json` (109,168,851 bytes, same SHA-256 as the original) was loaded in the actual Canvas 2D editor. Repeated pan/zoom and switching among freehand, road, river, and terrain tools were attempted, along with an attempted gesture/Undo/Redo/Undo sequence. Switching tools while a path was still being constructed raised a discard confirmation; it was explicitly accepted. Since that interaction script was interrupted by the dialog, a separate pan/zoom-only smoke ran for 135 seconds (three 45-second intervals), followed by another zoom-in/zoom-out sequence. At the end, the editor was still visible, save status reported saved, and no `pageerror` was observed. The test copy was then deleted from the browser's local library. This supports visual responsiveness in that scenario, not a latency measurement or a complete functional pass for each gesture/full visual matrix. No render timings, input latency, or FPS were collected. The user-reported substantial improvement in tool fluency is qualitative only and is not presented as a benchmark.

After testing, the original, backup, and disposable copy each remained 109,168,851 bytes with SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`; the imported browser copy was deleted. `tools/scripts/check-js.cmd` passed and `/tests.html` completed 161/161 with no failures or pending tests. No production code or on-disk project file was changed, and the persistence format, PNG behavior, noise formula, visual tolerance, and cache budget remained unchanged.

**Status remains blocked:** no persisted genuine vector-terrain project was found; direct/regional RGB differences remain unapproved; the full manual 0.5×/1×/2× matrix and process-wide memory measurement remain outstanding. Stage 7.4.0.4 was not started.

### Real-map cache and heap snapshot — 2026-11-06

On the reopened real map in the Canvas 2D editor, diagnostics reported 92 pinned decoded images, 94,497,920 estimated decoded RGBA bytes, a 134,217,728-byte best-effort target, and zero bytes over target. The regional vector-terrain cache reported zero resident tiles and zero pending builds, with its separate 50,331,648-byte hard budget. This is expected for the map's raster terrain surfaces and is not evidence that the regional vector cache was exercised.

`performance.memory.usedJSHeapSize` reported 123,564,462 bytes at the first snapshot and 129,715,622 bytes during a later, incomplete automated pan/zoom attempt. These are isolated JavaScript heap readings, not a paired controlled memory-growth test and not process/RSS, decoded native image, Canvas backing-store, or GPU measurements. `performance.measureUserAgentSpecificMemory` remained unavailable because the page was not cross-origin isolated. The prior 135-second interactive smoke and its limitations remain the only completed repeated-pan/zoom evidence; no new timing, FPS, latency, or memory-stability claim is made. No cache policy or renderer code changed.

### Controlled continuation — local fixture search and interaction smoke (2026-11-06)

The local search covered `.atlas.json` files in the workspace, its test fixtures, and Downloads, plus the browser's local project library. No persisted project containing a vector `type:"terrain"` object with active noise was found; the browser library was empty before the test. The on-disk candidates included `testes.atlas.json` (108,807,782 bytes; SHA-256 `37914F0EDBB9F2BACCCBBDC874BEBE4AD545C0AFB6AA726FBBC0ABC7B60CCD30`), `Mapa-sem-título.atlas.json` (108,807,782 bytes; SHA-256 `9D355CA4986FF69F55E245FE691FC99AD66591BC40965E0A4B4DCE28CF7926B4), `testes2-real-audit-roundtrip.atlas.json` (109,168,851 bytes; SHA-256 `99C5D5E3BB53496DB0E59CD2173BD3B08EC249B59A2081D5F656F82C2C447666`), and the real-map original/copy. The reports already describe the in-memory three-material/noise fixture; it is synthetic coverage and does not satisfy this persisted-project requirement.

For general real-editor interaction only, the disposable `testes2.validation-copy.atlas.json` raster-surface project was imported, zoomed and panned six times, edited with one completed terrain-brush gesture, and exercised through Undo/Redo/Undo. Save status was confirmed; after navigating to the library and reopening, Undo/Redo were both disabled and the project was saved. No console errors or `pageerror` were observed in the recorded interaction sequence. The imported project was deleted from browser storage. The real map has raster terrain surfaces, so its reported regional vector-tile count of zero is expected and cannot be used to claim vector-cache coverage.

The original, backup, and disk copy each remained 109,168,851 bytes with SHA-256 `B5E8479A45668C4EFAF6F78A4082E1F8C43CF26751D796F3F1C56159CF984528`. `tools/scripts/check-js.cmd` passed. A fresh visible `/tests.html` run completed **161/161**, with zero failures and zero pending tests. No production code, cache policy, noise formula, persisted format, export behavior, or pixel tolerance changed. No new timing or memory measurement was collected; process/RSS, Canvas backing-store, and GPU memory remain unobservable in this browser context. The 7.4.0.3 vector-cache visual matrix remains blocked, and Stage 7.4.0.4 has not started.

### Freehand path rasterization canvas reuse (2026-11-07)

The completed-stroke path rasterizer previously created a DOM canvas and a `willReadFrequently` 2D context for each 512 × 512 tile. Tiles are produced sequentially, so a single scratch canvas/context can be cleared and reused while each tile keeps its existing map-coordinate translation. The scratch canvas is still released by resizing it to 1 × 1 in `finally`.

The renderer's other caches, the path's persisted vector points, tile layout, PNG encoder, noise formula, and export behavior are unchanged. A browser regression uses the old independent-canvas-per-tile algorithm as a same-browser oracle and requires exact tile coordinates and PNG Data URLs.

#### Paired benchmark

Chromium 150 / Electron 43.8.3, Windows x64; 1,800 × 520 px synthetic freehand road, 28 points, 28 px width, blended edge, no noise, five nonempty 512 px output tiles. Four warm-up runs preceded 20 alternating pairs. The reference recreated the old fresh-canvas/context-per-tile flow; the optimized measurement called `rasterizeFreehandPath`. `performance.now()` spans the synchronous rasterization, alpha readbacks, and PNG encoding.

| Path | Median | p95 |
|---|---:|---:|
| Fresh canvas/context for each tile | 30.7 ms | 36.2 ms |
| Reused scratch canvas/context | 23.4 ms | 32.4 ms |

The PNG Data URLs and tile coordinates matched exactly. In this fixture, median synchronous rasterization time was 23.8% lower and p95 was 10.5% lower. This is a single local synthetic A/B, not a general editor-latency, FPS, GPU, noise-on, or cross-browser claim. The older 26.2 ms freehand figure is not used as a before value because it was not measured with this matched fixture. Actual UI gesture latency and save/reopen interaction were not measured in this round.

`tools/scripts/check-js.cmd` passed; `/tests.html` passed 161/161 with no failures or pending tests. The edit is scoped to freehand path rasterization and independent of the blocked regional vector-terrain cache in Stage 7.4.0.3. Stage 7.4.0.3 remains blocked; this increment does not validate the full 7.4.0.4 scope.

Next, run a controlled real-editor freehand gesture followed by Undo/Redo, save/reopen, and PNG export, measuring noise-on and noise-off rasterization separately. Use that result to determine whether another freehand optimization is justified before assessing the planned river/road work.

### Skip wall-junction indexing when no junction walls exist (2026-11-07)

`drawMapContentImpl` previously built a layer map and a project-wide object-order map on every render before it knew whether any wall junctions could be drawn. The scene preparation already retains objects grouped by type and layers by ID. The junction pass now reads only the cached wall list, returns a shared empty map for projects without walls or without topological junction walls, and builds an ordering map over walls only when a junction candidate exists. Filtering preserves the walls' relative project order, which is the only order used by the junction reducer.

A browser regression constructs 1,000 paths on a hidden layer with no walls, checks the no-wall bypass counter, and compares every rendered pixel with the empty reference. Existing L/T/crossing junction tests cover the topology path. `tools/scripts/check-js.cmd` passed and `/tests.html` passed 162/162.

#### Isolated A/B

Chromium 150 / Electron 43.8.3, a warmed 640 × 400 Canvas 2D viewport, 4,000 paths on a hidden layer, five warmups, and 20 measured samples. Stable project/assets references were reused so scene preparation was outside the measured frames.

| Measurement | Before | After |
|---|---:|---:|
| `wallJunctionIndex` mean | 0.190 ms | 0.005 ms |
| `renderMap` median / p95 | 0.3 / 0.5 ms | 0.1 / 0.3 ms |

This synthetic, no-visible-content fixture isolates avoidable per-frame map construction and must not be presented as a real-project or general interaction benchmark. Its short synchronous timings are close to browser timer granularity; no FPS, physical latency, or GPU-completion claim is made. The structural reduction is that a no-wall scene no longer constructs/maps all 4,000 unrelated objects for junction ordering.

A separate direct-destination-readback candidate for `willReadFrequently:true` contexts was evaluated for noisy freehand rasterization, then discarded: it did not reduce the destination-readback phase reproducibly and complete noisy runs varied substantially. No readback-path change remains in the code.

Next, profile noisy river/road rendering in a real editor context, separately for first render, pan/zoom, and preview, before changing noise composition. Stage 7.4.0.3 remains blocked by unapproved RGB deltas and incomplete manual validation; this independent culling/index optimization does not complete Stage 7.4.0.4.
