import type { MeshRecord } from "@threert/three/virtual";
import { binary, join } from "../kit/surface.ts";

export type BakedMesh = { record: MeshRecord; data: Uint8Array; copies: Float32Array };
export const recipe = "surface1-vg1-1";
/** Output is private to this version of the player, never accepted as author input. */
export function saveMesh({ record, data, copies }: BakedMesh) {
  const text = new TextEncoder().encode(JSON.stringify(record));
  const header = new Uint32Array([0x31475056, text.length, data.length, copies.length]);
  return join([binary(header), text, new Uint8Array((4 - (text.length % 4)) % 4), data, binary(copies)]);
}
export function openMesh(bytes: Uint8Array): BakedMesh | undefined {
  const [tag, json, size, n] = new Uint32Array(bytes.buffer, bytes.byteOffset, 4);
  if (tag !== 0x31475056) return;
  const at = 16 + Math.ceil(json / 4) * 4;
  if (at + size + 4 * n !== bytes.length || n % 10 || size % 4) throw Error("Damaged local mesh");
  const record = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + json))) as MeshRecord;
  if (record.bytes !== size) throw Error("Invalid virtual geometry");
  return {
    record,
    data: bytes.subarray(at, at + size),
    copies: new Float32Array(bytes.buffer, bytes.byteOffset + at + size, n),
  };
}
