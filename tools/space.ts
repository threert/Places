import { CatmullRomCurve3, Vector3 } from "three";
import { blocked, maxCells, type Space } from "../kit/space.ts";
import type { Place } from "../kit/place.ts";
import type { Mesh } from "../kit/surface.ts";

/** Conservative, bounded voxelisation of the actual transformed surfaces.
 * A height map would fill tunnels and close every road under a bridge. */
export function flightSpace(place: Place) {
  const [l, t, r, b] = place.native.bounds;
  const x = Math.floor(l) - 1,
    z = Math.floor(t) - 1;
  const y = Math.max(
    -100000,
    Math.floor(Math.min(...place.views.map((v) => v.eye[1]), ...place.native.route.map((p) => p[1]))) - 32,
  );
  let step = 0.5,
    width = 0,
    height = 0,
    depth = 0;
  for (;;) {
    width = Math.ceil((r + 1 - x) / step);
    depth = Math.ceil((b + 1 - z) / step);
    height = Math.ceil((place.native.ceiling + 1 - y) / step);
    if (width * depth * height <= maxCells) break;
    step += 0.125;
    if (step > 500) throw Error("Split the navigation area");
  }
  const cells = new Uint8Array(Math.ceil((width * depth * height) / 8));
  const grid: Space = { x, y, z, step, width, depth, height, cells };
  let budget = 360e6;
  function face(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
  ) {
    if (--budget < 0) throw Error("Excessive navigation geometry");
    const l = Math.max(Math.floor(Math.min(ax, bx, cx)), 0),
      r = Math.min(Math.floor(Math.max(ax, bx, cx)), width - 1);
    const low = Math.max(Math.floor(Math.min(ay, by, cy)), 0),
      high = Math.min(Math.floor(Math.max(ay, by, cy)), height - 1);
    const t = Math.max(Math.floor(Math.min(az, bz, cz)), 0),
      b = Math.min(Math.floor(Math.max(az, bz, cz)), depth - 1);
    if (l > r || low > high || t > b) return;
    if (r - l <= 1 && high - low <= 1 && b - t <= 1) {
      for (let v = low; v <= high; v++)
        for (let w = t; w <= b; w++)
          for (let u = l; u <= r; u++) {
            const i = (v * depth + w) * width + u;
            cells[i >>> 3] |= 1 << (i & 7);
          }
      return;
    }
    const ab = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2,
      bc = (bx - cx) ** 2 + (by - cy) ** 2 + (bz - cz) ** 2,
      ca = (cx - ax) ** 2 + (cy - ay) ** 2 + (cz - az) ** 2;
    if (ab >= bc && ab >= ca) {
      const h = (ax + bx) / 2,
        j = (ay + by) / 2,
        k = (az + bz) / 2;
      face(ax, ay, az, h, j, k, cx, cy, cz);
      face(bx, by, bz, h, j, k, cx, cy, cz);
    } else if (bc >= ca) {
      const h = (cx + bx) / 2,
        j = (cy + by) / 2,
        k = (cz + bz) / 2;
      face(bx, by, bz, h, j, k, ax, ay, az);
      face(cx, cy, cz, h, j, k, ax, ay, az);
    } else {
      const h = (ax + cx) / 2,
        j = (ay + cy) / 2,
        k = (az + cz) / 2;
      face(cx, cy, cz, h, j, k, bx, by, bz);
      face(ax, ay, az, h, j, k, bx, by, bz);
    }
  }
  function add(mesh: Mesh) {
    if (mesh.track) return;
    const { position: p, copies: o, index: idx } = mesh;
    budget -= (p.length / 3) * (o.length / 10);
    if (budget < 0) throw Error("Excessive navigation vertices");
    const q = new Float32Array(p.length);
    for (let at = 0; at < o.length; at += 10) {
      const cos = Math.cos(o[at + 3]),
        sin = Math.sin(o[at + 3]);
      const sx = o[at + 4],
        sy = o[at + 5],
        sz = o[at + 6];
      for (let j = 0; j < p.length; j += 3) {
        q[j] = (o[at] - x + cos * p[j] * sx + sin * p[j + 2] * sz) / step;
        q[j + 1] = (o[at + 1] - y + p[j + 1] * sy) / step;
        q[j + 2] = (o[at + 2] - z - sin * p[j] * sx + cos * p[j + 2] * sz) / step;
      }
      for (let i = 0; i < idx.length; i += 3) {
        const a = 3 * idx[i],
          b = 3 * idx[i + 1],
          c = 3 * idx[i + 2];
        face(q[a], q[a + 1], q[a + 2], q[b], q[b + 1], q[b + 2], q[c], q[c + 1], q[c + 2]);
      }
    }
  }
  return { grid, add };
}

/** Validate both the curved tour and the straight approaches players can
 * follow with Aim. Sample a small margin either side of the camera. */
export function checkRoutes(p: Place, field: Space) {
  const {
    bounds: [l, t, r, b],
    ceiling,
    activities,
  } = p.native;
  const gates = p.native.route.map((v) => new Vector3(...v));
  const check = (v: Vector3, label: string, margin: number) => {
    const { x, y, z } = v;
    if (
      x < l ||
      x > r ||
      z < t ||
      z > b ||
      y > ceiling ||
      blocked(field, x, y, z) ||
      (margin > 0 &&
        (blocked(field, x - margin, y, z) ||
          blocked(field, x + margin, y, z) ||
          blocked(field, x, y, z - margin) ||
          blocked(field, x, y, z + margin) ||
          blocked(field, x, y - margin, z) ||
          blocked(field, x, y + margin, z)))
    ) {
      throw Error("Obstruction or boundary at " + label + " near " + [x, y, z].map((n) => n.toFixed(1)).join(", "));
    }
  };
  for (const v of p.views) check(new Vector3(...v.eye), v.key, 0);
  const location = new Vector3();
  let tour = 0,
    rings = 0;
  const samples = (length: number) => {
    const n = Math.ceil(length / Math.min(0.25, field.step * 0.5));
    if (!Number.isSafeInteger(n) || tour + rings + n > 500000) throw Error("Shorten this route");
    return Math.max(1, n);
  };
  if (activities.includes("tour")) {
    const path = new CatmullRomCurve3(gates, true);
    tour = samples(path.getLength());
    for (let i = 0; i < tour; i++)
      check(path.getPointAt(i / tour, location), "tour " + Math.round((i / tour) * 100) + "%", 0.6);
  }
  if (activities.includes("rings")) {
    for (const [i, a] of gates.entries()) {
      const c = gates[(i + 1) % gates.length];
      const n = samples(a.distanceTo(c));
      rings += n;
      for (let j = 0; j < n; j++) check(location.lerpVectors(a, c, j / n), "ring " + (i + 1) + " approach", 0.6);
    }
  }
  return { tour, rings };
}
