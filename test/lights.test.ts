import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "three/webgpu";
import { streetLights } from "../app/lamps.ts";
import { declaration } from "../tools/source.ts";
import type { Lamp } from "../kit/place.ts";
import example from "../examples/court/place.json" with { type: "json" };

const one: Lamp = { position: [1, 4, 2], color: "#ffeedd", range: 25, intensity: 85 };
test("an older author can omit lights and the new fields cannot request uncontrolled lights or resources", () => {
  assert.equal(declaration(example).lights, undefined);
  assert.equal(declaration({ ...example, lights: [one] }).lights![0].intensity, 85);
  for (const invalid of [
    { range: 200000 },
    { intensity: -1 },
    { color: "url(file)" },
    { script: "test" },
    { position: [1, 2] },
  ]) {
    assert.throws(() => declaration({ ...example, lights: [{ ...one, ...invalid }] }));
  }
  assert.throws(() =>
    declaration({ ...example, lights: Array.from({ length: 65 }, (_, i) => ({ ...one, intensity: i + 1 })) }),
  );
});
test("evening lights track the traveller without growing the renderer or lighting the scene at noon", () => {
  const scene = new T.Scene();
  const sources: Lamp[] = Array.from({ length: 24 }, (_, i) => ({ ...one, position: [i * 15, 4, 2] }));
  const pool = streetLights(scene, sources);
  const lamps = scene.children as T.PointLight[];
  const power = (lamp: T.PointLight) => lamp.intensity;
  assert.equal(lamps.length, 6);
  const at = new T.Vector3(1, 1, 2);
  pool.update(at, 0);
  assert(!lamps.some(power));
  pool.update(at, 1);
  assert.equal(lamps[0].intensity, 85);
  assert.equal(lamps[0].position.x, 0);
  pool.update(at.setX(345), 0.5);
  assert.equal(lamps[0].position.x, 345);
  assert.equal(lamps[0].intensity, 42.5);
  assert.equal(lamps.length, 6);
  pool.update(at, 0);
  assert(!lamps.some(power));
  pool.dispose();
  assert.equal(scene.children.length, 0);
});
