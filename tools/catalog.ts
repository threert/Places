import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { checkRoutes, flightSpace } from "./space.ts";
import { saveSpace } from "../kit/space.ts";
import { level, type Ground } from "../kit/surface.ts";
import type { Catalog } from "../kit/place.ts";
import { approvals, inspect, lockedCatalog, releaseOf, sha, source, type Approval } from "./source.ts";

export function approved(roots: string[], pins: Approval[]) {
  approvals(pins);
  if (roots.length !== pins.length) {
    throw Error("Supply exactly one approved source per place");
  }
  const ids = new Set<string>();
  const submissions = roots.map((root) => {
    const item = inspect(root),
      { place } = item;
    const pin = pins.find((e) => e.id === place.id);
    if (!pin || ids.has(place.id)) throw Error("Unlisted or duplicate id " + place.id);
    ids.add(place.id);
    if (item.digest !== pin.digest) throw Error("Unapproved package " + place.id);
    return { ...item, pin };
  });
  return pins.map((pin) => submissions.find((s) => s.place.id === pin.id)!);
}

export function catalog(sources: ReturnType<typeof approved>, output?: string) {
  const entries = [];
  const objects = output && join(output, "objects");
  if (objects) mkdirSync(objects, { recursive: true });
  for (const s of sources) {
    let vertices = 0,
      triangles = 0,
      layers = 0,
      maxLayer = 0,
      size = 0,
      copies = 0,
      draws = 0;
    let ground: Ground | undefined;
    const covered = new Set<string>();
    const atlas: number[] = [];
    const navigation = flightSpace(s.place);
    const tracks = new Map<number, number>();
    const actors = new Map<number, number>();
    let dynamic = 0,
      animationBytes = 0,
      surveyWords = 0;
    for (const b of s.blocks) {
      const { bytes, packet } = source(s.root, b);
      if (objects) {
        const path = join(objects, b.sha256 + ".bin");
        if (!existsSync(path) || sha(readFileSync(path)) !== b.sha256) writeFileSync(path, bytes);
      }
      if (packet.kind === "mesh") {
        const m = packet.mesh;
        triangles += m.index.length / 3;
        vertices += m.position.length / 3;
        copies += m.copies.length / 10;
        if (m.track) {
          if (actors.has(m.track) && actors.get(m.track) !== m.copies.length / 10)
            throw Error("Inconsistent actor count");
          actors.set(m.track, m.copies.length / 10);
          dynamic += m.copies.length / 10;
        }
        draws += ((m.copies.length / 10) * m.index.length) / 3;
        if (draws > 250e6 || copies > 160000 || triangles > 15e6 || vertices > 18e6)
          throw Error("Place exceeds geometry budget");
        navigation.add(m);
        for (let j = 3; j < m.color.length; j += 4) maxLayer = Math.max(maxLayer, m.color[j]);
        for (const v of b.views) covered.add(v);
      } else if (packet.kind === "survey") {
        surveyWords += packet.rings.length;
        if (surveyWords > 300000) throw Error("Excessive context geometry");
      } else if (packet.kind === "track") {
        if (tracks.has(packet.track.id)) throw Error("Duplicate movement");
        tracks.set(packet.track.id, packet.track.count);
        animationBytes += packet.track.poses.byteLength;
      } else if (packet.kind === "atlas") {
        const t = packet.atlas;
        if (size && t.size !== size) throw Error("Mixed native texture sizes");
        size = t.size;
        for (let i = 0; i < t.layers; i++) atlas.push(t.first + i);
        layers += t.layers;
      } else if (ground) throw Error("Duplicate ground field");
      else ground = packet.ground;
    }
    if (actors.size !== tracks.size || dynamic > 5000 || animationBytes > 16 * 2 ** 20)
      throw Error("Invalid movement budget");
    for (const [id, n] of actors) if (tracks.get(id) !== n) throw Error("Missing movement samples");
    if (!ground || !triangles || !layers || maxLayer > layers || atlas.sort((a, b) => a - b).some((x, i) => x !== i))
      throw Error("Incomplete surface");
    if (
      vertices > 18e6 ||
      triangles > 15e6 ||
      copies > 160000 ||
      draws > 250e6 ||
      layers > 192 ||
      size * size * layers * 4 > 215e6
    )
      throw Error("Place exceeds player budget");
    for (const v of s.place.views) {
      const y = level(ground, v.eye[0], v.eye[2]);
      if (!covered.has(v.key) || y == null || Math.abs(y + 1.68 - v.eye[1]) > 1)
        throw Error("View outside prepared ground");
    }
    const paths = checkRoutes(s.place, navigation.grid);
    const field = saveSpace(navigation.grid),
      payload = gzipSync(field, { level: 6 });
    const block = { sha256: sha(payload), bytes: payload.length, raw: field.byteLength };
    if (objects) {
      writeFileSync(join(objects, block.sha256 + ".bin"), payload);
      console.log(s.place.id, "flight samples", paths, "navigation bytes", block.bytes);
    }
    const item = releaseOf(s, s.pin, vertices, triangles, block);
    entries.push(item);
    if (output) {
      const folder = join(output, "releases");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, item.digest + ".json"), JSON.stringify(item.release));
    }
  }
  const result: Catalog = { format: "catalog/1", entries };
  lockedCatalog(
    result,
    sources.map((s) => s.pin),
  );
  if (output) writeFileSync(join(output, "catalog.json"), JSON.stringify(result));
  return result;
}

export function pins() {
  return approvals(
    JSON.parse(readFileSync(process.env.PLACES_SOURCES || join(import.meta.dirname, "../sources.json"), "utf8")),
  );
}
if (import.meta.main) {
  const inputs = approved(process.argv.slice(2), pins());
  mkdirSync("out/code", { recursive: true });
  const result = catalog(inputs, "out/native");
  writeFileSync("out/code/catalog.json", JSON.stringify(result));
  console.log(result.entries.map(({ digest, release: r }) => [r.place.id, r.triangles, r.bytes, digest]));
}
