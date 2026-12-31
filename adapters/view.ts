import type { Asset, SceneBudget } from "@threert/three/preview";
import type { MeshRecord } from "@threert/three/virtual";
import type { Lamp, View } from "../kit/place.ts";

export type SliceSet = { records: MeshRecord[]; tracks: number[]; sketches: number };
export type AtlasInfo = { size: number; layers: number; columns: number };
export type WebView = View & {
  lights?: Lamp[];
  resources: Asset[];
  budget: SceneBudget;
  atlas: AtlasInfo;
  bufferMiB: number;
  triangles: number;
  clusters: number;
};
export const limits: SceneBudget = { transfer: 40e6, unpacked: 230e6, gpu: 320 * 2 ** 20 };
export const memory = (vertices: number, clusters: number) =>
  2 + Math.ceil(Math.max((vertices * 32) / 0.74, (clusters * 768) / 0.26) / 2 ** 20);

export const fieldOfView = (aspect: number) => Math.min(80, Math.max(59, 85 - aspect * 16));

export function stillTime(hour: number) {
  return hour >= 6 && hour < 18 ? "day" : "night";
}
