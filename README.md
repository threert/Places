# Places

Share a short walk on the web. Pick up the same view in a native player, prepare a larger district once and fly it offline.

Places is a reference implementation of a location publishing system. It includes a data format, a reviewed collection builder, an English web gallery and one ThreeRT player. [Tokyo](https://github.com/threert/TokyoRT) and [Edinburgh](https://github.com/threert/EdinburghRT) come from separate repositories. [Sun Court](examples/court) is an original, very small contributor example with no engine dependency.

[Browse Places](https://places.threert.app/) · [Shibuya Crossing](https://places.threert.app/p/threert/tokyo/crossing/) · [Royal Mile](https://places.threert.app/p/threert/edinburgh/royal-mile/) · [Download ThreeRT](https://threert.dev/download/)

To install a district, open a walk and choose **Open district in Places**. You can also add `https://github.com/threert/Places` to the ThreeRT library. The first download includes only the player and directory. Choose **Download & prepare** for a location to keep on this device.

## What belongs where

| Component | Owns | Written by |
| --- | --- | --- |
| [Place declaration](schema/place.v1.json) and [surface blocks](docs/surface.md) | Local coordinates, credits, walkable views, lights, geometry, traffic and flight routes | A contributor |
| [Approved sources](sources.json) and [builder](tools/build.ts) | Repository pins, validation, releases, previews, location links and available activities | A collection publisher |
| [Web](web) and [native](app) | Walk, flight, tour, ring course, menus, local library and time of day | The Places application |
| [ThreeRT adapter](adapters) | Translate portable surfaces to virtual geometry and host resources | One renderer integration |
| [threert.json](threert.json) | The identity, entry point, controls and package address of one ordinary application | The player publisher |

The interchange boundary is [places/1](docs/format.md). Authors can use another toolchain, another host, or just the reference encoders in [kit](kit). The engine provides bounded scene delivery, progress, optional binary storage, entry keys and rendering. It has no directory of cities. Installing a place does not run code supplied by its author.

## A shared link

The canonical path is `/p/<author>/<place>/<view>/`. For example, `/p/threert/tokyo/crossing/` opens Shibuya Crossing. The shorter `/p/threert/tokyo/` starts at the first view. A view URL continues to select that view when a newer revision is published. Keep keys stable.

1. The static page paints an image, states the limits of the walk and offers a native link. A six-face still can respond to input while the scene prepares. If graphics or transfer limits prevent a walk, the page labels the still and offers on-demand day and night images. The publisher can add a second camera for a close-up. No live geometry is requested for these controls.
2. A walk opens only after its fixed selection is resident and a usable frame has been rendered. The publisher retains moving geometry along its route. Crossing the boundary stops motion and offers the larger pack. Other views are explicit navigations.
3. **Open district in Places** selects the same view with `threert://github.com/<player-owner>/<player-repo>/open/<author>/<place>/<view>`. The player resolves the key through its pinned directory. Select **Download & prepare** to start. Selecting a shared link alone cannot start a large download.
4. The native library verifies the selected revision and builds virtual geometry on the device as the verified blocks arrive. The progress view separates network bytes from prepared blocks. An interrupted job resumes at its saved checkpoints. Compatible packs coexist. A publisher may also offer the original experience in the approved source repository. The TokyoRT link opens its own city-scale renderer in a separate installation.

## Run the example locally

Use Node 24 or newer, Git and the [tested ThreeRT revision](tools/engine.rev). The builder uses its compiler, WebGPU renderer, Playwright and image encoder. Provide an installed Chromium browser with WebGPU through `BROWSER_PATH` or install Playwright's Chromium. The full browser checks also use Playwright WebKit.

```sh
# Run in Places. Use a separate checkout for the reference player.
export THREERT="$PWD/../Places-ThreeRT"
git clone --filter=blob:none --no-checkout https://github.com/meshy-dev/ThreeRT.git "$THREERT"
git -C "$THREERT" checkout --detach "$(cat tools/engine.rev)"
npm ci --ignore-scripts --prefix "$THREERT"
npm ci --ignore-scripts
npm run setup -- "$THREERT"
npm run typecheck
npm test
```

The following commands build only the checked-in example. Run them from this repository after checkout. The example address is provenance metadata for this local test and is never contacted.

```sh
node examples/court/export.ts
node tools/inspect.ts out/example https://example.org/atelier/court "$(git rev-parse HEAD)" > out/approval.json
node -e 'require("fs").writeFileSync("out/example-pins.json",JSON.stringify([require("./out/approval.json")]))'
export PLACES_SOURCES="$PWD/out/example-pins.json"
npm run build -- out/example
npm run check
npm run preview
```

Open [the local gallery](http://127.0.0.1:4181/) or [Sun Court](http://127.0.0.1:4181/p/atelier/court/arcade/). The local server serves the static browser output only. Stop it before changing collections. Use a separate working directory for each simultaneous build.

## Build the reviewed collection

Obtain each approved repository's exported data directory from its publisher, or run its exporter in a trusted author workspace. Use the commits and digests in [sources.json](sources.json) with the [Tokyo exporter](https://github.com/threert/TokyoRT/blob/main/tools/export-place.mjs) and [Edinburgh exporter](https://github.com/threert/EdinburghRT/blob/main/tools/export-place.mjs). Each directory must contain `place.json`, `surface.json` and `objects/`. Follow [the contributor guide](docs/format.md#contributing-a-place) when reviewing a different collection.

```sh
unset PLACES_SOURCES
npm run build -- /path/to/TokyoRT/out/place /path/to/EdinburghRT/out/place
npm run check
npm run preview
```

The builder checks every approved submission, computes a navigation field, tests flight paths, selects each walk, captures posters and panoramas, packages the native player and assembles the static site. Building requires local rendering. No deployment is performed.

| Output | Use |
| --- | --- |
| `out/site/` | Self-contained static browser preview, with its own hashed images and geometry. Serve at the origin root with directory indexes. |
| `out/player/` | A single player package. Only the files indexed in `files.json` are required at boot. The sibling `releases/` and `objects/` directories are optional downloads. |
| `out/code/`, `out/native/`, `out/webdata/`, `out/captures/` and `.cache/` | Build intermediates. They may contain old revisions. Distribute only the two final outputs. |

Use `PLACES_SOURCES` for an alternate reviewed array, `PLACES_PLAYER` for the player's owner/repository, `PLACES_ORIGIN` for the intended HTTPS web origin, `PORT` for a local port and `QA` for the browser test output. Keep the same environment for the build and its checks. Public links require a reachable player repository, a real package origin, a compatible client and a coordinated directory release. Do not advertise a new view until its player directory is available. Retain referenced immutable objects for supported earlier releases.

A fresh checkout can build the example without Tokyo's city bake or Edinburgh's source data. The full collection needs both approved exports. Web visitors never bake either city.

## Publish the gallery and player

After building the reviewed collection, run `npm run stage` and `npm run check`. The staging command gets the canonical origin from [threert.json](threert.json) and combines the web gallery with the matching `/player/v1/` package in `out/public/`. It does not publish anything.

The [hosting configuration](publish/wrangler.jsonc) serves the gallery with directory indexes. The [package handler](publish/worker.ts) serves the original bytes at each native URL, including `index.html`, without redirects. The release descriptors and data blocks use their SHA-256 hashes as filenames. The client revalidates the player and directory when they change.

To host a fork, set your own `web` and `package` addresses, `PLACES_PLAYER` and hosting routes before staging. Publish only the final directory. An authorized publisher can use `wrangler deploy --config publish/wrangler.jsonc` for a single release of both outputs.

## Controls and limits

- Walk with WASD, drag to look, hold Shift to move faster and press Home to return. A touch stick and a time slider are available. In 360° stills, drag to look around. Toggle **Night** to compare lighting or **Close-up** for a nearby spot when offered. These are separate still images, with no free movement.
- In the library, use left and right to select a place, up and down to select a view and Enter to open. Update or repair with U. Removal and cleanup require confirmation.
- In flight, use WASD and Q/E, drag or use the arrows to look, Shift to accelerate, T for a tour, G for rings, M to face the next ring, F to resume flight, L for light presets and B for the library. The controls also support touch and a standard gamepad.
- The player renders local districts with WebGPU, dynamic lights and shadows. Flight is bounded by each package. The original project's larger streaming world and hybrid renderer are separate experiences.
- Version 1 is a curated collection with manual review and up to 64 active entries per catalog. It does not include a hosted submission service, payment system or global geospatial index. Each pack has its own local frame. There is no continuous flight between independent origins.

## Library cover

The [cover](docs/shibuya-crossing.jpg) shows [Shibuya Crossing in Places](https://places.threert.app/p/threert/tokyo/crossing/), adapted from [TokyoRT](https://github.com/threert/TokyoRT/blob/main/docs/DEVELOPMENT.md#data-and-asset-credits) with [Project PLATEAU](https://www.mlit.go.jp/plateau/) building surveys, [GSI Japan](https://maps.gsi.go.jp/) terrain, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and Poly Haven materials.

Vehicle geometry and materials adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) include [Peter_D’s Mercedes E Class W212](https://sketchfab.com/3d-models/119c5e10733142b197aa53b86f6aeb04), [Casacade Models’ Suzuki Swift](https://sketchfab.com/3d-models/218c3c0c6afd4d0eb343bd50d8868fd0) and [Nissan France’s Micra](https://sketchfab.com/3d-models/66aa00a8fd2c44498d1541c399df3673).
