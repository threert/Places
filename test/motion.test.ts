import { test } from "node:test";
import assert from "node:assert/strict";
import { Motion, rest } from "../app/motion.ts";
import { vertices } from "../kit/author.ts";
import { blocked, readSpace, saveSpace } from "../kit/space.ts";
import type { Ground } from "../kit/surface.ts";
import type { Place, View } from "../kit/place.ts";
import { flightSpace, checkRoutes } from "../tools/space.ts";
import { declaration } from "../tools/source.ts";
import example from "../examples/court/place.json" with { type: "json" };

function ground(step = 0.25): Ground {
  const n = Math.ceil(80 / step) + 1;
  return { x: -40, z: -40, width: n, height: n, step, levels: new Float32Array(n * n) };
}
function wall() {
  const m = vertices(4, 2);
  m.position.set([-8, 0, 0, 8, 0, 0, 8, 10, 0, -8, 10, 0]);
  m.index.set([0, 1, 2, 0, 2, 3]);
  return m;
}
const p = declaration(example),
  view: View = { ...p.views[0], eye: [0, 1.68, 1.4], yaw: 0, pitch: 0 };

test("walking respects thin obstacles, sliding, bounds and reset even at a low frame rate", () => {
  const field = ground();
  for (let i = 0; i < field.width; i++) field.levels[160 * field.width + i] = -12000;
  const m = new Motion(view, field);
  m.input = { ...rest(), forward: 1, fast: true };
  for (let i = 0; i < 24; i++) m.step(0.08);
  assert(m.camera.position.z > 0 && m.camera.position.z < 0.36);
  m.input.right = 1;
  for (let i = 0; i < 50; i++) m.step(0.08);
  assert.equal(m.camera.position.x, 12);
  assert.equal(m.stats.boundary, "blocked");
  m.input.up = 1;
  m.setMode("fly");
  assert.equal(m.mode, "walk");
  m.reset();
  assert.deepEqual(m.camera.position.toArray(), view.eye);
  assert.equal(m.stats.boundary, "inside");
});

test("a static wall blocks flight at speed but leaves room above, dynamic copies stay out of the map", () => {
  const f = flightSpace(p);
  const mesh = wall();
  f.add({ ...mesh, track: 1 });
  assert(!blocked(f.grid, 0, 3, 0));
  f.add(mesh);
  const field = readSpace(saveSpace(f.grid))!;
  assert(blocked(field, 0, 3, 0));
  assert(!blocked(field, 0, 12, 0));
  assert.throws(() => readSpace(saveSpace(f.grid).slice(0, -1)));
  const m = new Motion(view, ground(), p.native, field);
  m.input = { ...rest(), fast: true, forward: 1 };
  for (let i = 0; i < 6; i++) m.step(0.08);
  assert(m.camera.position.z > 0 && m.camera.position.z < 1);
  m.input = { ...rest(), fast: true, up: 1 };
  for (let i = 0; i < 4; i++) m.step(0.08);
  m.input = { ...rest(), fast: true, forward: 1 };
  m.step(0.08);
  assert(m.camera.position.z < 0);
  m.input = { ...rest(), fast: true, up: 1 };
  for (let i = 0; i < 30; i++) m.step(0.08);
  assert.equal(m.camera.position.y, p.native.ceiling);
});

test("turning a static placement transforms its collision surface", () => {
  const mesh = wall();
  mesh.copies = new Float32Array([6, 0, 2, Math.PI / 2, 1, 1, 1, 1, 1, 1]);
  const f = flightSpace(p);
  f.add(mesh);
  assert(blocked(f.grid, 6, 3, 5));
  assert(!blocked(f.grid, 0, 3, 0));
});

test("publisher checks the entire tour and the segments between rings", () => {
  const f = flightSpace(p);
  const first = checkRoutes(p, f.grid);
  assert(first.tour > 100 && first.rings > 100);
  const low: Place = {
    ...p,
    native: {
      ...p.native,
      route: [
        [-3, 5, -3],
        [3, 5, -3],
        [3, 5, 3],
        [-3, 5, 3],
      ],
    },
  };
  f.add(wall());
  assert.throws(() => checkRoutes(low, f.grid), /Obstruction/);
  assert.throws(
    () => checkRoutes({ ...low, native: { ...low.native, activities: ["fly", "rings"] } }, f.grid),
    /approach/,
  );
});

test("the guide stays inside the pack, rings are playable and the timer stops at completion", () => {
  const m = new Motion(view, ground(), p.native);
  m.setMode("tour");
  for (let i = 0; i < 400; i++) {
    m.step(1 / 30);
    assert(m.camera.position.y >= 1.4);
    assert(m.camera.rotation.x < 0);
    assert.equal(m.stats.boundary, "inside");
  }
  m.setMode("rings");
  assert.equal(m.stats.gate, 0);
  m.input = { ...rest(), forward: 1 };
  for (let i = 0; i < 1200 && !m.stats.complete; i++) {
    m.aim();
    m.step(1 / 60);
  }
  assert(m.stats.complete);
  const score = m.stats.seconds;
  for (let i = 0; i < 20; i++) m.step(0.08);
  assert.equal(m.stats.seconds, score);
  m.setMode("rings");
  assert.equal(m.stats.seconds, 0);
  assert.equal(m.stats.gate, 0);
});

test("a small view opens and resets without an edge warning", () => {
  const first = p.views[0];
  const m = new Motion(first, ground());
  assert.equal(m.boundary, "inside");
  m.camera.position.z = first.bounds[3] - 0.5;
  m.step(0);
  assert.equal(m.boundary, "near");
  m.reset();
  assert.equal(m.boundary, "inside");
});
