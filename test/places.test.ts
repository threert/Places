import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { court } from "../examples/court/export.ts";
import { selection, sharePath, type Directory, type Place } from "../kit/place.ts";
import { decode, encode } from "../kit/surface.ts";
import { vertices } from "../kit/author.ts";
import {
  approvals,
  checkDirectory,
  declaration,
  inspect,
  lockedCatalog,
  sha,
  source,
  type Approval,
} from "../tools/source.ts";
import { captures, checkCloseups, stills } from "../tools/stills.ts";
import { catalog, approved } from "../tools/catalog.ts";
import { optional } from "../tools/player.ts";
import { bytes } from "../adapters/display.ts";
import { downloadRelease, loadDirectory, newStop } from "../adapters/directory.ts";
import { bake } from "../adapters/bake.ts";
import { openMesh } from "../adapters/packed.ts";
import { server } from "../tools/serve.ts";
import { mkdirSync } from "node:fs";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const write = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data));
function folder(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "places-test-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}
function submission(root: string, id = "atelier/court") {
  court(root);
  const file = join(root, "place.json");
  const place: Place = read(file);
  place.id = id;
  write(file, place);
  const { digest } = inspect(root);
  const pin: Approval = { id, repository: "https://example.org/" + id, commit: "a".repeat(40), digest };
  return { root, pin, place };
}

test("two authors can reuse a name and the same data from different repositories", (t) => {
  const base = folder(t);
  const a = submission(join(base, "one")),
    b = submission(join(base, "two"), "garden/court");
  const pins = [a.pin, b.pin],
    out = join(base, "native");
  writeFileSync(join(a.root, "run.js"), "throw Error('must not run')");
  writeFileSync(join(a.root, "objects", "extra"), "not referenced");
  const inputs = approved([b.root, a.root], pins);
  const result = catalog(inputs, out);
  assert.equal(lockedCatalog(result, pins), result);
  const [first, second] = result.entries;
  assert.equal(first.release.place.id, a.place.id);
  assert.equal(second.release.place.id, b.place.id);
  assert.deepEqual(first.release.blocks, second.release.blocks);
  assert.notEqual(first.digest, second.digest);
  assert.equal(readdirSync(join(out, "objects")).length, first.release.blocks.length + 1);
  assert(!existsSync(join(out, "run.js")));
  assert(!existsSync(join(out, "objects", "extra")));
  assert.equal(sharePath(a.place), "/p/atelier/court/arcade/");
  assert.equal(selection(result, "garden/court/arcade")?.item, second);
  for (const key of [
    undefined,
    "",
    "atelier",
    "atelier/court/..",
    "atelier/court/arcade?x",
    "atelier/court/arcade/",
    "nobody/court/arcade",
  ]) {
    assert.equal(selection(result, key), undefined);
  }
  assert.throws(() => approved([a.root], pins));
  assert.throws(() => approved([a.root, a.root], pins));
  assert.throws(() => approved([b.root], [a.pin]));
  assert.throws(() => approved([a.root], [{ ...a.pin, digest: "f".repeat(64) }]));
  assert.throws(() => approved([a.root, a.root], [a.pin, a.pin]));
});

test("a submission fingerprint is invariant to formatting but binds the spatial and version data", (t) => {
  const { root, pin, place } = submission(folder(t));
  const path = join(root, "place.json");
  writeFileSync(path, JSON.stringify(Object.fromEntries(Object.entries(place).reverse()), null, 4));
  assert.equal(inspect(root, pin).digest, pin.digest);
  for (const change of [{ version: 2 }, { title: "New name" }, { origin: { ...place.origin, latitude: 30 } }]) {
    write(path, { ...place, ...change });
    assert.throws(() => inspect(root, pin), /Unapproved/);
  }
  for (const change of [
    { id: "../pack" },
    { id: "other/person", script: "code" },
    { repository: "http://example.org/one/two" },
    { repository: "https://a..b/one/two" },
    { commit: "main" },
    { digest: "f00" },
  ])
    assert.throws(() => approvals([{ ...pin, ...change }]));
});

test("the schema rejects scripts, unsafe paths and inconsistent camera or credit data", (t) => {
  const { place: p } = submission(folder(t));
  const one = p.views[0];
  for (const change of [
    { format: "places/2" },
    { source: "../folder" },
    { package: "http://invalid" },
    { title: "   " },
    { id: "a/b/c" },
    { id: "a/.." },
    { id: "file://host" },
    { id: "a/%41" },
    { version: 0 },
    { origin: { ...p.origin, longitude: 181 } },
    { views: [one, one] },
    { credits: [{ ...p.credits[0], url: "javascript:run()" }] },
    { views: [{ ...one, key: "assets" }] },
    { views: [{ ...one, script: "run()" }] },
    { views: [{ ...one, eye: [12, 1, 0] }] },
    { views: [{ ...one, bounds: [-50, -50, 50, 50] }] },
    { native: { ...p.native, route: [] } },
    {
      native: {
        ...p.native,
        route: [
          [0, 5, 2],
          [0, 5, 2],
          [0, 7, 3],
          [0, 1, 0],
        ],
      },
    },
    { native: { ...p.native, activities: ["tour"] } },
    { native: { ...p.native, ceiling: 1 } },
  ])
    assert.throws(() => declaration({ ...p, ...change }), JSON.stringify(change));
});

test("source objects are bounded, verified before decompression and never followed through symlinks", (t) => {
  const { root } = submission(folder(t)),
    index = join(root, "surface.json");
  const meta = read(index),
    b = meta.blocks[0],
    path = join(root, "objects", b.sha256 + ".bin");
  assert.ok(source(root, b).packet);
  for (const change of [
    { script: "file" },
    { sha256: "../a" },
    { views: ["missing"] },
    { bytes: 2 ** 24 },
    { raw: 2 ** 24 },
  ]) {
    write(index, { ...meta, blocks: [{ ...b, ...change }, ...meta.blocks.slice(1)] });
    assert.throws(() => inspect(root));
  }
  write(index, { ...meta, blocks: [...meta.blocks, b] });
  assert.throws(() => inspect(root));
  assert.throws(() => source(root, { ...b, raw: 48 }));
  const data = readFileSync(path);
  data[11] ^= 1;
  writeFileSync(path, data);
  assert.throws(() => source(root, b), /Corrupt/);
  rmSync(path);
  symlinkSync(index, path);
  assert.throws(() => source(root, b), /Unsafe/);
});

test("a release digest alone cannot authorize a modified place", (t) => {
  const { root, pin } = submission(folder(t));
  const data = catalog(approved([root], [pin]));
  const edited = structuredClone(data);
  edited.entries[0].release.place.version++;
  edited.entries[0].digest = sha(JSON.stringify(edited.entries[0].release));
  assert.throws(() => lockedCatalog(edited, [pin]));
  assert.throws(() => lockedCatalog({ ...data, entries: [] }, [pin]));
  const duplicate = structuredClone(data);
  duplicate.entries[0].release.blocks.push(duplicate.entries[0].release.blocks[0]);
  assert.throws(() => lockedCatalog(duplicate, [pin]));
});

test("the optional package is omitted at boot and checked against the directory on demand", async (t) => {
  const tmp = folder(t),
    { root, pin } = submission(join(tmp, "data"));
  const native = join(tmp, "native"),
    shell = join(tmp, "player");
  const cat = catalog(approved([root], [pin]), native),
    entry = cat.entries[0];
  const { place, bytes } = entry.release;
  const directory: Directory = {
    format: "directory/1",
    entries: [
      { digest: entry.digest, release: { place, bytes }, length: Buffer.byteLength(JSON.stringify(entry.release)) },
    ],
  };
  checkDirectory(directory, cat);
  const wrong = structuredClone(directory);
  wrong.entries[0].length++;
  assert.throws(() => checkDirectory(wrong, cat));
  mkdirSync(join(shell, "directory"), { recursive: true });
  const files: Record<string, { bytes: number; sha256: string }> = {};
  function pinFile(file: string, body: string) {
    writeFileSync(join(shell, file), body);
    files[file] = { bytes: Buffer.byteLength(body), sha256: sha(body) };
  }
  pinFile("index.html", "html");
  pinFile("game.js", "code");
  pinFile("directory/covers.json", "{}");
  pinFile("directory/index.json", JSON.stringify(directory));
  write(join(shell, "files.json"), { files });
  const output = optional(cat, native, shell);
  assert.equal(output.contentBytes, bytes);
  assert.equal(Object.keys(files).length, 4);
  const paths: string[] = [];
  const srv = createServer((req, res) => {
    const file = req.url!.slice(1);
    paths.push(file);
    res.end(readFileSync(join(shell, file)));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const origin = "http://127.0.0.1:" + (srv.address() as { port: number }).port + "/";
  const pinned = await loadDirectory(origin);
  assert.deepEqual(pinned.directory, directory);
  assert.deepEqual(paths, ["directory/index.json", "directory/covers.json"]);
  const release = await downloadRelease(origin, pinned.directory.entries[0]);
  assert.deepEqual(release, entry.release);
  const path = join(shell, "releases", entry.digest + ".json");
  const bad = readFileSync(path);
  bad[7] ^= 1;
  writeFileSync(path, bad);
  await assert.rejects(downloadRelease(origin, directory.entries[0]), /verification/);
  writeFileSync(path, bad.slice(1));
  await assert.rejects(downloadRelease(origin, directory.entries[0]), /Incomplete/);
  assert(!paths.some((p) => p.startsWith("objects/")));
  files["assets/large.bin"] = { bytes: 1, sha256: "x" };
  write(join(shell, "files.json"), { files });
  assert.throws(() => optional(cat, native, shell), /Unexpected boot/);
});

test("private or remote files cannot be served by the local website", async (t) => {
  const tmp = folder(t),
    root = join(tmp, "public");
  mkdirSync(root);
  writeFileSync(join(root, "index.html"), "start");
  writeFileSync(join(tmp, "private.js"), "private");
  symlinkSync(join(tmp, "private.js"), join(root, "public.js"));
  writeFileSync(join(root, "private.bin"), "private");
  const srv = server(root);
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => {
    srv.closeAllConnections();
    srv.close();
  });
  const origin = "http://127.0.0.1:" + (srv.address() as { port: number }).port;
  assert.equal(await (await fetch(origin)).text(), "start");
  for (const path of ["/private.bin", "/private.js", "/public.js", "/%2fprivate.js"])
    assert(!(await fetch(origin + path)).ok);
  assert(!(await fetch(origin, { method: "PUT" })).ok);
});

test("the portable mesh format round trips, rejects corrupt geometry and compiles locally", async () => {
  const m = vertices(3, 1);
  m.position.set([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  m.normal.set([0, 1, 0, 0, 1, 0, 0, 1, 0]);
  m.index.set([0, 2, 1]);
  const data = encode({ kind: "mesh", mesh: m });
  assert.deepEqual(decode(data), { kind: "mesh", mesh: m });
  assert.throws(() => decode(data.slice(1)));
  const baked = openMesh(await bake(gzipSync(data)));
  assert.equal(baked?.record.steps.at(-1)?.triangles, 1);
  m.index[2] = 3;
  assert.throws(() => decode(encode({ kind: "mesh", mesh: m })));
  m.index[2] = 1;
  m.position[0] = NaN;
  assert.throws(() => decode(encode({ kind: "mesh", mesh: m })));
  await assert.rejects(bake(gzipSync(new Uint8Array(5))));
});

test("a shared stop added in an update is not silently replaced by the previous default", (t) => {
  const a = submission(folder(t));
  const { place } = inspect(a.root);
  const next = { ...place.views[0], key: "new-stop" };
  const latest = { ...place, version: place.version + 1, views: [...place.views, next] };
  const listing = { digest: a.pin.digest, length: 500, release: { place: latest, bytes: 800 } };
  assert.equal(newStop(place, listing, next.key), next);
  assert.equal(newStop(place, listing, place.views[0].key), undefined);
  assert.equal(newStop(latest, listing, next.key), undefined);
  assert.equal(newStop(place, undefined, next.key), undefined);
  assert.equal(bytes(7516), "7.5 KB");
  assert.equal(bytes(0), "0 B");
});

test("the publisher can add a close-up and switch time without changing the native declaration", (t) => {
  const { place, pin } = submission(join(folder(t), "extra"));
  const scene = place.views[0];
  const near = { view: scene.key, x: scene.eye[0], z: scene.eye[2], yaw: 33, pitch: 7 };
  const source = { ...pin, closeups: [near] };
  approvals([source]);
  const before = JSON.stringify(place);
  checkCloseups(place.views, [near]);
  assert.deepEqual(
    stills({ ...scene, hour: 12 }, []).map((s) => s.key),
    ["start", "night"],
  );
  assert.deepEqual(
    stills({ ...scene, hour: 4 }, [near]).map((s) => s.key),
    ["start", "day", "near-night", "near-day"],
  );
  assert.throws(() => checkCloseups(place.views, [near, near]), /duplicate/);
  assert.throws(() => checkCloseups(place.views, [{ ...near, x: scene.bounds[2] + 1 }]), /outside/);
  assert.throws(() => checkCloseups(place.views, [{ ...near, view: "missing" }]), /Invalid/);
  assert.throws(() => approvals([{ ...source, closeups: [{ ...near, pitch: 85 }] }]));
  assert.equal(JSON.stringify(place), before);
});

test("both publishers read the named poster and reject changed bytes", (t) => {
  const root = folder(t),
    file = join(root, "shots.json");
  const raw = Buffer.from("poster");
  writeFileSync(join(root, "poster.png"), raw);
  for (const shots of [{ "near-day-0": sha("different"), poster: sha(raw) }, [sha(raw)]]) {
    write(file, { revision: "a", shots });
    assert.deepEqual(captures(root).read("poster"), raw);
  }
  writeFileSync(join(root, "poster.png"), "other");
  assert.throws(() => captures(root).read("poster"), /Corrupt/);
  assert.throws(() => captures(root).read("../file"), /Invalid/);
});
