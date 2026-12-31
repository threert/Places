import { CatmullRomCurve3, PerspectiveCamera, Vector3 } from "three/webgpu";
import { confine, type Reach } from "@threert/three/preview";
import { blocked, type Space } from "../kit/space.ts";
import { level, type Ground } from "../kit/surface.ts";
import type { Activity, Place, View } from "../kit/place.ts";

export const rest = () => ({ forward: 0, right: 0, up: 0, turn: 0, tilt: 0, fast: false });
export type Input = ReturnType<typeof rest>;
export type Navigation = {
  mode: Activity | "walk";
  boundary: Reach["state"];
  gate: number;
  total: number;
  seconds: number;
  metres: number;
  altitude: number;
  heading: number;
  complete: boolean;
};
const rad = Math.PI / 180,
  clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export const radius = 6;

export class Motion {
  readonly camera = new PerspectiveCamera(61, 1, 0.08, 1800);
  readonly view: View;
  readonly native?: Place["native"];
  readonly ground: Ground;
  readonly space?: Space;
  readonly ringRadius: number;
  private readonly warning: number;
  readonly gates: Vector3[];
  private path?: CatmullRomCurve3;
  private travelled = 0;
  private last = new Vector3();
  private target = new Vector3();
  private focus = new Vector3();
  private heading = 0;
  private pitch = 0;
  mode: Navigation["mode"];
  boundary: Reach["state"] = "inside";
  input = rest();
  gate = 0;
  seconds = 0;
  constructor(view: View, ground: Ground, native?: Place["native"], space?: Space) {
    this.view = view;
    this.ground = ground;
    this.space = space;
    // A small view can start closer to the boundary than the usual warning distance.
    const clearance = confine(native?.bounds ?? view.bounds, view.eye[0], view.eye[2]).distance;
    this.warning = Math.min(native ? 8 : 4, clearance * 0.75);
    this.native = native;
    this.mode = native ? "fly" : "walk";
    this.gates = native?.route.map((p) => new Vector3(...p)) ?? [];
    this.ringRadius = this.gates.reduce(
      (r, g, i) => Math.min(r, g.distanceTo(this.gates[(i + 1) % this.gates.length]) * 0.32),
      radius,
    );
    if (this.gates.length >= 4) {
      this.path = new CatmullRomCurve3(this.gates, true);
      for (const point of this.gates) this.focus.add(point);
      this.focus.multiplyScalar(1 / this.gates.length);
      this.focus.y = view.eye[1] + 5;
    }
    this.reset();
  }
  get stats(): Navigation {
    const { x, y, z } = this.camera.position;
    return {
      mode: this.mode,
      boundary: this.boundary,
      gate: this.gate,
      total: this.gates.length,
      seconds: Math.floor(this.seconds * 10) / 10,
      metres:
        this.mode === "rings" && this.gate < this.gates.length
          ? Math.round(this.camera.position.distanceTo(this.gates[this.gate]))
          : 0,
      complete: this.mode === "rings" && this.gate === this.gates.length,
      altitude: Math.round(y - (level(this.ground, x, z) ?? this.view.eye[1] - 1.68)),
      heading: ((Math.round(this.heading / rad) % 360) + 360) % 360,
    };
  }
  reset() {
    const { eye, yaw, pitch } = this.view;
    this.camera.position.fromArray(eye);
    this.heading = yaw * rad;
    this.pitch = pitch * rad;
    this.setMode(this.native ? "fly" : "walk");
  }
  setMode(mode: Navigation["mode"]) {
    if (mode === "walk" ? !!this.native : !this.native?.activities.includes(mode)) return;
    this.input = rest();
    this.gate = this.seconds = this.travelled = 0;
    this.boundary = "inside";
    this.mode = mode;
    if (mode === "rings") {
      this.camera.position.copy(this.gates[0]).lerp(this.gates.at(-1)!, 0.45);
      this.aim();
    }
    this.step(0);
  }
  aim() {
    const next = this.gates[this.gate];
    if (this.mode !== "rings" || !next) return;
    const d = this.target.copy(next).sub(this.camera.position);
    this.heading = Math.atan2(d.x, -d.z);
    this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  }
  look(x: number, y: number) {
    this.heading += x;
    this.pitch = clamp(this.pitch + y, -1.5, 1.5);
  }
  face(yaw: number, pitch: number) {
    this.heading = yaw * rad;
    this.pitch = pitch * rad;
    this.camera.rotation.set(this.pitch, -this.heading, 0, "YXZ");
    this.camera.updateMatrixWorld();
  }
  private focusOffset(point: Vector3, dir: Vector3) {
    return (point.x - this.last.x) * dir.x + (point.y - this.last.y) * dir.y + (point.z - this.last.z) * dir.z;
  }
  private tryMove(dx: number, dy: number, dz: number, dt: number) {
    const p = this.camera.position,
      x = p.x + dx,
      z = p.z + dz;
    const floor = level(this.ground, x, z);
    if (this.native) {
      const y = clamp(p.y + dy, (floor ?? this.view.eye[1] - 1.68) + 1.4, this.native.ceiling);
      if (this.space && blocked(this.space, x, y, z)) return false;
      p.set(x, y, z);
    } else {
      if (floor == null || Math.abs(floor + 1.68 - p.y) > 0.62) return false;
      p.set(x, p.y + (floor + 1.68 - p.y) * (1 - Math.exp(-dt * 16)), z);
    }
    return true;
  }
  step(seconds: number) {
    const dt = clamp(seconds, 0, 0.08);
    const { camera, native, input, mode } = this;
    const p = camera.position;
    this.last.copy(p);
    const bounds = native?.bounds ?? this.view.bounds;
    if (mode === "tour" && this.path) {
      this.travelled = (this.travelled + dt * (input.fast ? 33 : 15)) % this.path.getLength();
      const t = this.travelled / this.path.getLength();
      this.path.getPointAt(t, p);
      this.path.getPointAt((t + 0.062) % 1, this.target);
      // Look along the street when low. On a climb, look back across the
      // district so the guide keeps the site in frame instead of empty sky.
      const high = clamp((p.y - this.view.eye[1] - 12) / 54, 0, 1);
      this.target.lerp(this.focus, high * high * (3 - 2 * high) * 0.73);
      this.target.sub(p);
      this.heading = Math.atan2(this.target.x, -this.target.z);
      this.pitch = clamp(
        Math.atan2(this.target.y, Math.hypot(this.target.x, this.target.z)) - 0.17,
        -1.23,
        -0.13 - high * 0.45,
      );
    } else {
      this.look(input.turn * dt * 2, input.tilt * dt * 1.48);
      const speed = native ? (input.fast ? 62 : 14) : input.fast ? 6 : 2.8;
      const f = input.forward,
        r = input.right,
        u = native ? input.up : 0;
      const d = (dt * speed) / Math.max(1, Math.hypot(f, r, u));
      const a = Math.sin(this.heading),
        b = Math.cos(this.heading),
        l = native ? Math.cos(this.pitch) : 1;
      p.x += d * (a * f * l + b * r);
      p.z += d * (-b * f * l + a * r);
      if (native) p.y += d * (u + Math.sin(this.pitch) * f);
    }
    const limit = confine(bounds, p.x, p.z, this.warning);
    p.x = limit.x;
    p.z = limit.z;
    if (mode === "tour") {
      p.y = clamp(p.y, (level(this.ground, p.x, p.z) ?? this.view.eye[1] - 1.68) + 1.4, native!.ceiling);
    } else if (dt > 0) {
      const dx = p.x - this.last.x,
        dy = p.y - this.last.y,
        dz = p.z - this.last.z;
      const step = native ? (this.space?.step ?? 2) : this.ground.step;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / (0.45 * step)));
      p.copy(this.last);
      for (let i = 0; i < n; i++) {
        // Substep even on slow frames. Sliding along the free axis keeps a
        // narrow street navigable and avoids tunnelling through a thin wall.
        if (this.tryMove(dx / n, dy / n, dz / n, dt / n)) continue;
        if (native && dy) this.tryMove(0, dy / n, 0, dt / n);
        if (dx) this.tryMove(dx / n, 0, 0, dt / n);
        if (dz) this.tryMove(0, 0, dz / n, dt / n);
      }
    }
    // Floating-point accumulation or a collision slide may differ from the
    // requested destination. Bound the final position and state again.
    const final = confine(bounds, p.x, p.z, this.warning);
    p.x = final.x;
    p.z = final.z;
    this.boundary = final.state;
    if (mode === "rings" && dt > 0 && this.gate < this.gates.length) {
      this.seconds += dt;
      const ring = this.gates[this.gate];
      // Detect a crossing between frames, including small author courses.
      const segment = this.target.subVectors(p, this.last),
        length = segment.lengthSq();
      const hit = length ? clamp(this.focusOffset(ring, segment) / length, 0, 1) : 0;
      if (segment.multiplyScalar(hit).add(this.last).distanceToSquared(ring) < this.ringRadius ** 2) this.gate++;
    }
    camera.rotation.set(this.pitch, -this.heading, 0, "YXZ");
    camera.updateMatrixWorld();
  }
}
