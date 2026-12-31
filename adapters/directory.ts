import { isHash, type Directory, type Listing, type Place, type Release } from "../kit/place.ts";

async function data(origin: string, path: string, signal?: AbortSignal) {
  const response = await fetch(new URL(path, origin).href, { signal });
  if (!response.ok) throw Error("Could not load the place directory (" + response.status + ")");
  return response;
}

/** These two small files are part of the installed shell, verified by its
 * package index. Opening an installed place uses neither network nor author data. */
export async function loadDirectory(origin: string) {
  const directory = (await (await data(origin, "directory/index.json")).json()) as Directory;
  if (
    directory?.format !== "directory/1" ||
    !directory.entries?.length ||
    !directory.entries.every((r) => isHash(r.digest) && r.length > 0 && r.length <= 2 ** 21)
  )
    throw Error("Invalid place directory");
  const covers = (await (await data(origin, "directory/covers.json")).json()) as Record<string, string>;
  return { directory, covers };
}

/** Only the selected release is requested. Verify the entire file against
 * the digest in the trusted shell before interpreting any fields. */
export async function downloadRelease(origin: string, item: Listing, signal?: AbortSignal) {
  if (!isHash(item.digest)) throw Error("Invalid release key");
  const response = await data(origin, "releases/" + item.digest + ".json", signal);
  const body = await response.arrayBuffer();
  if (body.byteLength !== item.length) throw Error("Incomplete release");
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  if (Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("") !== item.digest)
    throw Error("Release verification failed");
  const release: Release = JSON.parse(new TextDecoder().decode(body));
  if (
    release.format !== "release/1" ||
    release.place.id !== item.release.place.id ||
    release.place.version !== item.release.place.version ||
    release.bytes !== item.release.bytes
  )
    throw Error("Mismatched release");
  return release;
}

/** An entry may name a stop introduced after the currently installed pack.
 * Preserve that choice across cancellation and only open it after the update. */
export function newStop(installed: Place | undefined, entry: Listing | undefined, requested: string | undefined) {
  const latest = entry?.release.place;
  if (
    !installed ||
    !latest ||
    !requested ||
    installed.id !== latest.id ||
    installed.version >= latest.version ||
    installed.views.some((v) => v.key === requested)
  )
    return;
  return latest.views.find((v) => v.key === requested);
}
