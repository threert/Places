import { existsSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { parentPort } from "node:worker_threads";
import { compile, saveMesh } from "../adapters/bake.ts";
import { source } from "./source.ts";
import type { Block } from "../kit/place.ts";
parentPort!.on("message", async (job: { root: string; block: Block; cache: string }) => {
  const { root, block, cache } = job;
  try {
    const path = join(cache, block.sha256 + ".bin");
    if (!existsSync(path)) {
      const { packet } = source(root, block);
      if (packet.kind === "mesh") {
        const baked = saveMesh(await compile(packet.mesh));
        if (baked.byteLength > 16 * 2 ** 20) throw Error("Split this mesh into smaller source blocks");
        const tmp = path + "." + process.pid + ".tmp";
        writeFileSync(tmp, baked);
        renameSync(tmp, path);
      }
    }
    parentPort!.postMessage(null);
  } catch (e) {
    parentPort!.postMessage(String(e));
  }
});
