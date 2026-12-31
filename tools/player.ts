import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stagePreview } from "@threert/three/preview/build";
import { checkDirectory, lockedCatalog, sha } from "./source.ts";
import { pins } from "./catalog.ts";
import type { Catalog } from "../kit/place.ts";

type Index = { files: Record<string, { bytes: number; sha256: string }> };
const root = resolve(import.meta.dirname, "..");
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** All optional assets live beside the package on its own origin. Never put a
 * source object in the boot manifest, or copy an unreviewed file into a build. */
export function optional(catalog: Catalog, prepared: string, output: string) {
  const index: Index = read(join(output, "files.json"));
  const shell = new Set(["index.html", "game.js", "directory/index.json", "directory/covers.json"]);
  let shellBytes = 0;
  for (const [name, meta] of Object.entries(index.files)) {
    if (!shell.delete(name)) throw Error("Unexpected boot file " + name);
    const bytes = readFileSync(join(output, name));
    if (meta.bytes !== bytes.length || meta.sha256 !== sha(bytes)) throw Error("Invalid boot file " + name);
    shellBytes += bytes.length;
  }
  if (shell.size) throw Error("Player is missing boot files");
  checkDirectory(read(join(output, "directory/index.json")), catalog);
  const copied = new Set<string>();
  let contentBytes = 0,
    releases = 0;
  mkdirSync(join(output, "releases"), { recursive: true });
  mkdirSync(join(output, "objects"), { recursive: true });
  for (const { digest, release } of catalog.entries) {
    const data = JSON.stringify(release);
    if (sha(data) !== digest) throw Error("Invalid release digest");
    writeFileSync(join(output, "releases", digest + ".json"), data);
    releases += Buffer.byteLength(data);
    for (const { sha256, bytes } of [...release.blocks, release.navigation]) {
      if (copied.has(sha256)) continue;
      const path = join("objects", sha256 + ".bin"),
        file = join(prepared, path);
      const meta = lstatSync(file);
      if (!meta.isFile() || meta.size !== bytes) throw Error("Missing object " + sha256);
      const block = readFileSync(file);
      if (sha(block) !== sha256) throw Error("Corrupt object " + sha256);
      writeFileSync(join(output, path), block);
      contentBytes += bytes;
      copied.add(sha256);
    }
  }
  return { shellBytes, releaseBytes: releases, objects: copied.size, contentBytes };
}

export async function player(output = "out/player") {
  const engine = process.env.THREERT || resolve(realpathSync(join(root, "node_modules/@threert/three")), "../..");
  const catalog = lockedCatalog(read("out/code/catalog.json"), pins());
  execFileSync(process.execPath, ["tools/compiler.ts"], { cwd: root, stdio: "inherit" });
  await stagePreview(resolve(output), async (dir) => {
    execFileSync(process.execPath, [resolve(engine, "cli/threert.ts"), "package", "--project", root, "--out", dir], {
      cwd: root,
      stdio: "inherit",
    });
    console.log("Player files", optional(catalog, "out/native", dir));
  });
}
if (import.meta.main) await player();
