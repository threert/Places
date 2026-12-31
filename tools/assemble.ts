import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import sharp from "sharp";
import { stagePreview, publishPreviews } from "@threert/three/preview/build";
import { home, page, type Listing } from "./pages.ts";
import { captures, stills } from "./stills.ts";
import { listings } from "./list.ts";
import { sha } from "./source.ts";
import { limits } from "../adapters/view.ts";

export async function assemble(output = "out/site") {
  const repo = process.env.PLACES_PLAYER || "threert/Places";
  if (!/^[\w-]+\/[\w.-]+$/.test(repo)) throw Error("Invalid player repository");
  const homepage = process.env.PLACES_ORIGIN;
  if (homepage && (!/^https:\/\/[a-z0-9.-]+\/?$/.test(homepage) || new URL(homepage).pathname !== "/"))
    throw Error("Expected an HTTPS site origin");
  const data = listings();
  await stagePreview(output, async (folder) => {
    const common = join(folder, "assets");
    mkdirSync(common, { recursive: true });
    const script = async (name: string, ext = "js") => {
      const result = await build({
        entryPoints: ["web/" + name + (ext === "css" ? ".css" : ".ts")],
        platform: "browser",
        format: "esm",
        bundle: true,
        write: false,
        minify: true,
        target: "es2022",
        legalComments: "inline",
      });
      const bytes = result.outputFiles[0].contents,
        file = name + "-" + sha(bytes).slice(0, 16) + "." + ext;
      writeFileSync(join(common, file), bytes);
      return "/assets/" + file;
    };
    const files = {
      gallery: await script("gallery"),
      css: await script("style", "css"),
      entry: await script("start"),
      worker: await script("worker"),
      repo,
      homepage,
    };
    const index: Listing[] = [];
    for (const { root, place, item, scenes, revision, application, closeups } of data) {
      const group = await publishPreviews({
        scenes,
        limit: limits,
        source: root,
        root: join(folder, "p", place.id),
        prefix: "/p/" + place.id + "/",
        async media(s) {
          const path = join("out/captures", place.id, s.key);
          const media = captures(path);
          if (media.revision !== revision) throw Error("Regenerate stale shots for " + place.id + "/" + s.key);
          const read = (name: string) => sharp(media.read(name));
          const poster = await read("poster").resize(1440).webp({ quality: 73 }).toBuffer();
          const thumb = await read("poster").resize(368, 220).webp({ quality: 72 }).toBuffer();
          const card = await read("poster").resize(1200, 630).jpeg({ quality: 84 }).toBuffer();
          const encode = (key: string) =>
            Promise.all(
              Array.from({ length: 6 }, (_, i) =>
                read(key + "-" + i)
                  .resize(896, 896)
                  .webp({ quality: 76 })
                  .toBuffer(),
              ),
            );
          const faces = await encode("start");
          const variants = [];
          for (const { key, pitch } of stills(s, closeups).slice(1)) {
            variants.push({ key, pitch, faces: await encode(key) });
          }
          console.log(
            place.id,
            s.key,
            "poster",
            poster.length,
            "panorama",
            faces.reduce((n, i) => n + i.length, 0),
            "live",
            s.budget.transfer,
          );
          return { poster, thumb, card, faces, variants };
        },
        page: (s, list) => page(files, item, s, list, application),
      });
      index.push({ place, scenes: group });
    }
    writeFileSync(
      join(folder, "mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#102328"/><path fill="#d9ff84" d="M24 5 44 40H4Z"/></svg>',
    );
    writeFileSync(join(folder, "index.html"), home(files, index));
  });
}
if (import.meta.main) await assemble();
