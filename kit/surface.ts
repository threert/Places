/** Surface v1 source blocks are little-endian, untrusted and bounded. No native
 * vertex layout, virtual-geometry clusters or executable code cross this boundary.
 * The wire format is documented in docs/surface.md. */
export type Mesh = {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  color: Uint8Array;
  material: Uint8Array;
  index: Uint32Array;
  /** x, y, z, yaw (radians), scale x/y/z, linear tint r/g/b. */
  copies: Float32Array;
  /** A track places each local transform relative to a moving frame. */
  track?: number;
  /** Metres per radian about local Z, if rolling. */
  roll?: number;
};
export type Image = { size: number; first: number; layers: number; rgba: Uint8Array };
export type Ground = { x: number; z: number; step: number; width: number; height: number; levels: Float32Array };
/** Regular samples. Each frame has one x,y,z,yaw,distance tuple per actor. */
export type Track = { id: number; count: number; samples: number; interval: number; poses: Float32Array };
/** Consecutive outlines in local decimetres. Each starts with count, base, roof. */
export type Packet =
  | { kind: "survey"; rings: Int16Array }
  | { kind: "track"; track: Track }
  | { kind: "mesh"; mesh: Mesh }
  | { kind: "atlas"; atlas: Image }
  | { kind: "ground"; ground: Ground };
export const MAX_BLOCK = 8 << 20;
export const MAX_TRIANGLES = 24000;
const HEADER = 32,
  TAG = 0x31504653;
export function join(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}
export function binary(a: ArrayBufferView) {
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

export function encode(packet: Packet) {
  const head = new Uint32Array(8),
    floats = new Float32Array(head.buffer);
  head[0] = TAG;
  let data: ArrayBufferView[];
  if (packet.kind === "mesh") {
    const { position, normal, uv, color, material, index, copies } = packet.mesh;
    head.set([1, position.length / 3, index.length / 3, copies.length / 10, packet.mesh.track ?? 0], 1);
    floats[6] = packet.mesh.roll ?? 0;
    if (
      position.length % 3 ||
      index.length % 3 ||
      copies.length % 10 ||
      normal.length !== position.length ||
      uv.length !== head[2] * 2 ||
      color.length !== head[2] * 4 ||
      material.length !== color.length
    )
      throw Error("Mismatched mesh attributes");
    data = [position, normal, uv, color, material, index, copies];
  } else if (packet.kind === "survey") {
    head.set([5, packet.rings.length], 1);
    data = [packet.rings];
  } else if (packet.kind === "track") {
    const { id, count, samples, interval, poses } = packet.track;
    head.set([4, id, count, samples], 1);
    floats[5] = interval;
    data = [poses];
  } else if (packet.kind === "atlas") {
    const { size, first, layers, rgba } = packet.atlas;
    head.set([2, size, first, layers], 1);
    data = [rgba];
  } else {
    const { x, z, step, width, height, levels } = packet.ground;
    head.set([3, width, height], 1);
    floats.set([x, z, step], 4);
    data = [levels];
  }
  return join([head, ...data].map(binary));
}
function range(data: Float32Array, min: number, max: number) {
  for (let i = 0; i < data.length; i++)
    if (!(data[i] >= min && data[i] <= max)) throw Error("Out-of-range surface value");
}
export function decode(bytes: Uint8Array): Packet {
  if (bytes.byteLength < HEADER || bytes.byteLength > MAX_BLOCK || bytes.byteOffset & 3)
    throw Error("Invalid surface size");
  const { buffer, byteOffset: start, byteLength } = bytes;
  const [tag, type, a, b, c, d, e, f] = new Uint32Array(buffer, start, 8);
  if (tag !== TAG || f !== 0) throw Error("Unsupported surface header");
  let at = start + HEADER;
  const floats = (count: number) => {
    const value = new Float32Array(buffer, at, count);
    at += count * 4;
    return value;
  };
  const bytesOf = (count: number) => {
    const value = new Uint8Array(buffer, at, count);
    at += count;
    return value;
  };
  if (type === 1) {
    if (
      !a ||
      a > 3 * MAX_TRIANGLES ||
      !b ||
      b > MAX_TRIANGLES ||
      !c ||
      c > 30000 ||
      d > 128 ||
      (!d && e) ||
      byteLength !== HEADER + a * 40 + b * 12 + c * 40
    )
      throw Error("Invalid mesh size");
    const position = floats(a * 3),
      normal = floats(a * 3),
      uv = floats(a * 2),
      color = bytesOf(a * 4),
      material = bytesOf(a * 4);
    const index = new Uint32Array(buffer, at, b * 3);
    at += b * 12;
    const copies = floats(c * 10);
    range(position, -100000, 100000);
    range(normal, -1.01, 1.01);
    range(uv, -4, 4);
    range(copies, -100000, 100000);
    for (let i = 0; i < index.length; i++) if (index[i] >= a) throw Error("Invalid mesh index");
    for (let i = 0; i < copies.length; i += 10) {
      for (let j = 4; j < 7; j++)
        if (Math.abs(copies[i + j]) < 1e-6 || Math.abs(copies[i + j]) > 10000) throw Error("Invalid instance scale");
      for (let j = 7; j < 10; j++) if (copies[i + j] < 0 || copies[i + j] > 4) throw Error("Invalid instance tint");
    }
    const roll = new Float32Array(buffer, start + 24, 1)[0];
    if (!(Math.abs(roll) <= 100 && (roll === 0 || Math.abs(roll) >= 0.01))) throw Error("Invalid roll");
    return {
      kind: "mesh",
      mesh: { position, normal, uv, color, material, index, copies, ...(d ? { track: d, roll } : {}) },
    };
  }
  if (type === 5) {
    if (!a || a > 250000 || byteLength !== HEADER + a * 2 || b || c || d || e) throw Error("Invalid survey size");
    const rings = new Int16Array(buffer, start + HEADER, a);
    for (let j = 0; j < rings.length;) {
      const n = rings[j];
      if (n < 3 || n > 256 || j + 3 + n * 2 > rings.length || rings[j + 1] >= rings[j + 2])
        throw Error("Invalid building outline");
      j += 3 + n * 2;
    }
    return { kind: "survey", rings };
  }
  if (type === 4) {
    const interval = new Float32Array(buffer, start + 20, 1)[0];
    if (
      !a ||
      a > 128 ||
      !b ||
      b > 256 ||
      c < 2 ||
      c > 8192 ||
      !(interval >= 0.01 && interval <= 60) ||
      e ||
      byteLength !== HEADER + b * c * 20
    )
      throw Error("Invalid movement samples");
    const poses = floats(b * c * 5);
    range(poses, -100000, 100000);
    return { kind: "track", track: { id: a, count: b, samples: c, interval, poses } };
  }
  if (type === 2) {
    if (![128, 256, 512, 1024].includes(a) || !c || b + c > 255 || d || e || byteLength !== HEADER + a * a * c * 4)
      throw Error("Invalid texture array");
    return { kind: "atlas", atlas: { size: a, first: b, layers: c, rgba: bytesOf(a * a * c * 4) } };
  }
  if (type === 3) {
    if (a < 2 || b < 2 || a > 4096 || b > 4096 || byteLength !== HEADER + a * b * 4)
      throw Error("Invalid ground grid");
    const [x, z, step] = new Float32Array(buffer, start + 16, 3);
    if (!(Math.abs(x) <= 100000 && Math.abs(z) <= 100000 && step >= 0.01 && step <= 1000))
      throw Error("Invalid ground extent");
    const levels = floats(a * b);
    range(levels, -12000, 100000);
    return { kind: "ground", ground: { x, z, step, width: a, height: b, levels } };
  }
  throw Error("Unknown surface block");
}

export function level(g: Ground, x: number, z: number) {
  const i = Math.round((x - g.x) / g.step),
    j = Math.round((z - g.z) / g.step);
  if (i < 0 || j < 0 || i >= g.width || j >= g.height) return;
  const y = g.levels[i + j * g.width];
  if (y > -12000) return y;
}
