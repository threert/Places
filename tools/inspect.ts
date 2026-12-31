/** Check data without modifying the platform's allowlist. */
import { inspect } from "./source.ts";
import { catalog } from "./catalog.ts";
const [folder, repository, commit] = process.argv.slice(2);
if (!folder || !repository || !commit) throw Error("Usage: node tools/inspect.ts FOLDER REPOSITORY COMMIT");
const input = inspect(folder);
const pin = { id: input.place.id, repository, commit, digest: input.digest };
const { entries } = catalog([{ ...input, pin }]);
const { blocks, triangles, bytes } = entries[0].release;
console.error(input.place.title, "·", blocks.length, "blocks ·", triangles, "triangles ·", bytes, "bytes");
console.log(JSON.stringify(pin, null, 2));
