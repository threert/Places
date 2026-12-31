import * as T from "three/webgpu";
import { type ContentStore, type InstalledGroup } from "@threert/three/content";
import { Preparation, type Reporter } from "@threert/three/preview";
import { readSpace, type Space } from "../kit/space.ts";
import { decode, type Ground, type Image, type Track } from "../kit/surface.ts";
import { type Place, type View } from "../kit/place.ts";
import { openMesh, recipe } from "./packed.ts";
import { openScene, renderStages, type Piece, type Size, type Visit } from "../app/scene.ts";

function resource(bytes: Uint8Array | undefined) {
  return {
    release: () => {
      bytes = undefined;
    },
    read: (at: number, length: number) => {
      const data = bytes;
      if (!data || at < 0 || at + length > data.length) throw Error("Incomplete local resource");
      return data.subarray(at, at + length);
    },
  };
}

function texture(atlas: Image[]) {
  const size = atlas[0]?.size;
  const layers = atlas.reduce((i, t) => i + t.layers, 0);
  if (!size || !layers || layers > 192 || size * size * layers > 64 * 2 ** 20) throw Error("Invalid local textures");
  const sheet = new Uint8Array(size * size * layers * 4);
  let layer = 0;
  for (const t of atlas.sort((a, b) => a.first - b.first)) {
    if (size !== t.size || layer !== t.first) throw Error("Missing local texture");
    sheet.set(t.rgba, layer * size * size * 4);
    layer += t.layers;
  }
  atlas.length = 0;
  return new T.DataArrayTexture(sheet, size, size, layers);
}

export async function local(
  renderer: T.WebGPURenderer,
  size: Size,
  store: ContentStore,
  pack: InstalledGroup<Place>,
  view: View,
  signal: AbortSignal,
  report: Reporter,
  reveal: (visit: Visit, preparedAt: Size) => void,
) {
  if (pack.recipe !== recipe) throw Error("Prepare this place again with the current player");
  const work = new Preparation(
    [{ name: "Reading local data", weight: 52 }, ...renderStages, { name: "Opening view", weight: 7 }],
    report,
    signal,
  );
  work.next();
  const meshes: Piece[] = [],
    atlas: Image[] = [],
    tracks = new Map<number, Track>();
  const surveys: Int16Array[] = [];
  let ground: Ground | undefined, space: Space | undefined;
  for (let i = 0; i < pack.outputs.length; i += 4) {
    signal.throwIfAborted();
    const read = await Promise.all(pack.outputs.slice(i, i + 4).map((d) => store.read(d)));
    for (const value of read) {
      if (!value) throw Error("Missing data. Repair this pack from the library.");
      const bytes = new Uint8Array(value);
      const baked = openMesh(bytes);
      if (baked) meshes.push({ record: baked.record, copies: baked.copies, ...resource(baked.data) });
      else {
        const volume = readSpace(bytes);
        if (volume) {
          space = volume;
          continue;
        }
        const packet = decode(bytes);
        if (packet.kind === "ground") ground = packet.ground;
        else if (packet.kind === "atlas") atlas.push(packet.atlas);
        else if (packet.kind === "survey") surveys.push(packet.rings);
        else if (packet.kind === "track") tracks.set(packet.track.id, packet.track);
        else throw Error("Stale data. Prepare this place again.");
      }
    }
    work.report(i + read.length, pack.outputs.length, "blocks");
    await work.yield(14);
  }
  if (!ground || !meshes.length) throw Error("Incomplete local place");
  const place = await openScene(
    renderer,
    size,
    view,
    { meshes, tracks, surveys, ground, space, lights: pack.data.lights, atlas: texture(atlas) },
    pack.data.native,
    work,
    signal,
  );
  try {
    work.next();
    await place.present(work);
    // A completed GPU submission can arrive between two native window frames.
    // Draw the first live camera and expose its controls in the same frame.
    await new Promise<void>((resolve, reject) => {
      requestAnimationFrame(() => {
        try {
          signal.throwIfAborted();
          reveal(place, size);
          work.finish();
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  } catch (e) {
    place.dispose();
    throw e;
  }
}
