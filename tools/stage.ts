import { cpSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stagePreview } from "@threert/three/preview/build";
import { assemble } from "./assemble.ts";
import { player } from "./player.ts";

// Produce a single static release. The gallery and the native package come
// from the same reviewed directory. Do not copy the compiler or author data.
const manifest = JSON.parse(readFileSync("threert.json", "utf8"));
const origin = new URL(manifest.web);
const pkg = new URL(manifest.package);
if (origin.protocol !== "https:" || origin.href !== origin.origin + "/" ||
    pkg.origin !== origin.origin || !/^\/player\/v\d+\/$/.test(pkg.pathname) || pkg.href !== origin.origin + pkg.pathname)
  throw new Error("Expected an HTTPS origin and a same-origin /player/vN/ package");
process.env.PLACES_ORIGIN = origin.origin;
await assemble();
await player();
await stagePreview(resolve("out/public"), async (dir) => {
  cpSync("out/site", dir, { recursive: true });
  cpSync("out/player", join(dir, pkg.pathname), { recursive: true });
});
console.log("Staged", origin.href, "and", pkg.href, "in out/public");
