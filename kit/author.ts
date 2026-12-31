// Producer conveniences. Run in the creator's own repository.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { decode, encode, MAX_TRIANGLES, type Mesh, type Packet } from "./surface.ts";
import type { Block, Place } from "./place.ts";

export const unity = new Float32Array([0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
export function vertices(n: number, triangles: number, copies: Float32Array = unity): Mesh {
  return {
    position: new Float32Array(n * 3),
    normal: new Float32Array(n * 3),
    uv: new Float32Array(n * 2),
    color: new Uint8Array(n * 4),
    material: new Uint8Array(n * 4),
    index: new Uint32Array(3 * triangles),
    copies,
  };
}
export function producer(root: string, output: string) {
  const place = JSON.parse(readFileSync(join(root, "place.json"), "utf8")) as Place;
  const blocks = new Map<string, Block>();
  const all = place.views.map((v) => v.key);
  const folder = join(output, "objects");
  mkdirSync(folder, { recursive: true });
  const counts = { triangles: 0, vertices: 0, copies: 0, bytes: 0, raw: 0 };
  function add(packet: Packet, views = all) {
    const data = encode(packet);
    decode(data);
    const body = gzipSync(data, { level: 4 });
    const sha256 = createHash("sha256").update(body).digest("hex");
    const old = blocks.get(sha256);
    if (old) {
      old.views = Array.from(new Set([...old.views, ...views]));
      return;
    }
    blocks.set(sha256, { sha256, bytes: body.byteLength, raw: data.byteLength, views });
    writeFileSync(join(folder, sha256 + ".bin"), body);
    counts.bytes += body.byteLength;
    counts.raw += data.byteLength;
    if (packet.kind === "mesh") {
      counts.triangles += packet.mesh.index.length / 3;
      counts.vertices += packet.mesh.position.length / 3;
      counts.copies += packet.mesh.copies.length / 10;
    }
  }
  /** Split at whole triangles and remove unused vertices, retaining instancing. */
  function mesh(m: Mesh, views = all, indices = m.index) {
    const map = new Int32Array(m.position.length / 3).fill(-1);
    for (let at = 0; at < indices.length; at += 3 * MAX_TRIANGLES) {
      const list = indices.subarray(at, at + 3 * MAX_TRIANGLES);
      const used: number[] = [];
      for (const i of list) if (map[i] === -1) map[i] = used.push(i) - 1;
      const dst = vertices(used.length, list.length / 3, m.copies);
      dst.track = m.track;
      dst.roll = m.roll;
      for (let j = 0; j < list.length; j++) dst.index[j] = map[list[j]];
      for (let j = 0; j < used.length; j++) {
        const i = used[j];
        map[i] = -1;
        for (let k = 0; k < 3; k++) {
          dst.position[j * 3 + k] = m.position[i * 3 + k];
          dst.normal[j * 3 + k] = m.normal[i * 3 + k];
        }
        for (let k = 0; k < 2; k++) dst.uv[j * 2 + k] = m.uv[i * 2 + k];
        for (let k = 0; k < 4; k++) {
          dst.color[j * 4 + k] = m.color[i * 4 + k];
          dst.material[j * 4 + k] = m.material[i * 4 + k];
        }
      }
      add({ kind: "mesh", mesh: dst }, views);
    }
  }
  function ground(step: number, sample: (x: number, z: number) => number | undefined) {
    const [x, z, e, s] = place.native.bounds,
      width = Math.ceil((e - x) / step) + 1,
      height = Math.ceil((s - z) / step) + 1;
    const levels = new Float32Array(width * height);
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) levels[j * width + i] = sample(x + i * step, z + j * step) ?? -12000;
    add({ kind: "ground", ground: { x, z, step, width, height, levels } });
  }
  function finish() {
    writeFileSync(join(output, "place.json"), JSON.stringify(place, null, 2) + "\n");
    writeFileSync(
      join(output, "surface.json"),
      JSON.stringify({ format: "surface/1", blocks: [...blocks.values()] }) + "\n",
    );
    console.log(JSON.stringify({ id: place.id, blocks: blocks.size, ...counts }));
  }
  return { place, add, mesh, all, ground, finish };
}

/** Reindex triangle soup without merging UV seams or smoothing normals.
 * producer.mesh drops the unused copies while splitting into bounded blocks. */
export function weld(m: Mesh) {
  const key = new Uint32Array(10),
    halves = new Uint16Array(key.buffer);
  const asWords = (a: ArrayBufferView) => new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4);
  const positions = asWords(m.position),
    normals = asWords(m.normal),
    uv = asWords(m.uv),
    color = asWords(m.color),
    material = asWords(m.material);
  const map = new Map<string, number>();
  for (let j = 0; j < m.index.length; j++) {
    const i = m.index[j];
    for (let k = 0; k < 3; k++) {
      key[k] = positions[3 * i + k];
      key[k + 3] = normals[3 * i + k];
    }
    key[6] = uv[2 * i];
    key[7] = uv[2 * i + 1];
    key[8] = color[i];
    key[9] = material[i];
    const hash = String.fromCharCode(...halves);
    const first = map.get(hash);
    if (first === undefined) map.set(hash, i);
    else m.index[j] = first;
  }
  return m;
}
