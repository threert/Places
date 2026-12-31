// Optional, author-side suggestions. These are editable light positions,
// not stored illumination or a run-time analysis of the scene.
import type { Lamp } from "../kit/place.ts";
import type { Mesh } from "../kit/surface.ts";
import { inspect, source, type Submission } from "./source.ts";

type Cell = {
  x: number;
  y: number;
  z: number;
  red: number;
  green: number;
  blue: number;
  energy: number;
  sign: number;
};
const cap = (n: number, l: number, h: number) => Math.min(h, Math.max(l, n));
export function suggest(submission: Submission, count = 40): Lamp[] {
  const { place, blocks, root } = submission;
  const cells = new Map<string, Cell>();
  const [west, north, east, south] = place.native.bounds;
  const eyes = place.views.map((view) => view.eye);
  let triangles = 0;
  function lamps(mesh: Mesh) {
    if (mesh.track) return;
    const { index, position: p, normal, material: m, color, copies } = mesh;
    triangles += ((index.length / 3) * copies.length) / 10;
    if (triangles > 250e6) throw Error("Excessive geometry");
    const light: number[] = [];
    for (let j = 0; j < index.length; j += 3) if (m[index[j] * 4 + 2] >= 32) light.push(j);
    if (!light.length) return;
    for (let at = 0; at < copies.length; at += 10) {
      const cos = Math.cos(copies[at + 3]),
        sin = Math.sin(copies[at + 3]);
      const sx = copies[at + 4],
        sy = copies[at + 5],
        sz = copies[at + 6];
      for (const j of light) {
        const i = index[j],
          a = i * 3,
          b = index[j + 1] * 3,
          c = index[j + 2] * 3;
        const px = ((p[a] + p[b] + p[c]) * sx) / 3,
          pz = ((p[a + 2] + p[b + 2] + p[c + 2]) * sz) / 3;
        let x = copies[at] + cos * px + sin * pz,
          z = copies[at + 2] - sin * px + cos * pz;
        const y = copies[at + 1] + ((p[a + 1] + p[b + 1] + p[c + 1]) * sy) / 3;
        if (x < west - 6 || x > east + 6 || z < north - 6 || z > south + 6) continue;
        let eye = eyes[0],
          distance = Infinity;
        for (const e of eyes) {
          const d = (x - e[0]) ** 2 + (z - e[2]) ** 2;
          if (d < distance) {
            distance = d;
            eye = e;
          }
        }
        if (y < eye[1] - 0.3 || y > eye[1] + 13) continue;
        const ux = (p[b] - p[a]) * sx,
          uy = (p[b + 1] - p[a + 1]) * sy,
          uz = (p[b + 2] - p[a + 2]) * sz;
        const vx = (p[c] - p[a]) * sx,
          vy = (p[c + 1] - p[a + 1]) * sy,
          vz = (p[c + 2] - p[a + 2]) * sz;
        const area = Math.min(55, Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2);
        if (area < 0.002) continue;
        const nx = normal[a],
          nz = normal[a + 2],
          u = cos * nx + sin * nz,
          v = cos * nz - sin * nx;
        const side = (eye[0] - x) * u + (eye[2] - z) * v >= 0 ? 1 : -1;
        x += 1.7 * side * u;
        z += 1.7 * side * v;
        const key = [Math.round(x / 9), Math.round(z / 9), Math.floor(y / 7)].join("/");
        const cell = cells.get(key) ?? { x: 0, y: 0, z: 0, red: 0, green: 0, blue: 0, energy: 0, sign: 0 };
        const w = (area * m[4 * i + 2]) / 255;
        cell.x += x * w;
        cell.y += Math.max(y, eye[1] + 2.1) * w;
        cell.z += z * w;
        cell.red += color[4 * i] * w;
        cell.green += color[4 * i + 1] * w;
        cell.blue += color[4 * i + 2] * w;
        if (m[4 * i + 3] === 255) cell.sign += w;
        cell.energy += w;
        cells.set(key, cell);
        if (cells.size > 40000) throw Error("Too many potential lamps");
      }
    }
  }
  for (const block of blocks) {
    const { packet } = source(root, block);
    if (packet.kind === "mesh") lamps(packet.mesh);
  }
  const ranked = [...cells.values()]
    .map((c) => {
      const e = c.energy,
        x = c.x / e,
        y = c.y / e,
        z = c.z / e;
      const d = Math.min(...eyes.map((p) => Math.hypot(x - p[0], y - p[1], z - p[2])));
      return { x, y, z, c, score: Math.sqrt(e) / (10 + d) };
    })
    .sort((a, b) => b.score - a.score);
  const result: Lamp[] = [];
  for (const { x, y, z, c } of ranked) {
    if (c.energy < 0.15 || result.some(({ position: [u, , v] }) => Math.hypot(x - u, z - v) < 11.5)) continue;
    const round = (value: number) => Math.round(value * 10) / 10;
    const hue = c.sign > c.energy / 2 ? [202, 224, 255] : [255, 204, 153];
    const values = [c.red, c.green, c.blue].map((channel) => channel / c.energy);
    const white = Math.max(...values, 1);
    const color =
      "#" +
      values
        .map((v, i) =>
          Math.round(0.62 * hue[i] + (0.38 * 255 * v) / white)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    result.push({
      position: [round(x), round(y), round(z)],
      color,
      intensity: Math.round(cap(28 + 24 * Math.sqrt(c.energy), 38, 185)),
      range: Math.round(cap(17 + 2.5 * Math.sqrt(c.energy), 18, 34)),
    });
    if (result.length >= count) break;
  }
  return result;
}
if (import.meta.main) {
  if (!process.argv[2]) throw Error("Usage: node tools/lights.ts FOLDER");
  console.log(JSON.stringify(suggest(inspect(process.argv[2]))));
}
