# Asset import and memory stability

> Current benchmark scope is fog-free: it measures assets alone and assets with lighting/blockers. The historical lighting-plus-fog samples below predate schema v2 and are retained only as archival measurements.

## Findings and scope

The original browser "Out of Memory" failure could not be reproduced with the exact project or files that triggered it; those inputs were not available. The work did reproduce a separate, concrete renderer problem that can amplify memory pressure: when the estimated decoded-image cache crossed its 128 MiB target, its LRU policy evicted images still referenced by map objects. Rendering requested those images again, producing repeated decode/eviction cycles instead of reducing the active working set.

Before the correction, a real editor batch with 12 64 × 64 PNGs, four 2,048 × 2,048 PNGs, and one 4,096 × 4,096 PNG reached 17 decoded images. The renderer recorded 2,364 evictions in about 1.2 seconds, while its estimated decoded pixels still totaled 134,414,336 bytes (128.19 MiB), 196,608 bytes above the target. This is direct evidence of cache churn, not proof of a browser-wide memory leak or the sole cause of the original crash.

The cache now treats the 128 MiB estimate as a best-effort target. Images referenced by the last rendered project are pinned; only unreferenced images may be evicted. The diagnostics report pinned entries and any over-target bytes. This avoids repeated decoding and preserves assets still used by map objects, but it is deliberately not a hard process-memory cap: a map whose active image working set exceeds the target can exceed it.

Other inspected behavior:

- Folder discovery is recursive, but files are passed through the importer one at a time; the next file starts after the current `fileToAsset` operation completes. The UI reports progress and failures and can stop before the next file.
- PNG imports validate dimensions, decode for validation and thumbnail creation, close the temporary decoded image, then embed the original PNG. JPEG, WebP, GIF, and SVG are rasterized to portable PNG. The full-size raster canvas is released before PNG-to-Data-URL encoding; SVG is sanitized and dimensions are checked before decoding when declared.
- Thumbnail generation is capped at 128 × 128 and its canvas is cleared in `finally`. Import diagnostics are opt-in and count in-flight decodes and temporary canvas bytes.
- A browser may reject `createImageBitmap` for SVG. SVG import now falls back to an object-URL-backed `Image`, revokes the URL after decoding, and clears the temporary image source when released.
- History snapshots share references to immutable asset objects rather than copying their large Data URLs on each edit. The measured history report counts 3,528 asset references but 42 unique payloads; this confirms sharing in the tested scenario, not a historical before/after heap reduction.
- Project portability is unchanged: original raster data remains embedded. The renderer's PNG export continues to render from the project's source assets, not viewport cache tiles.

## Reproducing the measurements

1. Start the local application with the README's `Start-Atlas.ps1` instructions.
2. Open `/asset-stability-benchmark.html` and run **Executar matriz controlada**. The harness creates its fixtures locally and does not contact a service.
3. For the live editor path, open `/?assetDebug=1&rendererDebug=1`, then use `window.AtlasAssetDiagnostics.importFiles(files)` in the browser console with a controlled `File[]`. Compare `window.AtlasAssetDiagnostics.get()` before and after, and repeat after a project switch. Diagnostics are disabled by default.
4. Open `/tests.html` for the automated regression suite.

The benchmark includes small PNGs, a 4,096 × 4,096 flat PNG, a 1,024 × 1,024 noisy PNG, four 2,048 × 2,048 PNGs, JPEG, WebP, SVG, an invalid file, and an 8,193 × 1 PNG header that must be rejected before decode. It imports 44 fixtures in sequence, inserts valid assets into a map, records history, renders assets alone and with lighting/blockers, exports PNG, saves and reopens a project in IndexedDB, removes map references and assets, switches project, and repeats three small-asset import/cleanup cycles.

## Revalidation (28/10/2026)

The local integrated Chromium harness was rerun for this readiness review on Windows x64, VS Code 1.143.1 / Chromium 150.0.7871.250 / Electron 43.7.7, viewport 862 × 780. It completed in **5,568 ms** with 44 fixtures: 42 imported and two rejected as expected (invalid text file and 8,193 × 1 PNG header). The project was saved/reopened through IndexedDB, rendered with lighting/blockers, exported at 1,600 × 1,200 (166,802 bytes), and exercised through asset removal, project switch, and three repeat-import/cleanup cycles.

The active map pinned 42 decoded images at an estimated **139,874,304 bytes (133.3 MiB)**, 5,656,576 bytes above the approximate 128 MiB cache target. After renderer cleanup and after each of the three repeat cleanup cycles, controlled decoded-image, pending-decode, canvas, and in-flight import counters were zero. History diagnostics reported 42 unique asset payloads across 3,528 retained references. The 16 GiB browser device-memory value and JavaScript heap readings are not total process, decoder, GPU, or canvas memory. This synthetic run does not reproduce the original OOM input or establish long-duration stability.

The regression suite was also rerun: **95/95 passed**. See [ETAPA-6-AVALIACAO.md](./ETAPA-6-AVALIACAO.md) for the full readiness matrix and export stress results.

## Historical measurement set (21/10/2026)

Environment: Windows x64, VS Code 1.142.0 integrated Chromium 150.0.7871.250 / Electron 43.7.7, browser-reported device memory 16 GiB, viewport 730 × 915. Two final benchmark runs completed in 3.3–4.0 seconds. Browser-reported device memory and JavaScript heap do not describe the editor's available memory or total process use.

| Fixture / result | Measurement |
|---|---:|
| Total files | 44 |
| Successfully imported | 42 |
| Rejected | 2: invalid text file; 8,193 × 1 PNG header |
| Sum of source-file bytes | 4,307,090 bytes |
| Largest compressed PNG | 1,024 × 1,024 noise PNG, 3,608,511 bytes |
| Large-dimensions compressed PNG | 4,096 × 4,096, 332,295 bytes |
| Four high-resolution PNGs | 2,048 × 2,048, about 88.7 KB each |
| Importer maximum decoded-pixel estimate | 67,108,864 bytes (one 4,096 × 4,096 image) |
| Rasterized non-PNG formats | JPEG, WebP, SVG; largest measured temporary canvas was 320 × 240 × 4 = 307,200 bytes |
| Temporary canvas bytes after each file | 0 |
| History after map insertion | 3,528 asset references; 42 unique payloads; 5,751,348 unique Data-URL characters |
| Renderer after image loads | 42 decoded images; 34,968,576 pixels; estimated 139,874,304 bytes (133.3 MiB) |
| Renderer target / pinned overage | 128 MiB target; 42 images pinned; 5,656,576 bytes (5.4 MiB) over target; 0 cache evictions |
| PNG export | 1,600 × 1,200; 128,533 bytes |
| After renderer cache clear / project switch | 0 decoded images in controlled counters |
| Three repeated cleanup cycles | 0 decoded images after each cleanup |
| Automated browser tests | 62 / 62 passed |

The importer also sampled JavaScript heap at each file stage in one 4.0-second run. Values below are heap-only readings, not decoded-pixel allocations or total process memory:

| Stage | Heap median | Heap p95 | Additional observation |
|---|---:|---:|---|
| Before read | 25,543,160 bytes | 26,206,833 bytes | Maximum source file 3,608,511 bytes |
| After read | 25,543,160 bytes | 25,777,837 bytes | |
| After decode | 25,543,160 bytes | 25,777,837 bytes | Maximum single-image RGBA estimate 67,108,864 bytes |
| After thumbnail | 25,543,160 bytes | 25,777,837 bytes | PNG thumbnail canvas released |
| After encode | 25,543,160 bytes | 25,777,837 bytes | |
| After rasterize | 25,342,286 bytes | 25,422,353 bytes | Three non-PNG files; peak active raster canvas 307,200 bytes |

The stage medians are nearly unchanged even where estimated decoded pixels are large because the browser heap counter excludes much of image/canvas storage. The lower rasterization-stage median is not evidence of a memory reduction; asynchronous collection and sampling noise were not controlled.

The cache behavior was also rechecked by reopening the same 17-image editor project after the fix: 17 images remained decoded, the estimated overage remained 196,608 bytes, and after 3 seconds / 20 render calls the counters remained at 17 misses and 0 evictions. Before the fix, that exact active image set had recorded 2,364 evictions in roughly 1.2 seconds.

The live editor import entry point was also exercised with two valid 32 × 32 PNGs around one invalid file: 2 succeeded, 1 failed at the read/validation stage, the prior 17 library assets and map references remained, and active temporary canvas bytes returned to zero. A separate 17-image batch showed map references go from 17 to 16 on undo and back to 17 on redo.

Renderer timing samples were short and noisy: five warmed samples per scenario reported medians of 0.5 ms (assets), 0.9 ms (assets + lighting/blockers), and 3.5 ms (assets + lighting + fog). The assets-only samples included a 116.1 ms p95/max outlier. These are one-run measurements, not a before/after performance claim or a representative FPS guarantee. There is no controlled pre-change renderer timing baseline.

### Follow-up run (22/10/2026)

A new run of the same controlled matrix in the integrated Chromium 150.0.7871.250 / Electron 43.7.7, at 1,017 × 912, completed in 3,046 ms. It imported 42 of 44 fixtures; the invalid text file and 8,193 px header were rejected as intended. The 42 decoded images were estimated at 139,874,304 bytes (133.3 MiB), exceeding the soft 128 MiB cache target by about 5.4 MiB while all were still referenced. Clearing renderer state and switching projects each returned decoded-image and canvas estimates to zero; all three 12-small-image import/cleanup cycles also ended at zero. IndexedDB round-trip and a 1,600 × 1,200 PNG export (166,802 bytes) completed.

Five warmed renderer samples reported 0.6 ms median / 111.7 ms p95 for assets only, and 1.5 / 1.9 ms with lighting and blockers. The assets-only p95 is an isolated outlier in a very small sample, not a stable performance estimate. The run demonstrates cleanup for this controlled matrix, not prolonged physical editing, forced garbage collection, total-process memory, or closure of the original OOM investigation. The current browser regression suite passed **80/80 tests** after the adjacent brush-visibility change.

## Interpretation and limitations

- RGBA estimates use `width × height × 4`. They are approximate and may overlap browser decoder storage, GPU resources, canvas backing stores, or internal copies. They must not be added to JavaScript heap as if both were independently measured allocations.
- The browser exposed `performance.memory` for JavaScript heap. It did not expose a reliable total-process, decoder, GPU, or canvas-memory counter in this run. No heap snapshot was captured and garbage collection was not forced.
- Repeated cleanup snapshots showed JavaScript heap rising from 23,348,591 to 23,915,647 bytes across the three final cleanup cycles (a 567,056-byte change). Without forced collection or a heap snapshot, this is inconclusive and does not demonstrate either a leak or reclamation.
- A 32 megapixel non-PNG conversion can still require a large temporary full-resolution raster canvas (approximately 128 MiB RGBA), in addition to decoder and browser overhead. Current dimension and file-size limits prevent unbounded single-file inputs but do not guarantee safe processing on every device.
- The soft decoded-image target can be exceeded by valid assets still referenced by the map. A hard bound would require a different rendering strategy, such as viewport-resolution proxy images while retaining original data for export; that visual/complexity trade-off was not introduced without a requirement-specific comparison.
- The synthetic suite does not include the original failing project/folder or all possible image encodings and browser implementations. Passing it does not establish that every memory leak is eliminated.

## Readiness decision

The known cache-thrashing behavior is corrected and covered by a regression test; importer cleanup, history sharing, IndexedDB round-trip, PNG export, and repeated controlled cleanup passed in the measured environment. The original Out of Memory cause remains unconfirmed because its inputs were unavailable, and the active-image cache is a soft target rather than a strict cap. Do not treat memory stability as fully signed off for Stage 6 until the original user project/assets (or a representative reproduction) are run through the live editor on the target browser/device and a longer import/remove/switch cycle is observed.
