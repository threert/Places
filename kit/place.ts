// No renderer, host or package format dependency.
export type XYZ = [number, number, number];
export type Bounds = [number, number, number, number];
export type View = { key: string; title: string; bounds: Bounds; eye: XYZ; yaw: number; pitch: number; hour: number };
export type Activity = "fly" | "tour" | "rings";
/** Editable local lights. Positions are metres, color is sRGB and intensity is candela. */
export type Lamp = { position: XYZ; color: string; intensity: number; range: number };
export type Place = {
  format: "places/1";
  id: string;
  version: number;
  title: string;
  region: string;
  origin: { longitude: number; latitude: number; elevation: number; bearing: number };
  credits: { by: string; terms: string; url: string }[];
  source: "surface/1";
  lights?: Lamp[];
  views: View[];
  native: { bounds: Bounds; ceiling: number; activities: Activity[]; route: XYZ[] };
};
export type Block = { sha256: string; bytes: number; raw: number; views: string[] };
export type SurfaceIndex = { format: "surface/1"; blocks: Block[] };
export type Release = {
  format: "release/1";
  place: Place;
  repository: string;
  commit: string;
  blocks: Block[];
  bytes: number;
  vertices: number;
  triangles: number;
  navigation: { sha256: string; bytes: number; raw: number };
};
export type Entry = { digest: string; release: Release };
export type Catalog = { format: "catalog/1"; entries: Entry[] };
/** The small pinned directory is sufficient to browse before downloading a release. */
export type Listing = { digest: string; length: number; release: Pick<Release, "place" | "bytes"> };
export type Directory = { format: "directory/1"; entries: Listing[] };
export const localKey = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const isHash = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export const sharePath = (p: Place, view = p.views[0]) => "/p/" + p.id + "/" + view.key + "/";
export function selection<T extends Pick<Entry, "digest"> & { release: { place: Place } }>(
  catalog: { entries: T[] },
  entry?: string,
) {
  if (!entry) return;
  const [author, slug, key, more] = entry.split("/");
  if (!author || !slug || !key || more !== undefined) return;
  const item = catalog.entries.find((e) => e.release.place.id === author + "/" + slug);
  const view = item?.release.place.views.find((v) => v.key === key);
  if (item && view) return { item, view };
}

/** Semantic checks supplement the structural JSON Schema. */
export function geometry(p: Place) {
  const valid = ([a, b, c, d]: Bounds) => a < c && b < d;
  const { bounds, ceiling, activities, route } = p.native;
  const [a, b, c, d] = bounds;
  if (!valid(bounds) || !p.title.trim() || !p.region.trim() || !activities.includes("fly"))
    throw new Error("Invalid place extent or capabilities");
  if (activities.length > 1 && route.length < 4) throw new Error("A tour or ring course needs at least four points");
  for (const [i, [x, y, z]] of route.entries()) {
    const at = route[(i + 1) % route.length];
    if (x < a || x > c || z < b || z > d || y > ceiling || Math.hypot(x - at[0], y - at[1], z - at[2]) < 0.5)
      throw new Error("Invalid flight route");
  }
  const keys = new Set<string>();
  for (const view of p.views) {
    const [l, t, r, h] = view.bounds,
      [x, y, z] = view.eye;
    if (
      !view.title.trim() ||
      keys.has(view.key) ||
      !valid(view.bounds) ||
      l < a ||
      t < b ||
      r > c ||
      h > d ||
      x <= l ||
      x >= r ||
      z <= t ||
      z >= h ||
      y >= ceiling
    )
      throw new Error("Invalid view " + view.key);
    keys.add(view.key);
  }
  for (const credit of p.credits) {
    const url = new URL(credit.url);
    if (url.protocol !== "https:" || url.username || url.password || !credit.by.trim() || !credit.terms.trim())
      throw new Error("Invalid credit");
  }
  return p;
}
