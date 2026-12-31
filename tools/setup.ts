// Resolve the same versions used to build the player. Nothing in a submitted
// place is ever installed or executed by the importer.
import { existsSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
const base = resolve(import.meta.dirname, "..");
const engine = resolve(process.argv[2] ?? process.env.THREERT ?? "../ThreeRT");
for (const dep of [
  "@threert/three",
  "three",
  "sharp",
  "typescript",
  "esbuild",
  "playwright-core",
  "@types",
  "@webgpu",
]) {
  const src = join(engine, "node_modules", dep),
    dest = join(base, "node_modules", dep);
  if (!existsSync(src)) throw Error("Missing " + src + ". Install ThreeRT's dependencies first.");
  mkdirSync(dirname(dest), { recursive: true });
  if (!existsSync(dest)) symlinkSync(realpathSync(src), dest, "junction");
  if (realpathSync(src) !== realpathSync(dest)) throw Error("Different dependency at " + dest);
}
await import("./worker.ts");
console.log("Player adapter ready");
