import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha, type Approval } from "./source.ts";
import type { View } from "../kit/place.ts";
import { stillTime } from "../adapters/view.ts";

type Closeups = NonNullable<Approval["closeups"]>;
export function checkCloseups(views: View[], positions: Closeups) {
  const seen = new Set<string>();
  for (const { view, x, z } of positions) {
    const item = views.find((v) => v.key === view);
    if (!item || seen.has(view)) throw Error("Invalid or duplicate close-up for " + view);
    const [a, b, c, d] = item.bounds;
    if (!(a < x && x < c && b < z && z < d)) throw Error("Close-up is outside the walk for " + view);
    seen.add(view);
  }
}

export function stills(scene: View, closeups: Closeups) {
  const near = closeups.find((p) => p.view === scene.key);
  const original = stillTime(scene.hour);
  const other = original === "day" ? "night" : "day";
  const hour = other === "night" ? 21.25 : 14;
  const pitch = Math.max(-80, Math.min(80, scene.pitch));
  return [
    { key: "start", hour: scene.hour, pitch, camera: undefined },
    { key: other, hour, pitch, camera: undefined },
    ...(near
      ? [
          { key: "near-" + original, hour: scene.hour, pitch: near.pitch, camera: near },
          { key: "near-" + other, hour, pitch: near.pitch, camera: near },
        ]
      : []),
  ];
}

// The player and Web publisher share this reader so a new still cannot
// change which file is used as the native cover.
export function captures(folder: string) {
  const { revision, shots } = JSON.parse(readFileSync(join(folder, "shots.json"), "utf8"));
  return {
    revision,
    read(name: string) {
      if (!/^[a-z0-9-]+$/.test(name)) throw Error("Invalid capture name");
      const bytes = readFileSync(join(folder, name + ".png"));
      // Existing poster-only player builds may still have the original seven-entry list.
      const expected = Array.isArray(shots) && name === "poster" ? shots[0] : shots[name];
      if (sha(bytes) !== expected) throw Error("Corrupt capture " + name);
      return bytes;
    },
  };
}
