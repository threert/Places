import { encode, level, type Ground, type Mesh } from "../kit/surface.ts";
import type { View } from "../kit/place.ts";

/** Publisher-only section through fixed geometry. Mark obstructions at waist
 * height in the walking grid. Animated pieces and the camera are excluded. */
export function walkGrid(view: View, g: Ground) {
  const [x, z, e, s] = view.bounds;
  const step = Math.min(0.25, g.step);
  const width = Math.ceil((e - x) / step) + 1,
    height = Math.ceil((s - z) / step) + 1;
  if (width * height > 2e6) throw Error("Walk grid too large");
  const levels = new Float32Array(width * height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const y = level(g, x + i * step, z + j * step);
      levels[j * width + i] = y == null ? -12000 : Math.round(y * 1000) / 1000;
    }
  const original = { x, z, step, width, height, levels: new Float32Array(levels) };
  let budget = 16000000;
  function block(u: number, v: number) {
    const a = Math.round((u - x) / step),
      b = Math.round((v - z) / step);
    if (a < 0 || b < 0 || a >= width || b >= height) return;
    if (Math.hypot(u - view.eye[0], v - view.eye[2]) > 0.58) levels[b * width + a] = -12000;
  }
  function mark(p: Float32Array, idx: Uint32Array, places: Float32Array) {
    let bound = 0;
    for (let i = 0; i < p.length; i += 3) bound = Math.max(bound, Math.abs(p[i]), Math.abs(p[i + 2]));
    const world = new Float32Array(p.length);
    for (let i = 0; i < places.length; i += 10) {
      const uu = places[i],
        h = places[i + 1],
        vv = places[i + 2],
        sx = places[i + 4],
        sy = places[i + 5],
        sz = places[i + 6];
      const r = 1.42 * bound * Math.max(Math.abs(sx), Math.abs(sz));
      if (uu + r < x || uu - r > e || vv + r < z || vv - r > s) continue;
      const cos = Math.cos(places[i + 3]),
        sin = Math.sin(places[i + 3]);
      for (let j = 0; j < p.length; j += 3) {
        world[j] = uu + cos * sx * p[j] + sin * sz * p[j + 2];
        world[j + 1] = h + sy * p[j + 1];
        world[j + 2] = vv - sin * sx * p[j] + cos * sz * p[j + 2];
      }
      for (let j = 0; j < idx.length; j += 3) {
        const a = 3 * idx[j],
          b = 3 * idx[j + 1],
          c = 3 * idx[j + 2];
        const minY = Math.min(world[a + 1], world[b + 1], world[c + 1]),
          maxY = Math.max(world[a + 1], world[b + 1], world[c + 1]);
        if (maxY - minY < 0.014) continue;
        const u = (world[a] + world[b] + world[c]) / 3,
          v = (world[a + 2] + world[b + 2] + world[c + 2]) / 3;
        const floor = level(original, Math.max(x, Math.min(e, u)), Math.max(z, Math.min(s, v)));
        const y = (floor ?? view.eye[1] - 1.68) + 1.08;
        if (minY >= y || maxY < y) continue;
        let u0 = 0,
          v0 = 0,
          got = false;
        for (let k = 0; k < 3; k++) {
          const n = 3 * idx[j + k],
            m = 3 * idx[j + ((k + 1) % 3)];
          if (world[n + 1] < y === world[m + 1] < y) continue;
          const t = (y - world[n + 1]) / (world[m + 1] - world[n + 1]);
          const u1 = world[n] + (world[m] - world[n]) * t,
            v1 = world[n + 2] + (world[m + 2] - world[n + 2]) * t;
          if (got) {
            const samples = Math.min(2048, Math.ceil((Math.hypot(u1 - u0, v1 - v0) * 2) / step) + 1);
            budget -= samples;
            if (budget < 0) throw Error("Walk grid complexity exceeded");
            for (let q = 0; q <= samples; q++) block(u0 + ((u1 - u0) * q) / samples, v0 + ((v1 - v0) * q) / samples);
          } else {
            u0 = u1;
            v0 = v1;
            got = true;
          }
        }
      }
    }
  }
  const bytes = () => encode({ kind: "ground", ground: { x, z, step, width, height, levels } });
  return { mark, bytes };
}

/** A light architectural context from large, fixed triangles in adjacent cells
 * when the author has no wider survey. Late/partial streaming never provides it. */
export function backdrop(view: View) {
  const out: number[] = [];
  const [x, y, z] = view.eye;
  const observer = (m: Mesh) => {
    if (
      m.track ||
      m.copies.length !== 10 ||
      m.copies[3] !== 0 ||
      m.copies[4] !== 1 ||
      m.copies[5] !== 1 ||
      m.copies[6] !== 1
    )
      return;
    const { position: p, index: idx, copies: o } = m;
    for (let i = 0; i < idx.length && out.length < 9 * 19000; i += 3) {
      const a = idx[i] * 3,
        b = idx[i + 1] * 3,
        c = idx[i + 2] * 3;
      const u = p[a] + o[0] - x,
        v = p[a + 2] + o[2] - z;
      if (u * u + v * v > 260 ** 2) continue;
      const ax = p[b] - p[a],
        ay = p[b + 1] - p[a + 1],
        az = p[b + 2] - p[a + 2];
      const bx = p[c] - p[a],
        by = p[c + 1] - p[a + 1],
        bz = p[c + 2] - p[a + 2];
      const area = (ax * by - ay * bx) ** 2 + (ay * bz - az * by) ** 2 + (az * bx - ax * bz) ** 2;
      if (area < 0.35 || Math.abs(p[a + 1] + o[1] - y) > 200) continue;
      const start = out.length;
      for (const j of [a, b, c])
        for (let q = 0; q < 3; q++) {
          const n = Math.round((p[j + q] + o[q] - view.eye[q]) * 50);
          if (Math.abs(n) > 32767) {
            out.length = start;
            return;
          }
          out.push(n);
        }
    }
  };
  return { observer, triangles: () => new Int16Array(out) };
}
