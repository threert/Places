import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validatePreviews } from "@threert/three/preview/build";
import { limits, type WebView } from "../adapters/view.ts";
import { checkCloseups } from "./stills.ts";
import { pins } from "./catalog.ts";
import { lockedCatalog, sha } from "./source.ts";

export function listings() {
  const sources = pins();
  const catalog = lockedCatalog(JSON.parse(readFileSync("out/code/catalog.json", "utf8")), sources);
  return sources.map((pin) => {
    const root = join("out/webdata", pin.id);
    const raw = readFileSync(join(root, "selection.json"));
    const { digest, scenes } = JSON.parse(raw.toString()) as { digest: string; scenes: WebView[] };
    const item = catalog.entries.find((e) => e.release.place.id === pin.id);
    if (!item || digest !== pin.digest) throw Error("Stale preview for " + pin.id);
    const { place } = item.release;
    if (place.views.length !== scenes.length || place.views.some((v, i) => v.key !== scenes[i].key))
      throw Error("Mismatched views");
    validatePreviews(scenes, limits);
    const closeups = pin.closeups ?? [];
    checkCloseups(scenes, closeups);
    const revision = sha(JSON.stringify(["stills/2", sha(raw), closeups]));
    return { root, scenes, place, item, application: pin.application, revision, closeups };
  });
}
