import * as T from "three/webgpu";
import { level, type Ground } from "../kit/surface.ts";
import type { Bounds, View } from "../kit/place.ts";

/** A stable survey drawing past the real scene. It cannot turn into a live
 * building, participate in collisions or issue any requests. */
export function context(
  scene: T.Scene,
  ground: Ground,
  view: View,
  surveys: Int16Array[],
  shapes?: Int16Array,
  interior?: Bounds,
) {
  const group = new T.Group(),
    points: number[] = [],
    colors: number[] = [],
    index: number[] = [],
    lines: number[] = [];
  const [x, y, z] = view.eye;
  const add = (n: number, top: number) => colors.push(0.3 + n, 0.38 + n, 0.42 + n + top * 0.025);
  const edge = (a: number, b: number) => {
    const ai = 3 * a,
      bi = 3 * b;
    lines.push(points[ai], points[ai + 1], points[ai + 2], points[bi], points[bi + 1], points[bi + 2]);
  };
  let steps = 0;
  for (const rings of surveys)
    for (let at = 0; at < rings.length;) {
      const n = rings[at++],
        floor = rings[at++] * 0.1,
        roof = rings[at++] * 0.1;
      let u = 0,
        v = 0;
      const shape: T.Vector2[] = [];
      for (let j = 0; j < n; j++) {
        const p = new T.Vector2(rings[at++] * 0.1, rings[at++] * 0.1);
        u += p.x / n;
        v += p.y / n;
        shape.push(p);
      }
      if (interior && u >= interior[0] && u <= interior[2] && v >= interior[1] && v <= interior[3]) continue;
      const start = points.length / 3;
      for (const p of shape) {
        points.push(p.x, floor - 7, p.y, p.x, roof, p.y);
        add(-0.14, 0);
        add(0.15, 1);
      }
      for (let i = 0; i < n; i++) {
        const a = start + i * 2,
          b = start + ((i + 1) % n) * 2;
        index.push(a, b, a + 1, a + 1, b, b + 1);
        edge(a + 1, b + 1);
        const p = shape[i],
          q = shape[(i + 1) % n];
        const length = p.distanceTo(q);
        if (length > 3.8) edge(a, a + 1);
        if (length > 6 && Math.hypot(u - x, v - z) < 260 && steps < 35000) {
          const floors = Math.min(40, Math.round((roof - floor) / 4.4));
          for (let j = 1; j < floors; j++) {
            const h = floor + ((roof - floor) * j) / floors;
            lines.push(p.x, h, p.y, q.x, h, q.y);
            steps++;
          }
        }
      }
      for (const t of T.ShapeUtils.triangulateShape(shape, [])) for (const i of t) index.push(start + 2 * i + 1);
    }
  if (shapes) {
    if (shapes.length % 9 || shapes.length > 9 * 19000) throw Error("Invalid background");
    for (let i = 0; i < shapes.length; i += 9) {
      const start = points.length / 3;
      for (let j = i; j < i + 9; j += 3) {
        const h = shapes[j + 1] / 50;
        points.push(shapes[j] / 50 + x, h + y, shapes[j + 2] / 50 + z);
        add(Math.max(-0.14, Math.min(0.15, h / 70 - 0.085)), 0);
      }
      index.push(start, start + 1, start + 2);
      if (Math.abs(shapes[i + 1] - shapes[i + 4]) > 120 || Math.abs(shapes[i + 1] - shapes[i + 7]) > 140)
        edge(start, start + 1);
    }
  }
  const body = new T.BufferGeometry(),
    wire = new T.BufferGeometry();
  const ink = new T.LineBasicMaterial(),
    fill = new T.MeshBasicMaterial({
      side: T.DoubleSide,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetUnits: 1,
      polygonOffsetFactor: 1,
    });
  if (points.length) {
    body.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    body.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    body.setIndex(index);
    group.add(new T.Mesh(body, fill));
  }
  if (lines.length) {
    wire.setAttribute("position", new T.Float32BufferAttribute(lines, 3));
    group.add(new T.LineSegments(wire, ink));
  }
  // Continue the ground below the survey instead of revealing sky at its edge.
  const plane = new T.PlaneGeometry(1300, 1300, 160, 160).rotateX(-Math.PI / 2).translate(x, 0, z);
  const attr = plane.getAttribute("position");
  const base = y - 4.9;
  for (let i = 0; i < attr.count; i++) {
    const u = attr.getX(i),
      v = attr.getZ(i),
      floor = level(ground, u, v);
    attr.setY(i, Math.min(base, (floor ?? base) - 1));
  }
  const paper = new T.MeshBasicMaterial({ side: T.DoubleSide });
  group.add(new T.Mesh(plane, paper));
  for (const e of group.children) e.userData.threeRTMeshlets = false;
  scene.add(group);
  return {
    light(hour: number) {
      const day = T.MathUtils.smoothstep(Math.sin(((hour - 6) * Math.PI) / 12), -0.16, 0.18);
      const exposure = 0.065 + day * 0.9;
      fill.color.setRGB(0.75, 0.91, 1.11).multiplyScalar(exposure);
      ink.color.setRGB(0.75, 1, 1.42).multiplyScalar(exposure);
      paper.color.setRGB(0.087, 0.126, 0.166).multiplyScalar(exposure);
    },
    dispose() {
      for (const obj of [fill, ink, paper, body, wire, plane]) obj.dispose();
    },
  };
}
