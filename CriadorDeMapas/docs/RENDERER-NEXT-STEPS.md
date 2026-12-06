# Renderer interface, equivalence tests, and PixiJS PoC

> Historical implementation notes: the fog subsystem described in this document was removed with schema v2. The v1 project migration strips only fog-specific state and preserves lighting/occlusion. Remaining references below describe the pre-removal design and are not current runtime behavior.

## Current architecture

The Canvas 2D renderer remains the default and production backend. The editor owns the current document, selected objects, active tool, camera, interaction previews, and user commands. Both renderer adapters receive the same project, assets, and normalized options; persistence and history remain separate modules.

The PixiJS 8.22.0 backend is an explicitly selected, partial proof of concept (`?renderer=pixi`). It covers ordered layers, square and hex grids, basic shapes, image sprites, opacity, rotation, viewport resize, and the existing camera's zoom/pan. Its checked-in local bundle includes PixiJS's CSP-compatible static synchronization implementation and third-party license notices. It requires no build step or network access at runtime. Failed import, initialization, or rendering keeps or restores Canvas 2D.

## Hex-grid correction (completed before further renderer work)

The previous Canvas algorithm used `halfWidth * cos(angle)` for x but `size * sin(angle)` for y. Those unequal radii made the six sides different lengths, while the row spacing (`1.5 * size`) and stagger (`sqrt(3) * size / 2`) assumed regular pointy-top hexagons. It also traced every cell perimeter, causing shared edges to be submitted twice at partial opacity. No map data or serialized settings required migration.

The configured cell size is now the regular hex side length. The shared geometry in `geometry.js` uses pointy-top vertices, center spacing `sqrt(3) * size` horizontally and between nearest staggered rows, row spacing `1.5 * size`, and a half-column offset on odd rows. It enumerates each shared edge once and clips line segments to the map/visible viewport. Both Canvas 2D and PixiJS consume the same clipped world-space segments. When hex snapping is enabled, cursor positions resolve to the nearest cell center; square-grid snapping remains unchanged. Cell centers are globally anchored at world origin, including for negative rows.

Browser validation after this correction: **46/46 tests passed**. Geometry checks verify side length, horizontal and staggered center distances, two shared vertices for adjacent cells in both directions, unique edges and map/viewport clipping. The regression suite verifies square-grid positions are unchanged, hex snapping selects the expected cell, and PixiJS actually changes rendered pixels when the hex grid is enabled. The visual comparison page has a 1,800 × 1,200 map demo with 48 px hexes and zoom/pan controls; both backends show a continuous regular grid.

In a controlled grid-only 640 × 400 comparison at 100% zoom (1,400 × 1,000 map; 48 px cells), raw Canvas/Pixi raster output differed in 12,994 pixels and 38,761 channels, with maximum channel delta 182 and a full-viewport bounding region. The maximum was at the map's top-left border. Excluding a three-pixel viewport border, 11,680 pixels differed, but only 25 had a maximum channel delta above 32; the maximum interior delta was 54. These are observed backend rasterization/border differences, not an accepted pixel tolerance. Geometry is shared rather than separately approximated; broad whole-renderer pixel equivalence remains unproven.

Hex cell selection as a separate editor tool is not implemented. The nearest-cell calculation is used for the existing snap option and can support future cell-aware tools.

The principal public renderer entry points are:

- `renderMap(ctx, project, assets, options)`: synchronously draws the viewport into a `CanvasRenderingContext2D`. Options include camera transform, viewport size, grid, selection, previews, editor overlays, brush cursor, and whether dynamic lighting is included.
- `renderFullMap(project, assets, options)`: asynchronously exports a viewport-independent PNG `Blob` using bounded tiles/bands. It reports progress through the optional callback and does not rely on the currently visible canvas. `includeGrid` can explicitly include/exclude the grid; when omitted, export follows `project.grid.visible`.
- `blockingSegments(project)`: returns derived light-blocking line segments.
- `invalidateAssetCache(assetId, project)` and `clearRendererCache()`: explicitly invalidate renderer caches.

`renderer-interface.js` documents and validates the backend contract (`renderViewport`, `resize`, `exportMap`, and `destroy`) and normalizes viewport options at the boundary. `canvas-renderer.js` adapts the reference renderer without changing its export path. `pixi-renderer.js` is experimental and explicitly advertises features it does not support.

Supporting exports expose optional aggregated diagnostics, Canvas invalidation registration, and alpha-contour extraction. They are implementation/testing utilities rather than a stable renderer contract.

## PNG grid export correction

The reported omission was present in the supplied app code: the PNG button explicitly sent `includeGrid: false`, overriding the existing grid-visibility setting. The button now passes `project.grid.visible`; the renderer also defaults an omitted `includeGrid` option to that same setting. An explicit `false` still exports without a grid. No new UI option or map-format change was needed.

The grid remains part of Canvas map composition and is calculated in map coordinates. Full-map exports use the existing bounded tile/band path with an identity-scale camera translated only by each tile's map offset. The shared `hexGridSegments` geometry remains the source for hex grids; the optional PixiJS backend continues to delegate PNG export to this Canvas path.

Browser regression decodes the PNG and compares square and hex grids at multiple cell sizes/map dimensions against a full-map Canvas reference, including hidden-grid and omitted-option behavior, arbitrary viewport-camera values, and expected PNG dimensions. Square output and disabled-grid output are pixel-identical in these fixtures. Hex path clipping across tile canvases produces only small browser antialiasing differences: tests require a maximum channel delta of 3 and fewer than 1% differing pixels against the deterministic Canvas reference. The >8,192 px tiled test checks a real square-grid stroke crossing a tile boundary, as well as a map object crossing the same boundary. The current browser suite passes **47/47 tests**.

### Dependency flow

`app.js` owns editor state and event handling and calls `renderMap` for viewport updates. It also chooses export options and calls `renderFullMap`. The app passes project and asset data; it does not access the renderer's pattern, image, visibility-polygon, or segment-index caches.

`renderer.js` composes ordered model layers into Canvas 2D, draws objects and assets, and owns dynamic lighting, day/night effects, automatic/manual fog, grid and editor overlays. It imports shared bounds/point/visibility functions from `geometry.js` and layer/map definitions from `model.js`. `storage.js` and `history.js` do not depend on Canvas or renderer cache state.

## Remaining coupling and limitations

- `renderMap` accepts a concrete `CanvasRenderingContext2D`; its transform, clipping, compositing, gradients, filters, and patterns use Canvas-specific APIs throughout.
- `renderFullMap` is coupled to DOM canvas creation, `ImageData`, `CompressionStream`, and PNG encoding. It is correctly separate from viewport state, but not backend-neutral.
- Geometry for light/vision blockers and some spatial filtering remains in `renderer.js`; shared geometry helpers are separate, but blocker extraction and visual composition are not.
- Fog composition, lighting, layer traversal, object drawing, and editor-only overlays share the same renderer module and drawing context. Their visual order is significant.
- Image decoding and procedural patterns are backed by browser `Image`, `CanvasPattern`, and canvas resources. Cache invalidation must remain explicit when asset payloads are replaced.
- `app.js` still supplies UI-specific cursor and preview options. A second backend must reproduce those overlays or deliberately keep editor overlays in a backend-independent UI layer.
- The renderer interface does not make the existing Canvas renderer backend-neutral internally: lighting, fog, object drawing, geometry blockers, procedural patterns, and tiled PNG encoding still rely on Canvas-specific operations.
- PixiJS currently approximates basic shapes and does not reproduce all Canvas rasterization semantics. The current fixture comparison reports raw differences and must not be presented as full visual equivalence.
- The PixiJS PoC intentionally does not implement lighting/occlusion, fog, terrain textures, text, non-square grids, or advanced editor previews. Canvas remains the only fully featured renderer.

## Interface and fixture

The implemented boundary provides viewport rendering and a separate map export operation, plus resize and destruction lifecycle methods. Normalized options carry the viewport size, camera, grid/selection/preview/editor flags, and lighting choice. The Pixi adapter delegates map export to the viewport-independent Canvas PNG exporter rather than exporting screen pixels.

The browser test runner includes a deterministic `.atlas.json` fixture and checks the Canvas adapter's exact same-browser pixel identity plus Pixi layer order, sprite texture/size/rotation/opacity, and camera updates. The separate `/renderer-equivalence.html` tool reports changed pixels/channels, maximum channel delta, and their bounding region without hiding differences behind a tolerance. It also measures five warm-up frames and 30 synchronous submissions per backend.

The fixture is deliberately small. The current comparison does not establish equivalence for unsupported features or for all rendering scenarios below. Continue by adding deterministic fixtures and independent functional assertions rather than weakening pixel checks.

## Equivalence fixtures and scenarios

Use small, deterministic `.atlas.json` fixtures with local, embedded assets and fixed viewport sizes. Record fixture source, viewport dimensions, zoom, lighting/fog flags, browser version, and whether fonts/images have finished loading. Run both implementations from the same immutable document state.

Visual comparisons should include:

1. Background colors and procedural textures; every supported terrain and drawing mode.
2. Layer ordering, hidden/locked layers, opacity, object opacity, and objects crossing layer boundaries.
3. Rotated/resized objects, polygons, connected and closed polylines, text, images, alpha-transparent assets, and asset texture transforms.
4. Walls, doors open/closed, windows, light/vision blocking flags, and alpha-derived image contours.
5. Ambient darkness, local lights, multiple overlapping lights, shadows, day/night transitions, and light regions.
6. Explored and unexplored areas, overlapping automatic/manual reveals, hide/reveal/restore strokes, and editing while fog is enabled.
7. Editor selection, object/brush previews, marquee, grid, zoom/pan, and fog/brush cursors.
8. Export with and without grid and lighting, tiled large maps, and the same document rendered at different viewport zooms.

For same-browser Canvas reference runs, require exact pixel equality when the render target, fonts, and assets are identical. For a different backend, report changed-pixel count, changed-channel count, maximum channel delta, and the affected regions; agree on a per-feature tolerance before accepting any difference. Pixel tolerance must not hide functional errors such as a door leaking light, a hidden layer appearing, or fog revealing the wrong region. Add independent assertions for those semantics.

Functional equivalence must additionally verify selection/hit behavior, editing results, project serialization, undo/redo, asset replacement, cache invalidation, and export dimensions/PNG decoding. Renderer comparisons alone are not proof that editing or persistence is equivalent.

## Lighting, fog, caches, export, and memory safeguards

- Test light and vision blocker channels independently, including object movement, rotation, resize, point edits, door/window state changes, asset replacement, undo/redo, import, and removal.
- Verify geometry and visibility caches cannot return results after a blocking-set change; preserve explicit cache bounds and exercise cleanup.
- Preserve fog composition order and clipping semantics. Do not reuse a rasterized base scene unless boundary pixel comparisons remain equivalent for overlapping regions, opacity, hidden layers, and all reveal modes.
- Treat the viewport cache only as a performance aid. PNG export must reproduce the document at map coordinates without viewport camera, selection, previews, or stale render targets.
- Keep map export tiled/banded. Test maps wider than 8,192 pixels and tall maps, confirm dimensions and PNG decoding, and verify temporary canvases are released on both success and failure.
- Compare cache byte estimates as estimates only. Include browser heap/resource inspection where available; include repeated project switches and asset replacement to catch retained canvases/images.
- Do not introduce Workers or OffscreenCanvas unless a profile shows a remaining main-thread bottleneck and the fallback, stale-result handling, and asset lifecycle are covered by tests.

## Completion criteria for the next phase

1. **Done:** the documented contract is implemented; Canvas 2D remains the default/reference backend.
2. **Done for the PoC scope:** both renderers receive the same project/assets/options; no editor state is duplicated in PixiJS.
3. **Partial:** the basic deterministic fixture and exact Canvas-adapter check exist; broad feature-by-feature cross-backend equivalence is not established.
4. **Done for the current tool:** comparison metrics expose changed pixels/channels, maximum delta, ratio, and affected bounds with no automatic tolerance.
5. **Canvas regression:** lighting, fog, cache invalidation, and tiled PNG tests remain in the browser suite; not all have cross-backend comparisons.
6. **Done:** no runtime CDN, paid dependency, or network requirement is introduced.
7. **Done:** selecting PixiJS is opt-in, with Canvas fallback and the full production renderer unchanged.

## Regional viewport cache experiment

The candidate cache is implemented in `renderer.js` with stable 256 px world-coordinate tiles, 16 px bleed, LRU eviction, and explicit limits of 128 entries / 32 MiB estimated raster memory. It is intentionally **disabled by default**; use `?viewportCache=1` only for local evaluation. Eligibility is restricted to simple vector drawing content and aligned 1× editor viewports. Assets, terrain, lighting, fog, occlusion, textured polygon fills, day/night effects, and other unsupported conditions fall back to the existing Canvas renderer. Editor-only overlays remain uncached. The PNG export remains independent.

The local A/B tool is `/renderer-cache-benchmark.html`. Its latest recorded run (Windows x64, VS Code 1.142.0 / Electron 43.7.7 / Chromium 150.0.7871.250; 3 repetitions, 5 warm-ups and 20 samples per scenario) did not demonstrate a consistent performance benefit. Signature rebuilding/serialization cost exceeded drawing cost in the tested simple and dense scenes; the complex scene always used the reference fallback. The LRU stayed within its documented budget, but cache hit rate alone did not yield a faster frame. Full measurements and medians/p95 are in `RENDERER-PERFORMANCE.md`.

Browser validation: **49/49 tests passed**. The suite checks pixel-exact cold/warm output, localized changes and invalidation, stroke removal, transforms, layer changes, history, pan/zoom, asset and complex-content fallback, project switches, LRU eviction/canvas release, and that PNG export does not reuse viewport tiles. As the benchmark provides no evidence of a reliable improvement, leave the default path unchanged and do not pursue terrain rasterization or broader renderer changes in this phase. Revisit only after reducing signature-scan cost and demonstrating repeated gains without pixel regressions.

## Stage 5: fog composition and PNG scale validation

The deterministic benchmark and stress harness is `/renderer-stage5-benchmark.html` (`wwwroot/renderer-stage5-benchmark.html` and `wwwroot/src/renderer-stage5-benchmark.js`). It generates simple, representative, and dense fog profiles with repeatable seeded content, pairs fog-on and fog-off runs, and reports render percentiles, inclusive phase diagnostics, recomposition reasons, and renderer-cache estimates. The PNG stress cases are progressive and verify decoded dimensions, band progress, viewport-cache isolation, sampled pixels, and a stroke crossing a tile boundary.

The largest measured incremental costs remain in the fog-enabled representative and dense scenes: 30.1 ms and 111.6 ms median respectively in the latest paired run. The benchmark recorded 14 and 48 base-scene recompositions per measured frame. These operations correspond to separate automatic or manual masks composed in their established order; their count is not evidence they can be merged safely. Mask preparation was 0.085 ms / 0.248 ms mean, while the inclusive `drawFog` phase was 27.770 ms / 110.508 ms mean in those profiles. Blocker signatures were evaluated once per measured frame due to render-local reuse. The `Path2D` candidate did not improve total-frame timing consistently and was removed; there is no new fog optimization or changed visual composition to maintain.

The PNG exporter was measured at 1,400 × 1,000, 2,400 × 1,800, 8,200 × 1,200, and 256 × 8,200 pixels. All files decoded to expected dimensions, all sampled pixel comparisons were exact after adding a 2 px bleed around the reference sample, and the wide-map stroke remained continuous across a tile boundary. The tall, narrow 8,200 px export took approximately 9.9 seconds in the recorded run. The detailed browser, profile, timing, band, byte-size, and estimated-memory results are in `RENDERER-PERFORMANCE.md`.

These tests do not allocate the 100,000 px logical maximum, measure whole-process/GPU peak memory, inject encoder/resource failures, or exercise prolonged asset-heavy project switching and replacement cycles. Heap readings are before/after JavaScript snapshots only; the band/tile estimates exclude the final Blob and browser-managed memory. No exporter, serialization, viewport-cache default, or renderer backend changes were made. The regional viewport cache remains opt-in.

Final browser regression run: **40/40 tests passed**. This count is the current `/tests.html` run; historical counts above refer to the suite state recorded for their respective earlier changes.

## Stage 5.5: layer tools, contextual help, and renderer stabilization

The Stage 5.5 benchmark adds 10 deterministic profiles and simulated camera movement across the same 960 × 640 viewport and 2,400 × 1,800 world. It measures synchronous Canvas submission after warm-up; it does not measure GPU completion or physical mouse latency. The indexed candidate eliminates the confirmed repeated linear asset-ID scans and reuses layer/type/blocker indexes during fog's nested scene compositions. These indexes are scoped to one `renderMap` call; no new persistent cache or invalidation surface was introduced.

The measurements do not establish a robust improvement in dense fog p95/p99. The pre-index session rerun and earlier baseline differ substantially, and the candidate dense profile remains at 61.2 ms median / 72.9 ms p95 / 116.9 ms p99. `drawFog` remains the largest measured phase. Accordingly, the fog composition was not altered, the regional viewport cache remains disabled by default, Canvas 2D remains authoritative, and Stage 6 is **not cleared**. See the Stage 5.5 benchmark and memory tables in `RENDERER-PERFORMANCE.md` for exact scenarios, before/after observations, and caveats.

The shared layer policy routes restricted tools only to visible, unlocked compatible layers, reports redirection, and blocks writes when no safe destination is available. All 18 tools have specific contextual help. The latest browser suite passes **44/44 tests**; that count supersedes the earlier Stage 5 count for current validation. Physical continuous interaction and prolonged asset replacement/project-switch cycles remain open validation gaps.

## Stage 6 readiness recheck (2026-10-21)

The source audit found no separate planned Stage 6 product feature. The previously documented release gate therefore remains relevant. The scoped UX/test improvements and new measurements are detailed in [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md).

## Stage 6 renderer continuation (2026-10-21)

The current renderer audit and controlled experiments are appended to [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md) and [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md). The new fog path bounds RLE mask lookup to visible viewport tiles and reuses per-render `Path2D` clips; it adds no persistent cache and retains the reference fallback. Pixel tests cover off-screen masks and the no-`Path2D` path. The representative/dense benchmark does not show a conclusive end-to-end speedup, and fog redraw counts for vector-region/stroke fixtures are unchanged.

The existing opt-in drawing tile cache was measured at 128, 256, and 512 px. Exact pixel equivalence passed, but no tile size was consistently faster for static, pan, localized edit, and global invalidation workloads. Keep the cache disabled by default, retain 256 px as its default, and do not expand it to terrain/textured painting or partial erase. Project objects remain editable vector data; PNG export remains independent of viewport cache state.

Latest full browser suite: **67/67 passed**. The 44-fixture asset stress harness completed in 2,930 ms and returned controlled decoder/canvas counters to zero after cleanup; it still does not reproduce the original OOM input or establish total process-memory usage. Stage 6 is **not complete**: dense fog still exceeds the interactive frame budget, the new fog timings do not establish a robust gain, terrain/erase remain on the fallback renderer, and long-running real-project interaction remains unverified.

Next recommendation: profile a real dense project with repeated runs and physical pointer input, then target the measured source of tail latency. Do not expand tile eligibility until signature work is reduced and a controlled A/B demonstrates a repeatable gain; migrate terrain or erase only as separate, pixel-exact changes with history, persistence, and export regression coverage.

The current suite passes **54/54**. An exhaustive resolver matrix covers all 18 restricted tool/mode combinations, including ready, redirect, locked, hidden, and missing-layer states. Context help now includes undo/redo guidance and entry points in the terrain-paint and asset-library panels, with keyboard interaction checked across all 18 tools.

Three fresh stage55 benchmark matrices (Windows x64, Chromium 150 / Electron 43.7.7, 3 repeats × 20 measured frames after 5 warmups) confirm the dense-fog profile still exceeds a 16.7 ms frame budget: median 40.2–40.8 ms, p95 45.4–48.2 ms, and p99 47.6–66.1 ms. Fog accounts for about 36.8–37.7 ms mean per call in that profile. A fresh asset stability run completed 44 fixtures (42 imported, 2 expected rejects) and a 1,600 × 1,200 PNG export; the active image cache estimate was 133.3 MiB, 5.4 MiB above its approximate target, with referenced images pinned. This is not process-wide memory and did not reproduce the original OOM input.

Canvas composition, fog semantics, memory policy, export behavior, and renderer defaults were not changed. Stage 6 remains **not cleared for full completion/release** until dense-scene latency is addressed with a verified, semantics-preserving change and continuous real-input / prolonged asset lifecycle checks are complete.

## Revalidation note (28/10/2026)

The paragraphs above are historical: their dense-fog gate and fog timings no longer describe the current product, which removed war fog. Do not use them as active Stage 7 dependencies. The current suite passed 95/95; the readiness matrix, fresh PNG stress results, asset-cycle results, and remaining risks are recorded in [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md). The Stage 7 plan is still marked historical/superseded, so a formal release gate must be published or confirmed before the next stage is certified. Canvas 2D remains the production reference, and no renderer optimization was made in this review.

## Stage 7.3.0 WebGL status (30/10/2026)

The hybrid architecture, WebGL 2 opt-in, texture-material pilot, benchmark matrix, and migration gate are documented in [WEBGL-STAGE-7.3.0.md](./WEBGL-STAGE-7.3.0.md). Canvas 2D remains the production backend. The pilot has not met pixel-level equivalence and the benchmark shows regressions in several scenarios; do not expand migration until the documented visual and performance gates are addressed.

## Noise and wall seam audit (2026-11-01)

The current Canvas 2D audit isolated repeated destination `getImageData` in noisy terrain/path compositing as the main measured cost. A bounded, exact-view editor-only composite cache reduces repeated same-view work, but camera movement and terrain previews still approach or exceed the frame budget; the renderer-performance report records that the performance issue is not fully resolved. The cache is never used for PNG export and is bypassed while transient previews/overlays are active.

Pixel fixtures reproduced internal wall-mesh seams from independently antialiased triangle clips; a 0.75 device-pixel overlap removed the tested interior gaps while retaining the structural mask. Current solid-material and transparent tiled-export tests pass. No broad manual wall-junction matrix was completed.

No previous noise PNGs were available in the local archive, so noise-generation assets and parameters remain unchanged and quality recovery is unverified. See [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md) for measurements and pending work. There was no production WebGL change, and Stage 7 remains open.

### Follow-up status (2026-11-01)

- Junction patch texture mapping now follows the representative wall's terminal texture quad, including pattern scale, rotation, and offsets. The focused pixel regression matches the connected and isolated interior pixels; the manual recheck found no opaque L/T/crossing diamond. The complete wall/opening/light/export matrix is still pending.
- Transparent junction patches remain intentionally omitted, and the representative material still determines the patch where incident materials differ. Increment 3 remains blocked until those limits and the requested visual matrix are resolved or explicitly accepted.
- The quick renderer run measures 33 cells with 2 warm-ups / 8 samples at zoom 1. Vector-terrain pan/zoom and combined-scene pan remain over budget; the rasterized terrain, river, and road previews with deferred noise are near the timing floor. The full zoom matrix and paired historical A/B remain pending.
- Four current noise PNGs exactly match a reconstruction of their generator formulas. A controlled frequency/contrast/intensity comparison was inspected, but there is no approved visual reference; no asset or generator change is justified. Continue the noise audit only with a trusted historical image or user-approved visual criterion.
- The latest syntax check passed and `/tests.html` passed 144/144. Persistence, undo/redo, and export have automated coverage; manual repetition/PNG file inspection remains pending. Continue Tool 4 increment 3 stabilization only; do not start Tool 5 or production WebGL.
