// Local compiler. Source geometry contains no executable instructions.
import { buildVirtualMesh, ready } from "@threert/three/virtual/build";
import { decode, join, MAX_BLOCK, type Mesh } from "../kit/surface.ts";
import { readSpace } from "../kit/space.ts";
import { saveMesh, type BakedMesh } from "./packed.ts";
export * from "./packed.ts";

export async function compile(mesh: Mesh): Promise<BakedMesh> {
  await ready;
  const { color, material, normal, position, uv, index, copies } = mesh;
  const result = buildVirtualMesh({ position, normal, uv, index, surf: color, paint: material }, { name: "surface" });
  if (mesh.track) result.record.user = { track: mesh.track, roll: mesh.roll };
  return { record: result.record, data: result.bytes, copies };
}

export async function inflate(input: Uint8Array, max = MAX_BLOCK) {
  const stream = new Blob([input as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > max) throw Error("Oversized source block");
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  return join(chunks);
}
export async function bake(input: Uint8Array) {
  const raw = await inflate(input);
  if (readSpace(raw)) return raw;
  const packet = decode(raw);
  return packet.kind === "mesh" ? saveMesh(await compile(packet.mesh)) : raw;
}
