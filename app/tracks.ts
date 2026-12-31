import { Matrix4, Vector3 } from "three/webgpu";
import type { VirtualBatch, VirtualGeometry, VirtualStore } from "@threert/three/virtual";
import type { Track } from "../kit/surface.ts";

type Part = ReturnType<VirtualBatch["place"]>;
type Animated = { part: Part; local: Matrix4; source: Track; actor: number; roll: number };
export type Moving = { track: number; roll?: number };

export function transform(m: Matrix4, scale: Vector3, copies: Float32Array, i: number) {
  return m
    .makeRotationY(copies[i + 3])
    .scale(scale.fromArray(copies, i + 4))
    .setPosition(copies[i], copies[i + 1], copies[i + 2]);
}

export function actors(batch: VirtualBatch, store: VirtualStore, tracks: Map<number, Track>) {
  const list: Animated[] = [];
  const m = new Matrix4(),
    spin = new Matrix4(),
    scale = new Vector3();
  let time = 0;
  function add(g: VirtualGeometry, copies: Float32Array, { track, roll }: Moving) {
    const source = tracks.get(track);
    if (!source || source.count * 10 !== copies.length) throw Error("Missing animation");
    for (let actor = 0; actor < source.count; actor++) {
      const i = actor * 10;
      const local = transform(new Matrix4(), scale, copies, i);
      const part = batch.place(g, local);
      batch.value(part, "instanceTint", copies.subarray(i + 7, i + 10));
      store.add(part, () => 1);
      list.push({ part, source, actor, local, roll: roll ?? 0 });
    }
  }
  function step(dt: number) {
    time += Math.max(0, Math.min(0.1, dt));
    for (const { part, source, actor, local, roll } of list) {
      const { poses: p, samples, count, interval } = source;
      const position = (time / interval) % samples;
      const k = Math.floor(position);
      const a = (k * count + actor) * 5,
        b = (((k + 1) % samples) * count + actor) * 5;
      if (p[a + 4] < 0) {
        part.visible = false;
        continue;
      }
      const x = p[b] - p[a],
        y = p[b + 1] - p[a + 1],
        z = p[b + 2] - p[a + 2],
        angle = p[b + 3] - p[a + 3];
      // No interpolation across the end of a recording or a jump in a path.
      const t = p[b + 4] < 0 || x * x + y * y + z * z > 144 || k + 1 === samples ? 0 : position - k;
      m.makeRotationY(p[a + 3] + Math.atan2(Math.sin(angle), Math.cos(angle)) * t)
        .setPosition(p[a] + x * t, p[a + 1] + y * t, p[a + 2] + z * t)
        .multiply(local);
      if (roll) m.multiply(spin.makeRotationZ((p[a + 4] + (p[b + 4] - p[a + 4]) * t) / roll));
      batch.move(part, m.elements);
      part.visible = true;
    }
  }
  return { add, step };
}
