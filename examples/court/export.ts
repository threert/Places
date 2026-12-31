/** Run in the author's workspace. Only the portable kit is used. */
import { producer, vertices } from "../../kit/author.ts";

export function court(output: string) {
  const source = producer(import.meta.dirname, output);
  const cube = vertices(24, 12);
  for (let face = 0; face < 6; face++) {
    const x = face % 3,
      y = (x + 1) % 3,
      z = (x + 2) % 3,
      sign = face < 3 ? 1 : -1;
    let k = 0;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const i = 4 * face + k++;
      cube.position[3 * i + x] = sign / 2;
      cube.position[3 * i + y] = sign * (u - 0.5);
      cube.position[3 * i + z] = v - 0.5;
      cube.normal[3 * i + x] = sign;
      cube.uv.set([u, v], 2 * i);
    }
    cube.index.set(
      [0, 1, 2, 0, 2, 3].map((i) => i + 4 * face),
      6 * face,
    );
  }
  function blocks(
    color: number[],
    build: (add: (x: number, y: number, z: number, w: number, h: number, d: number, angle?: number) => void) => void,
  ) {
    const copies: number[] = [];
    build((x, y, z, w, h, d, angle = 0) => copies.push(x, y, z, angle, w, h, d, 1, 1, 1));
    for (let i = 0; i < 24; i++) {
      cube.color.set([...color, 1], 4 * i);
      cube.material.set([182, 0, 0, 64], 4 * i);
    }
    source.mesh({ ...cube, copies: new Float32Array(copies) });
  }
  const rgba = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < 128 * 128; i++) {
    const c = 222 + ((i * 613) % 29);
    rgba.set([c, c, c, 255], i * 4);
  }
  source.add({ kind: "atlas", atlas: { first: 0, layers: 1, size: 128, rgba } });
  source.ground(0.5, () => 0);
  blocks([110, 138, 140], (add) => add(0, -0.31, 0, 130, 0.56, 130));
  blocks([204, 182, 140], (add) => {
    for (let x = -17; x <= 17; x++) for (let z = -17; z <= 17; z++) add(x * 1.4, -0.1, z * 1.4, 1.383, 0.2, 1.383);
  });
  blocks([222, 108, 55], (add) => {
    for (const side of [-1, 1]) {
      for (let z = -12; z < 7; z += 3) {
        add(side * 5, 2.43, z, 0.46, 4.86, 0.46);
        add(side * 5, 0.2, z, 0.7, 0.4, 0.7);
      }
      add(side * 5, 4.77, -3, 0.6, 0.5, 21);
      add(side * 9, 1.9, -5, 0.5, 3.8, 18);
    }
    for (let z = -13; z <= 7; z += 0.68) add(0, 5.2, z, 12, 0.4, 0.23);
  });
  blocks([248, 217, 148], (add) => {
    add(0, 3.5, -16, 28, 7, 0.6);
    for (let i = 0; i < 56; i++) {
      const a = (2 * Math.PI * i) / 56;
      add(Math.sin(a) * 2, 3 + Math.cos(a) * 2, -15.55, 0.25, 0.25, 0.4);
    }
  });
  blocks([16, 81, 86], (add) => {
    for (const side of [-1, 1])
      for (let z = -11; z < 10; z += 3) {
        add(side * 7, 1, z, 2, 2, 2, side * 0.31);
      }
  });
  source.finish();
}

if (import.meta.main) court(process.argv[2] || "out/example");
