import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { bundle, writeAsset, writeParts } from "@threert/three/preview/build";
import { unpackSlice } from "@threert/three/virtual/slice";
import { walkGrid, backdrop } from "./footprint.ts";
import { sliceMesh } from "@threert/three/virtual/slice-build";
import { binary, encode, level, type Ground, type Image } from "../kit/surface.ts";
import { openMesh, type BakedMesh } from "../adapters/bake.ts";
import { memory, type AtlasInfo, type WebView } from "../adapters/view.ts";
import type { View } from "../kit/place.ts";
import { cache, prepare } from "./cache.ts";
import { source, type Submission } from "./source.ts";

const size = 256;
async function texture(atlas: Image[]) {
  atlas.sort((a, b) => a.first - b.first);
  const layers = atlas.reduce((n, t) => n + t.layers, 0);
  if (layers > 192) throw Error("Too many texture layers");
  const columns = Math.ceil(Math.sqrt(layers)),
    width = columns * size,
    height = Math.ceil(layers / columns) * size;
  const sheet = Buffer.alloc(width * height * 3);
  let index = 0;
  for (const t of atlas) {
    if (t.first !== index || t.size !== atlas[0].size) throw Error("Inconsistent texture layers");
    for (let i = 0; i < t.layers; i++) {
      const raw = t.rgba.subarray(i * t.size * t.size * 4, (i + 1) * t.size * t.size * 4);
      const data = await sharp(raw, { raw: { width: t.size, height: t.size, channels: 4 } })
        .resize(size, size)
        .removeAlpha()
        .raw()
        .toBuffer();
      for (let y = 0; y < size; y++) {
        const row = Math.floor(index / columns) * size + y;
        data.copy(sheet, (row * width + (index % columns) * size) * 3, y * size * 3, (y + 1) * size * 3);
      }
      index++;
    }
  }
  return {
    info: { size, layers, columns } satisfies AtlasInfo,
    image: await sharp(sheet, { raw: { width, height, channels: 3 } })
      .webp({ quality: 82, effort: 4 })
      .toBuffer(),
  };
}

/** Fixed publish-time cuts for the whole allowed movement range. No runtime LOD or hidden downloads. */
export function select(view: View, mesh: BakedMesh) {
  const { record, data, copies } = mesh;
  if ((record.user as any)?.track) {
    // Motion can carry an actor past any point of the view. Retain the source
    // cut along its entire route, including independently spinning wheels.
    return { ...sliceMesh(record, data, { error: 0, predict: true, normalBits: 10 }), copies };
  }
  const [w, n, e, s] = view.bounds;
  const away = (x: number, y: number, z: number, r: number) =>
    Math.max(
      0,
      Math.hypot(Math.max(0, w - x, x - e), Math.max(0, Math.abs(y - view.eye[1]) - 4), Math.max(0, n - z, z - s)) -
        r,
    );
  const [cx, cy, cz] = record.center;
  const kept: number[] = [];
  let d = Infinity;
  for (let i = 0; i < copies.length; i += 10) {
    const [x, y, z, yaw, sx, sy, sz] = copies.subarray(i, i + 7),
      scale = Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz));
    const r = scale * record.radius,
      cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    const distance = away(x + cos * cx * sx + sin * cz * sz, y + cy * sy, z - sin * cx * sx + cos * cz * sz, r);
    if (distance > 65 || r < distance * 0.018) continue;
    d = Math.min(d, distance / scale);
    kept.push(...copies.subarray(i, i + 10));
  }
  if (!kept.length) return;
  const flat = kept.length === 10 && kept[3] === 0 && kept[4] === 1 && kept[5] === 1 && kept[6] === 1;
  // Small disconnected details may legitimately vanish above the last nonempty step.
  // Retain the whole coarsest authored step for such an object.
  const root = record.steps[0].error;
  const cut = sliceMesh(record, data, {
    error: Math.min(root, Math.max(0.024, d * 0.014)),
    predict: true,
    normalBits: 10,
    allowance: flat
      ? (u, v, w, r) => Math.min(root, away(u + kept[0], v + kept[1], w + kept[2], r) * 0.015)
      : undefined,
  });
  return { ...cut, copies: new Float32Array(kept) };
}

export async function webSelection(s: Submission, root: string) {
  mkdirSync(root, { recursive: true });
  const tracks = new Map<number, Uint8Array>();
  const surveys: { views: string[]; raw: Uint8Array }[] = [];
  const tex: Image[] = [],
    surfaces: typeof s.blocks = [];
  let ground: Ground | undefined;
  let vertices = 0,
    triangles = 0,
    lastLayer = 0,
    instances = 0,
    expanded = 0;
  for (const b of s.blocks) {
    const { packet } = source(s.root, b);
    if (packet.kind === "mesh") {
      const m = packet.mesh;
      surfaces.push(b);
      vertices += m.position.length / 3;
      triangles += m.index.length / 3;
      instances += m.copies.length / 10;
      expanded += ((m.copies.length / 10) * m.index.length) / 3;
      for (let i = 3; i < m.color.length; i += 4) lastLayer = Math.max(lastLayer, m.color[i]);
    } else if (packet.kind === "atlas") tex.push(packet.atlas);
    else if (packet.kind === "survey") surveys.push({ views: b.views, raw: encode(packet) });
    else if (packet.kind === "track") tracks.set(packet.track.id, encode(packet));
    else if (!ground) ground = packet.ground;
    else throw Error("Multiple ground fields");
    if (vertices > 18e6 || triangles > 15e6 || expanded > 250e6 || instances > 160000)
      throw Error("Surface complexity exceeds player limits");
  }
  if (!ground || !tex.length || !surfaces.length) throw Error("Incomplete surface data");
  const { info: atlas, image } = await texture(tex);
  if (lastLayer > atlas.layers) throw Error("Missing material layer");
  for (const v of s.place.views) {
    const y = level(ground, v.eye[0], v.eye[2]);
    if (y == null || Math.abs(y + 1.68 - v.eye[1]) > 1) throw Error("View must start on the ground");
  }
  await prepare(s);
  const shared = [writeAsset(root, "atlas", image, "raw")];
  const scenes: WebView[] = [];
  for (const view of s.place.views) {
    const walk = walkGrid(view, ground);
    const outer = backdrop(view);
    if (!surveys.length)
      for (const b of surfaces)
        if (!b.views.includes(view.key)) {
          const { packet } = source(s.root, b);
          if (packet.kind === "mesh") outer.observer(packet.mesh);
        }
    const sections = new Map<string, Uint8Array>();
    const records = [];
    let v = 0,
      clusters = 0,
      t = 0;
    for (const b of surfaces)
      if (b.views.includes(view.key)) {
        const mesh = openMesh(readFileSync(join(cache, b.sha256 + ".bin")))!;
        const result = select(view, mesh);
        if (!result) continue;
        const { record, data, copies } = result;
        if (!(record.user as any)?.track) unpackSlice({ record, data }, (p, i) => walk.mark(p, i, copies));
        const slot = records.length;
        records.push(record);
        sections.set("g" + slot, data);
        sections.set("p" + slot, binary(copies));
        const step = record.steps[0];
        v += step.vertices;
        clusters += step.clusters;
        t += step.triangles;
      }
    if (records.length === 0) throw Error("Empty preview");
    const ids = new Set<number>();
    for (const r of records) if ((r.user as any)?.track) ids.add((r.user as any).track);
    for (const id of ids) {
      if (!tracks.has(id)) throw Error("Missing movement data");
      sections.set("a" + id, tracks.get(id)!);
    }
    const sketches = surveys.filter((s) => s.views.includes(view.key));
    sketches.forEach((s, i) => sections.set("s" + i, s.raw));
    sections.set("backdrop", binary(outer.triangles()));
    const bytes = bundle({ records, tracks: Array.from(ids), sketches: sketches.length }, sections);
    const field = walk.bytes();
    const resources = [
      ...shared,
      writeAsset(root, "ground", field, "gzip"),
      ...writeParts(root, "view", bytes, 12 * 2 ** 20, "zstd"),
    ];
    const bufferMiB = memory(v, clusters);
    const budget = {
      transfer: resources.reduce((n, r) => n + r.bytes, 0),
      unpacked: resources.reduce((n, r) => n + r.raw, 0),
      gpu: bufferMiB * 2 ** 20 + Math.ceil((atlas.size ** 2 * atlas.layers * 16) / 3),
    };
    const [left, top, right, bottom] = view.bounds;
    const lights = s.place.lights?.filter(
      ({ position: [x, , z], range }) =>
        Math.hypot(Math.max(0, left - x, x - right), Math.max(0, top - z, z - bottom)) < range + 25,
    );
    const item = { ...view, lights, resources, budget, bufferMiB, triangles: t, clusters, atlas };
    scenes.push(item);
    console.log(JSON.stringify({ view: view.key, meshes: records.length, triangles: t, bufferMiB, ...budget }));
  }
  writeFileSync(join(root, "selection.json"), JSON.stringify({ digest: s.digest, scenes, triangles, vertices }));
  return { scenes, triangles, vertices };
}
