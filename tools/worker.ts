// Generated before type checking and before every player build. No catalog
// or submitted content is needed to compile the portable baking worker.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const root = resolve(import.meta.dirname, "..");
const r = await build({
  absWorkingDir: root,
  write: false,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  minify: true,
  entryPoints: ["adapters/compiler-worker.ts"],
});
mkdirSync(resolve(root, "out/code"), { recursive: true });
writeFileSync(
  resolve(root, "out/code/compiler.ts"),
  "export default " + JSON.stringify(r.outputFiles[0].text) + ";\n",
);
