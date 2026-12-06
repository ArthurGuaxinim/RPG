# ATLAS map export and future transfer boundary

## Current local formats

ATLAS has two distinct local outputs:

- **Editable project:** `.atlas.json`, still `formatVersion: 3`, serialized and validated by the existing project importer.
- **Portable map export:** `.atlas-map.zip`, a flattened image package for later application-side ingestion. It is not an editable project backup, is not imported by the current project importer, and does not claim compatibility with any VTT.
- **Print preview:** a browser page that displays the same validated PNG produced by the banded Canvas 2D exporter. Paper size, physical scale, and printer behavior remain under browser/user control.

The PNG path remains the canonical visual output. It rasterizes bounded tiles and bands with bleed, validates the PNG envelope and output dimensions, and does not allocate a canvas for the whole map. The portable ZIP reuses that PNG. Its CRC is computed by reading the Blob stream in chunks; the final ZIP is composed from Blob parts and small headers rather than copying the decoded map into another canvas.

## `atlas.map-export` contract version 1

The `.atlas-map.zip` is a standard ZIP container with exactly two stored (uncompressed) entries:

- `manifest.json`
- `map.png`

The manifest has this versioned shape:

```json
{
  "contract": "atlas.map-export",
  "contractVersion": 1,
  "exportId": "UUID",
  "exportedAt": "ISO-8601 timestamp",
  "map": {
    "width": 1400,
    "height": 1000,
    "coordinates": {
      "unit": "map-pixel",
      "origin": "top-left",
      "xAxis": "right",
      "yAxis": "down"
    }
  },
  "image": {
    "path": "map.png",
    "mediaType": "image/png",
    "width": 2800,
    "height": 2000,
    "pixelsPerMapPixel": 2,
    "byteLength": 0
  },
  "grid": {
    "includedInImage": true,
    "sourceVisible": true,
    "shape": "square",
    "orientation": "axis-aligned",
    "cellSize": 50,
    "origin": { "x": 0, "y": 0 }
  },
  "content": {
    "representation": "flattened-raster",
    "structuralElementsIncluded": false,
    "dependencies": []
  },
  "warnings": []
}
```

`image.width` and `image.height` equal the source map dimensions multiplied by `pixelsPerMapPixel`. A map point `(x, y)` therefore aligns to raster pixel `(x * pixelsPerMapPixel, y * pixelsPerMapPixel)`. The origin and axes are map coordinates, not viewport or screen coordinates. Hex grids use pointy-top orientation and retain the editor's global `(0, 0)` grid origin.

The export ID identifies this package generation; it is not the internal project ID. The manifest intentionally omits the project name, project ID, editable objects, account data, credentials, and asset payloads. The flattened PNG contains the visible composition; it cannot preserve editability, dynamic lighting controls, or separately addressable assets. ZIP entry CRCs cover the package contents. This contract does not include VTT objects, campaign/sala data, or structural element formats.

The current writer uses classic ZIP32 and rejects archives exceeding its 4 GiB structural limit. The PNG exporter retains its existing conservative working-set guard; neither limit is increased by this feature. A receiving application must validate the archive, manifest, PNG dimensions, CRCs, decompression/image limits, and resource quotas independently.

## Local destination boundary

`local-export-destinations.js` owns the currently implemented download formats: PNG and `.atlas-map.zip`. Print preview remains a separate use of the PNG. This boundary has no authentication or network dependency; no online destination is exposed as selectable or reported as functional.

The project exporter/importer remains separate. Existing `.atlas.json` serialization continues to round-trip through `parseProjectFile`/`validateProject`; `.atlas-map.zip` is not accepted as an editable project. The ZIP contract is verified locally by reading its central directory, CRCs, manifest, and decodable PNG.

## Future account and transfer architecture (not implemented)

ATLAS remains local-first and offline-capable. The future online RPG application, not ATLAS, should own accounts, passwords, campaigns, rooms, player data, and final authorization. No login, token persistence, backend, or automatic synchronization is implemented here.

If both applications share identity, use a central identity provider with OpenID Connect and Authorization Code with PKCE for the public ATLAS client. Do not embed a client secret or collect/store passwords in the editor. After user consent, issue short-lived, narrowly scoped authorization for map upload and only the account/destination selection required by that transfer. Keep credentials out of project files, packages, URLs, logs, and error messages; support expiry, revocation, and cancellation.

When a real destination API and domain exist, add a separate transfer adapter/service that consumes a completed package and owns authentication, upload progress, retries, and response handling. The package contract must remain independent of that transfer API. For large uploads, use resumable/multipart transfer where supported and stream from a file/Blob rather than requiring another full decoded copy. Use a transfer-specific idempotency key (distinct from `exportId`) so retries cannot silently create duplicate maps.

The receiving server must treat the package as untrusted: validate contract version, archive paths and entry count, CRCs, PNG decoding/dimensions, actual expanded size, quotas, ownership, authorization to the chosen campaign/destination, and duplicate/retry state. Enforce HTTPS, rate/size limits, retention policy, and logs that never contain credentials. No endpoint names or compatibility guarantees are specified until the destination application has a real API contract.
