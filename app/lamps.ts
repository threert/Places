import * as T from "three/webgpu";
import type { Lamp } from "../kit/place.ts";

// The material graph and the number of GPU lights stay fixed while the
// traveller moves. A lamp fades to zero before it leaves the active set.
export function streetLights(scene: T.Scene, sources: readonly Lamp[]) {
  const items = sources.map((s) => ({
    at: new T.Vector3(...s.position),
    color: new T.Color(s.color),
    power: s.intensity,
    range: s.range,
    score: 0,
  }));
  const pool = items.slice(0, 6).map(() => {
    const light = new T.PointLight(0xffffff, 0, 1, 2);
    scene.add(light);
    return light;
  });
  let enabled = false;
  function update(eye: T.Vector3, dusk: number) {
    if (!pool.length) return;
    if (dusk <= 0) {
      if (enabled) for (const light of pool) light.intensity = 0;
      enabled = false;
      return;
    }
    enabled = true;
    for (const item of items) {
      const r2 = item.range ** 2;
      item.score = item.power / (item.at.distanceToSquared(eye) + r2 * 0.18);
    }
    items.sort((a, b) => b.score - a.score);
    const threshold = items[pool.length]?.score ?? 0;
    for (let i = 0; i < pool.length; i++) {
      const light = pool[i],
        item = items[i];
      const weight = threshold ? T.MathUtils.smoothstep(item.score, threshold, threshold * 1.22) : 1;
      light.position.copy(item.at);
      light.distance = item.range;
      light.color.copy(item.color);
      light.intensity = item.power * dusk * weight;
    }
  }
  return {
    update,
    dispose() {
      for (const l of pool) {
        scene.remove(l);
        l.dispose();
      }
    },
  };
}
