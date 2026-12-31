import * as T from "three/webgpu";
import { VirtualBatch, VirtualStore, type MeshRecord, type ReadRange } from "@threert/three/virtual";
import { type Preparation, type Work } from "@threert/three/preview";
import { preparePreviewSurface, type FrameSample } from "@threert/three/preview/render";
import type { View, Place } from "../kit/place.ts";
import type { Space } from "../kit/space.ts";
import type { Ground, Track } from "../kit/surface.ts";
import { memory, fieldOfView } from "../adapters/view.ts";
import { Motion } from "./motion.ts";
import { context } from "./context.ts";
import { actors, transform, type Moving } from "./tracks.ts";
import { materials } from "./surface.ts";

export type Piece = { record: MeshRecord; copies: Float32Array; read: ReadRange; release?: () => void };
export type District = {
  lights?: Place["lights"];
  ground: Ground;
  space?: Space;
  atlas: T.DataArrayTexture;
  meshes: Piece[];
  tracks: Map<number, Track>;
  surveys: Int16Array[];
  shapes?: Int16Array;
};
export type Size = { width: number; height: number; ratio: number };
const proxy = {
  position: new Float32Array(9),
  normal: new Float32Array(9),
  uv: new Float32Array(6),
  surf: new Uint8Array(12),
  paint: new Uint8Array(12),
  index: Uint32Array.from([0, 1, 2]),
};

export function configure(renderer: T.WebGPURenderer) {
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
}
export function sizeRenderer(
  renderer: T.WebGPURenderer,
  { width, height, ratio }: Size,
  camera?: T.PerspectiveCamera,
) {
  const scale = Math.min(ratio, Math.sqrt(2400000 / (width * height)));
  renderer.setPixelRatio(scale);
  renderer.setSize(width, height, false);
  if (camera) {
    camera.aspect = width / height;
    camera.fov = fieldOfView(camera.aspect);
    camera.updateProjectionMatrix();
  }
  return height * scale;
}

export const renderStages: Work[] = [
  { name: "Setting up the scene", weight: 5 },
  { name: "Loading graphics memory", weight: 11 },
  { name: "Preparing lighting", weight: 16 },
];
export function completeFrame({ pixels }: FrameSample) {
  let rangeMin = Infinity,
    rangeMax = -Infinity,
    visible = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const l = (pixels[i] * 3 + pixels[i + 1] * 6 + pixels[i + 2]) / 10;
    if (l > 4) visible++;
    rangeMin = Math.min(l, rangeMin);
    rangeMax = Math.max(l, rangeMax);
  }
  return visible > pixels.length / 40 && rangeMax - rangeMin > 14;
}

/** Web installs a fixed authored view. The player opens the entire local DAG,
 * retaining the highest authored cut. A smaller GPU can stream from local data. */
export async function openScene(
  renderer: T.WebGPURenderer,
  size: Size,
  view: View,
  district: District,
  native: Place["native"] | undefined,
  work: Preparation,
  signal: AbortSignal,
  check = completeFrame,
) {
  const { atlas, meshes, ground, tracks } = district;
  const previous = (renderer as any).drawingPipeline;
  const device: GPUDevice = (renderer.backend as any).device;
  const motion = new Motion(view, ground, native, district.space),
    { camera } = motion;
  const scene = new T.Scene(),
    lighting = materials(scene, atlas, !!native, district.lights);
  const batch = new VirtualBatch(lighting.surface, {
    instanced: { instanceTint: 3 },
    userData: { threeRTTraced: false },
    sizes: [8, 32, 128, 512, 1024, 2048, 4096, 8192],
  });
  const surround = context(scene, ground, view, district.surveys, district.shapes, native?.bounds);
  const light = (hour: number) => {
    lighting.light(hour);
    surround.light(hour);
  };
  const gate = new T.Mesh(
    new T.TorusGeometry(motion.ringRadius, Math.min(0.19, motion.ringRadius / 12), 10, 80),
    new T.MeshBasicMaterial({ color: 0xffcc55, toneMapped: false }),
  );
  gate.userData.threeRTMeshlets = false;
  gate.visible = false;
  if (native?.activities.includes("rings")) scene.add(gate);
  scene.add(batch);
  let store: VirtualStore | undefined,
    closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    (renderer as any).drawingPipeline = previous;
    batch.dispose();
    store?.dispose();
    lighting.dispose();
    surround.dispose();
    gate.geometry.dispose();
    gate.material.dispose();
    scene.clear();
    meshes.length = 0;
  };
  try {
    work.next();
    let vertices = 0,
      clusters = 0,
      triangles = 0;
    const rooms = new Map<number, number>();
    for (const { record, copies } of meshes) {
      const step = record.steps.at(-1)!;
      const n = batch.sizeFor(step.clusters);
      rooms.set(n, (rooms.get(n) ?? 0) + copies.length / 10);
      vertices += step.vertices;
      clusters += step.clusters;
      triangles += step.triangles;
    }
    batch.material.userData.threeRTRoom = (n: number) => rooms.get(n);
    const need = memory(vertices, clusters);
    const cap = Math.min(device.limits.maxBufferSize, device.limits.maxStorageBufferBindingSize);
    const resident = !native || (need < 950 && need * 0.74 * 2 ** 20 <= cap);
    const live = (store = new VirtualStore(renderer, {
      delivery: resident ? "resident" : "stream",
      memoryMiB: resident ? need : Math.min(840, Math.floor(cap / 2 ** 20 / 0.74)),
      pixelError: native ? 0.72 : 1,
      budgetMs: 6,
      inFlightMiB: 24,
      uploadMiB: 18,
    }));
    (renderer as any).drawingPipeline = live.pipeline;
    const moving = actors(batch, live, tracks);
    const m = new T.Matrix4(),
      scale = new T.Vector3();
    let num = 0;
    for (const { record, copies, read } of meshes) {
      const g = live.geometry(record, read, proxy);
      const anim = record.user as Moving | undefined;
      if (anim?.track) moving.add(g, copies, anim);
      else {
        const items = batch.copies(g);
        for (let i = 0; i < copies.length; i += 10) {
          transform(m, scale, copies, i);
          const slot = items.place(m.elements);
          if (slot < 0) throw Error("Cannot allocate placements");
          items.value(slot, "instanceTint", copies, i + 7);
        }
        live.add(items);
      }
      if (++num % 24 === 0) {
        work.report(num, meshes.length, "meshes");
        await work.yield();
      }
    }
    moving.step(0);
    let height = sizeRenderer(renderer, size, camera);
    const resize = (next: Size) => {
      height = sizeRenderer(renderer, next, camera);
    };
    light(view.hour);
    work.next();
    const deadline = performance.now() + 60000;
    for (;;) {
      signal.throwIfAborted();
      live.update(camera, height, 0);
      const { installed, total, complete } = live.preparation;
      const { stats } = live;
      if (resident) {
        work.report(installed, total, "bytes");
        if (complete) {
          if (stats.behind || stats.triangles !== triangles) throw Error("Incomplete scene");
          break;
        }
      } else {
        work.report(stats.resident, stats.meshes, "meshes");
        if (stats.resident === num && !stats.behind) break;
      }
      if (performance.now() > deadline) throw Error("This location needs more graphics memory");
      await work.yield(0);
    }
    if (resident) for (const mesh of meshes) mesh.release?.();
    meshes.length = 0;
    batch.update();
    const draw = () => {
      lighting.track(camera.position);
      renderer.render(scene, camera);
    };
    work.next();
    await preparePreviewSurface(renderer, draw, (i, n) => work.report(i, n, "pipelines"), {
      signal,
      check: { draw, accept: check },
    });
    async function present(progress: Preparation) {
      const previous = renderer.frameAutoUpdate;
      renderer.frameAutoUpdate = false;
      try {
        for (let i = 1; i <= 3; i++) {
          await progress.yield(0);
          renderer.updateFrame(1 / 30);
          draw();
          await device.queue.onSubmittedWorkDone();
          progress.report(i, 3, "frames");
        }
      } finally {
        renderer.frameAutoUpdate = previous;
      }
    }
    const frame = (dt: number) => {
      if (closed) return;
      motion.step(dt);
      moving.step(dt);
      if (!resident) live.update(camera, height, dt);
      if (!resident || tracks.size) batch.update();
      gate.visible = motion.mode === "rings" && motion.gate < motion.gates.length;
      if (gate.visible) {
        gate.position.copy(motion.gates[motion.gate]);
        gate.lookAt(camera.position);
      }
      draw();
    };
    return { motion, resize, draw, frame, present, dispose, light, stats: live.stats, resident, need };
  } catch (e) {
    dispose();
    throw e;
  }
}
export type Visit = Awaited<ReturnType<typeof openScene>>;
