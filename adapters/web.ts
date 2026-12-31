import * as T from "three/webgpu";
import { preparePreview, readBundle, type Reporter } from "@threert/three/preview";
import { unpackSlice } from "@threert/three/virtual/slice";
import { decode, type Track } from "../kit/surface.ts";
import { limits, type WebView, type AtlasInfo, type SliceSet } from "./view.ts";
import { configure, openScene, renderStages, sizeRenderer, type Size, type Visit, type Piece } from "../app/scene.ts";

export type Request = { base: string; view: WebView; size: Size };

async function atlas(image: Uint8Array, spec: AtlasInfo) {
  const { size, columns, layers } = spec;
  const w = columns * size,
    h = Math.ceil(layers / columns) * size;
  const bitmap = await createImageBitmap(new Blob([image as Uint8Array<ArrayBuffer>], { type: "image/webp" }));
  const canvas = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(w, h) : document.createElement("canvas");
  try {
    if (w !== bitmap.width || h !== bitmap.height) throw Error("Invalid material sheet");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    if (!ctx) throw Error("Canvas unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const data = new Uint8Array(size * size * layers * 4);
    for (let i = 0; i < layers; i++) {
      const x = (i % columns) * size,
        y = Math.floor(i / columns) * size;
      data.set(ctx.getImageData(x, y, size, size).data, size * size * i * 4);
    }
    return new T.DataArrayTexture(data, size, size, layers);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

function once(data: Uint8Array | undefined) {
  return (at: number, length: number) => {
    if (!data || at !== 0 || length !== data.length) throw Error("Invalid web view");
    const raw = data;
    data = undefined;
    return raw;
  };
}

export async function load(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  request: Request,
  report: Reporter,
  fail: (e: Error) => void,
  signal: AbortSignal,
) {
  const { base, view, size } = request;
  let renderer: T.WebGPURenderer | undefined,
    visit: Visit | undefined,
    failure: Error | undefined,
    disposed = false;
  const lost = (message: string) => {
    if (signal.aborted || failure || disposed) return;
    failure = new Error(message);
    fail(failure);
  };
  const close = () => {
    if (disposed) return;
    disposed = true;
    visit?.dispose();
    renderer?.dispose();
  };
  try {
    const chosen = await preparePreview<Visit>(
      base,
      view,
      { limit: limits, transfer: { concurrency: 3 } },
      {
        async check() {
          const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
          if (!adapter) throw Error("WebGPU unavailable");
          const l = adapter.limits;
          if (
            Math.min(l.maxBufferSize, l.maxStorageBufferBindingSize) < view.bufferMiB * 0.74 * 2 ** 20 ||
            l.maxTextureArrayLayers < view.atlas.layers
          )
            throw Error("Insufficient graphics memory");
          const requiredLimits = Object.fromEntries(
            [
              "maxBufferSize",
              "maxStorageBufferBindingSize",
              "maxStorageBuffersPerShaderStage",
              "maxSampledTexturesPerShaderStage",
              "maxColorAttachmentBytesPerSample",
              "maxTextureArrayLayers",
            ]
              .map((k) => [k, (l as any)[k]])
              .filter(([, v]) => v != null),
          );
          renderer = new T.WebGPURenderer({
            canvas,
            requiredLimits,
            powerPreference: "high-performance",
            antialias: false,
          } as any);
          sizeRenderer(renderer, size);
          await renderer.init();
          const device: GPUDevice = (renderer.backend as any).device;
          if (!device) throw Error("WebGPU unavailable");
          device.addEventListener("uncapturederror", (e) => lost(e.error.message));
          void device.lost.then((i) => {
            if (i.reason !== "destroyed") lost(i.message || "Device lost");
          });
          configure(renderer);
        },
        stages: [{ name: "Reading materials", weight: 4 }, { name: "Building the view", weight: 8 }, ...renderStages],
        async prepare(files, work) {
          work.next();
          const maps = await atlas(files[0], view.atlas);
          const field = decode(files[1]);
          if (field.kind !== "ground") throw Error("Missing ground data");
          work.next();
          const { meta, get } = readBundle<SliceSet>(files[2]);
          const tracks = new Map<number, Track>();
          for (const id of meta.tracks) {
            const data = decode(get("a" + id));
            if (data.kind !== "track" || data.track.id !== id) throw Error("Missing motion data");
            tracks.set(id, data.track);
          }
          const surveys: Int16Array[] = [];
          for (let i = 0; i < meta.sketches; i++) {
            const item = decode(get("s" + i));
            if (item.kind !== "survey") throw Error("Invalid survey data");
            surveys.push(item.rings);
          }
          const meshes: Piece[] = [];
          let triangles = 0;
          for (const [i, record] of meta.records.entries()) {
            const data = unpackSlice({ record, data: get("g" + i) }),
              raw = get("p" + i);
            const copies = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
            if (!copies.length || copies.length % 10) throw Error("Missing placements");
            triangles += record.steps[0].triangles;
            meshes.push({ record, read: once(data), copies });
            if (i % 8 === 0) {
              work.report(i + 1, meta.records.length, "meshes");
              await work.yield();
            }
          }
          if (triangles !== view.triangles) throw Error("Missing geometry");
          const context = get("backdrop");
          const shapes = new Int16Array(context.buffer, context.byteOffset, context.length / 2);
          visit = await openScene(
            renderer!,
            size,
            view,
            { meshes, tracks, surveys, shapes, lights: view.lights, atlas: maps, ground: field.ground },
            undefined,
            work,
            signal,
          );
          return visit;
        },
        async present(scene, work) {
          await scene.present(work);
          if (failure) throw failure;
        },
      },
      report,
      signal,
    );
    return { visit: chosen, close };
  } catch (e) {
    close();
    throw e;
  }
}
