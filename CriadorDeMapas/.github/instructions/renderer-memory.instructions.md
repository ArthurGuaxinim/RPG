---
description: Memory-cache rules for the Canvas 2D renderer.
applyTo: 'wwwroot/src/renderer.js'
---

When enforcing a decoded-image cache target, never evict images still referenced by the active map and then invalidate rendering: that can create an eviction/redecode loop without reducing the working set. Pin valid live references, evict only safe unreferenced resources, and expose any over-target estimate as such; a strict cap requires a measured alternative such as viewport-resolution proxies while preserving source assets for export.
