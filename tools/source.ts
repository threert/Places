import { Ajv } from "ajv";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { MAX_BLOCK, decode } from "../kit/surface.ts";
import {
  geometry,
  isHash,
  type Place,
  type Block,
  type Release,
  type SurfaceIndex,
  type Catalog,
  type Directory,
} from "../kit/place.ts";
import schema from "../schema/place.v1.json" with { type: "json" };

import indexSchema from "../schema/surface.v1.json" with { type: "json" };
import sourceSchema from "../schema/sources.v1.json" with { type: "json" };
import releaseSchema from "../schema/release.v1.json" with { type: "json" };
import catalogSchema from "../schema/catalog.v1.json" with { type: "json" };

import directorySchema from "../schema/directory.v1.json" with { type: "json" };

const ajv = new Ajv({ strict: true, ownProperties: true });
const validate = ajv.compile<Place>(schema);
const validateIndex = ajv.compile<SurfaceIndex>(indexSchema);
const validateApprovals = ajv.compile<Approval[]>(sourceSchema);
ajv.addSchema(releaseSchema);
const validateCatalog = ajv.compile<Catalog>(catalogSchema);
const validateDirectory = ajv.compile<Directory>(directorySchema);
export function checkDirectory(data: unknown, catalog: Catalog) {
  if (!validateDirectory(data) || data.entries.length !== catalog.entries.length) throw Error("Invalid directory");
  data.entries.forEach(({ digest, length, release }, i) => {
    const entry = catalog.entries[i];
    if (
      entry.digest !== digest ||
      length !== Buffer.byteLength(JSON.stringify(entry.release)) ||
      canonical(release.place) !== canonical(entry.release.place) ||
      release.bytes !== entry.release.bytes
    )
      throw Error("Mismatched directory");
  });
  return data;
}
export function declaration(value: unknown) {
  if (!validate(value)) throw Error("Invalid place: " + JSON.stringify(validate.errors));
  return geometry(value);
}
export const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
function file(path: string, max: number) {
  const s = lstatSync(path);
  if (!s.isFile() || s.size < 1 || s.size > max) throw Error("Unsafe or oversized input " + path);
  return readFileSync(path);
}
export type Approval = {
  id: string;
  repository: string;
  commit: string;
  digest: string;
  closeups?: { view: string; x: number; z: number; yaw: number; pitch: number }[];
  application?: { name: string; description: string };
};
/** Canonical UTF-8 JSON. The schemas admit only finite numbers and string keys.
 * A producer can choose its own indentation and key order. */
function canonical(item: unknown): string {
  if (Array.isArray(item)) return "[" + item.map(canonical).join(",") + "]";
  if (item && typeof item === "object") {
    const row = item as Record<string, unknown>;
    return (
      "{" +
      Object.keys(row)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical(row[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(item);
}
export function fingerprint(place: Place, blocks: Block[]) {
  return sha(sha(canonical(place)) + ":" + sha(canonical({ format: place.source, blocks })));
}

export function approvals(data: unknown) {
  if (!validateApprovals(data) || new Set(data.map((x) => x.id)).size !== data.length)
    throw Error("Invalid or duplicate source approval");
  for (const pin of data) {
    const url = new URL(pin.repository);
    if (pin.application && url.hostname !== "github.com") throw Error("Unsupported companion project host");
    if (url.href !== pin.repository || url.hostname.includes("..")) throw Error("Invalid source repository");
  }
  return data;
}

function resources(place: Place, blocks: Block[]) {
  let bytes = 0,
    unpacked = 0;
  const seen = new Set<string>(),
    keys = new Set(place.views.map((v) => v.key));
  for (const b of blocks) {
    if (seen.has(b.sha256) || b.views.some((k) => !keys.has(k))) throw Error("Invalid surface resource");
    seen.add(b.sha256);
    bytes += b.bytes;
    unpacked += b.raw;
  }
  if (bytes > 768 * 2 ** 20 || unpacked > 2 ** 31) throw Error("Source exceeds the publisher's budget");
  return bytes;
}

export function inspect(folder: string, approval?: Approval) {
  const root = resolve(folder);
  if (!lstatSync(root).isDirectory() || !lstatSync(join(root, "objects")).isDirectory())
    throw Error("Expected a data directory");
  const place = declaration(JSON.parse(file(join(root, "place.json"), 128 << 10).toString()));
  const index: unknown = JSON.parse(file(join(root, "surface.json"), 1 << 20).toString());
  if (!validateIndex(index) || index.format !== place.source) throw Error("Invalid surface index");
  const bytes = resources(place, index.blocks);
  const digest = fingerprint(place, index.blocks);
  if (approval) {
    approvals([approval]);
    if (approval.id !== place.id || approval.digest !== digest) throw Error("Unapproved package " + place.id);
  }
  return { root, place, digest, blocks: index.blocks, bytes };
}

/** Check lockfile provenance again before reading any generated paths. */
export function lockedCatalog(value: unknown, pins: Approval[]) {
  approvals(pins);
  if (!validateCatalog(value) || value.entries.length !== pins.length) throw Error("Invalid catalog");
  const seen = new Set<string>();
  for (const { release: r, digest } of value.entries) {
    const p = geometry(r.place),
      pin = pins.find((it) => it.id === p.id);
    if (
      !pin ||
      seen.has(p.id) ||
      pin.commit !== r.commit ||
      pin.repository !== r.repository ||
      resources(p, r.blocks) + r.navigation.bytes !== r.bytes ||
      fingerprint(p, r.blocks) !== pin.digest ||
      sha(JSON.stringify(r)) !== digest
    )
      throw Error("Invalid or stale release for " + p.id);
    seen.add(p.id);
  }
  return value;
}
export function source(root: string, block: Block) {
  if (!isHash(block.sha256)) throw Error("Invalid object address");
  const bytes = file(join(root, "objects", block.sha256 + ".bin"), MAX_BLOCK);
  if (bytes.length !== block.bytes || sha(bytes) !== block.sha256) throw Error("Corrupt source object");
  const raw = gunzipSync(bytes, { maxOutputLength: block.raw });
  if (raw.length !== block.raw) throw Error("Invalid decoded length");
  return { bytes, packet: decode(raw) };
}
export type Submission = ReturnType<typeof inspect>;
export function releaseOf(
  s: Submission,
  approval: Approval,
  vertices: number,
  triangles: number,
  navigation: Release["navigation"],
) {
  const release: Release = {
    format: "release/1",
    place: s.place,
    repository: approval.repository,
    commit: approval.commit,
    blocks: s.blocks,
    navigation,
    bytes: s.bytes + navigation.bytes,
    vertices,
    triangles,
  };
  return { digest: sha(JSON.stringify(release)), release };
}
