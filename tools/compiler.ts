import "./worker.ts";
import { checkDirectory, lockedCatalog } from "./source.ts";
import { captures } from "./stills.ts";
import { pins } from "./catalog.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
// Only these pinned assets ship with the player. Updating the directory
// changes a data file. It does not invalidate the native renderer or game.js.
const { default: sharp } = await import("sharp");
const { readFileSync, existsSync, lstatSync, readdirSync } = await import("node:fs");
const index = resolve(root, "out/code/catalog.json");
const catalog = lockedCatalog(JSON.parse(readFileSync(index, "utf8")), pins());
const { entries } = catalog;
const directory: import("../kit/place.ts").Directory = {
  format: "directory/1",
  entries: entries.map(({ digest, release }) => ({
    digest,
    length: Buffer.byteLength(JSON.stringify(release)),
    release: { place: release.place, bytes: release.bytes },
  })),
};
checkDirectory(directory, catalog);
const folder = resolve(root, "app/directory");
mkdirSync(folder, { recursive: true });
if (
  !lstatSync(folder).isDirectory() ||
  readdirSync(folder).some(
    (file) => !["index.json", "covers.json"].includes(file) || !lstatSync(resolve(folder, file)).isFile(),
  )
) {
  throw Error("Expected only generated directory files in app/directory");
}
const images: Record<string, string> = {};
let total = 0;
for (const {
  release: { place },
} of entries) {
  const at = resolve(root, "out/captures", place.id, place.views[0].key);
  const path = resolve(at, "poster.png");
  if (existsSync(path) && total < 600000) {
    const raw = captures(at).read("poster");
    const card = await sharp(raw).resize(540, 264).jpeg({ quality: 68 }).toBuffer();
    if (total + card.length > 600000) continue;
    images[place.id] = "data:image/jpeg;base64," + card.toString("base64");
    total += card.length;
  }
}
writeFileSync(resolve(folder, "index.json"), JSON.stringify(directory));
writeFileSync(resolve(folder, "covers.json"), JSON.stringify(images));
