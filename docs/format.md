# Places interchange v1

This specification describes the review and publication boundary. An author can provide a complete place with data files alone. The example builder and player are one implementation.

## Contributing a place

1. Choose an author namespace and a local slug. Keep the resulting ID and each published view key stable. Work in a separate repository with a versioned [place.json](../examples/court/place.json). A directory may share its name with the application in that repository. No application manifest is needed for place data.
2. Export the data in your own workspace. Start with [the example exporter](../examples/court/export.ts) or implement [the surface encoding](surface.md). The reference `producer(root, output)` reads the declaration, adds a height field, textures, meshes, optional moving actors and outlines, and writes a new index at `finish()`. Pass `[]` as a mesh's view list for native-only detail. Prune obsolete files from the delivery folder by assembling a fresh folder from the referenced hashes.
3. Record the source repository and exact commit. Give the publisher the data directory and the provenance separately. Do not include URLs, scripts or shader programs as object names. The publisher should verify rights, attribution, dimensions, motion, route clearance and the actual preview images before approval.
4. Run the review command from the Places checkout. The final argument is the full 40-character lowercase Git commit. The command reads bounded data, verifies objects, tests paths and writes one proposed approval to standard output.

```sh
node tools/inspect.ts /exports/district https://example.org/studio/district "$COMMIT" > candidate.json
node tools/lights.ts /exports/district > suggested-lights.json
```

The second command is optional. It suggests editable point lights from static emissive triangles. Inspect their placement against the modeled buildings. Prefer surveyed fixtures where available. Recording edited suggestions in `place.json` changes the revision, so regenerate the declaration and run inspection again.

5. The publisher reviews the proposed pin and inserts it in [sources.json](../sources.json), or in a separate array named by `PLACES_SOURCES`. Choose exactly one approved release per ID. Provide exactly those exported directories to `node tools/build.ts`. Argument order does not matter. The approval array determines display order.
6. Test the site and player together. Retain the previous release for users with an older directory. An application offering its own experience can be named explicitly by the publisher in `application`. The secondary link is limited to the approved GitHub source repository. The place declaration cannot assign a custom scheme or a player address.

## Optional Web close-ups

Each published view gets a second still at a contrasting hour. The collection editor can also add an unambiguous ground-level camera for a detail such as a shop or a doorway. Include an optional `closeups` list on the corresponding entry of `sources.json`.

```json
{
  "closeups": [
    { "view": "crossing", "x": -18, "z": -25, "yaw": 331, "pitch": 3 }
  ]
}
```

Use the same local frame and degree conventions as the view. Each entry names one distinct view, lies strictly inside its walk bounds and requires a ground sample for the eye at 1.68 metres. The reviewer should inspect every direction and both light settings. The build rejects an unknown key, repeated key, out-of-bounds position, missing ground or stale capture. After changing only close-ups, run `node tools/shoot.ts` and `npm run assemble` against the current selection. These stills stay in the Web publication and do not require a new native pack revision. Only the selected still downloads. A switch keeps showing the last complete panorama until all six new faces decode.

## Author files

```text
district/
  place.json
  surface.json
  objects/<64-lowercase-hex-digits>.bin
```

The files are UTF-8 JSON and gzip payloads. The reference publisher rejects symlinked inputs, unknown fields, oversized files, bad indices, duplicate IDs, unknown views, corrupt objects and incomplete references. The importer never checks out or runs a contribution. An approval associates an asserted source commit with reviewed bytes. A hash check cannot establish authorship or ownership of assets. Verify the provenance independently.

### Place

The authoritative structural definitions are [place.v1.json](../schema/place.v1.json) and [surface.v1.json](../schema/surface.v1.json). See [semantic checks](../kit/place.ts) and [cross-block checks](../tools/catalog.ts) for additional constraints.

| Field | Meaning |
| --- | --- |
| `format`, `source` | `places/1` and `surface/1` |
| `id` | `<author>/<slug>`. Both segments and all view keys match `[a-z0-9][a-z0-9-]{0,47}`. The key `assets` is reserved for shared files. |
| `version` | A positive increasing integer per place. Use a new version whenever a declaration or any block changes. |
| `title`, `region` | Human-readable display names. Use English for this collection. |
| `origin` | WGS84 latitude and longitude in degrees, elevation in metres and bearing of local −Z clockwise from true north. Document the vertical datum in the author repository. |
| `credits` | Required author names, terms and HTTPS references. Include adapted survey and material credits. |
| `views` | One to 24 named entries. The first is the default. Each supplies bounds, eye, yaw, pitch and local time of day in fractional hours. |
| `lights` | Optional array of up to 64 evening point lights. Each has a local position, sRGB hex color, intensity in candela and range in metres. Lights are editable data. Lighting and local time remain dynamic. |
| `native` | Larger bounds, a maximum local Y, available activities and a closed route. `fly` is required. A `tour` or `rings` activity requires at least four distinct successive samples. |

Use right-handed local metres, with +Y up, +X right and −Z forward. Yaw 0° faces −Z and positive yaw turns toward +X. Positive pitch looks upward. For bearing θ, a local horizontal displacement maps to east `x cos θ − z sin θ` and north `−x sin θ − z cos θ`. Orientations in the declaration are degrees. The binary instance transforms use radians.

Bounds are `[minX, minZ, maxX, maxZ]`. The walk is contained in the native district, and the eye starts strictly inside the walk. Supply walkable ground about 1.68 metres below each eye. Check the final position after collision. The reference player applies a shorter warning distance if the eye starts close to a boundary. The native route uses local XYZ points, without repeating the first point at the end. The closing segment is checked too. The viewer may sample a smooth tour separately from the gate-to-gate ring course. The collision field represents static surfaces. Moving traffic is visual.

### Index, validation and limits

Each entry in `surface.json.blocks` records the SHA-256 of the exact gzip bytes, their length in `bytes`, the decompressed length in `raw` and a list of view keys. The order of blocks is significant. The same hash may serve several views. A native install selects all blocks for a place plus the publisher's navigation field. A browser build considers the blocks for one view and may use an abstract survey for context.

Current publisher limits are policy. A collection has at most 64 approvals. The declaration is limited to 128 KiB and the source index to 1 MiB. A place has 3–4,096 blocks, with at most 8 MiB per block before and after inflation, 768 MiB total compressed and 2 GiB total decoded. Additional geometry, instance, texture, motion and navigation budgets are enforced in the publisher. The reference walk budgets are 40 MB of scene transfers, 230 MB unpacked and a 320 MiB graphics estimate. These figures exclude the viewer, startup images, framebuffers, browser overhead and driver allocations. An oversized selection fails publication. Move nonessential detail outside that view or tighten the extent. Avoid replacing cars and nearby architecture with coarse moving proxies.

## Approval and delivery

The [approval](../schema/sources.v1.json) binds the ID, repository, commit and a source fingerprint. Canonical JSON recursively sorts object keys by UTF-16 code unit order, preserves arrays, omits whitespace and uses JSON.stringify scalar spelling. Let H return the lowercase SHA-256 hex of the UTF-8 string and C be the canonical serializer.

```text
source digest = H(H(C(place)) + ":" + H(C({format: place.source, blocks})))
```

A separate release digest hashes the **exact bytes** of the compact [release/1](../schema/release.v1.json) JSON. It includes the approved declaration, provenance, surface list, counts and derived navigation block. Keep the builder version stable for a given release or issue a new version. Avoid rebuilding a published revision with different bytes.

The full [catalog](../schema/catalog.v1.json) is publisher input to the two delivery pipelines. The player ships a smaller [directory](../schema/directory.v1.json) with a digest and length per release, display metadata, byte totals and bounded cover images. It verifies the selected `releases/<digest>.json` before reading `objects/<sha256>.bin` on the same package origin. Unlisted inputs do not appear in the final player package. Older installed places may remain playable even when no longer listed.

The installed library identifies a block transform by the digest of its input and by its compiler recipe. Changing the decoder or compiler options must change that recipe. A metadata-only revision can reuse all its prepared geometry. An upgrade verifies candidate outputs and activates the new version only when complete. Unfinished downloads and checkpoints count toward the player's quota. A user can clear them separately from installed content.

Each collection can choose its publisher, URL host, application and policy. A future registry would need namespace ownership, review and revocation, signed release distribution and catalog pagination. Version 1 deliberately keeps these decisions with the curator.
