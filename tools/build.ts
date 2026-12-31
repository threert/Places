/** Build an approved set entirely offline. This command never clones, installs,
 * imports or runs code from a contributor repository. Inputs are data folders. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approved, catalog, pins } from "./catalog.ts";
import { webSelection } from "./preview.ts";
import { assemble } from "./assemble.ts";
import { player } from "./player.ts";

export async function build(paths: string[]) {
  const inputs = approved(paths, pins());
  console.log("Verifying submitted data");
  const data = catalog(inputs, "out/native");
  mkdirSync("out/code", { recursive: true });
  writeFileSync("out/code/catalog.json", JSON.stringify(data));
  for (const source of inputs) {
    console.log("Preparing web views for", source.place.id);
    await webSelection(source, join("out/webdata", source.place.id));
  }
  console.log("Capturing covers and panoramas");
  execFileSync(process.execPath, ["tools/shoot.ts"], { stdio: "inherit" });
  await player();
  await assemble();
  console.log("Local build complete. Browser files in out/site, player files in out/player.");
}
if (import.meta.main) await build(process.argv.slice(2));
