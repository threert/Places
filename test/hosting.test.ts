import assert from "node:assert/strict";
import test from "node:test";
import worker from "../publish/worker.ts";

const base = "https://places.threert.app";
const send = (path: string, method = "GET") => worker.fetch(new Request(base + path, { method }), {
  ASSETS: {
    async fetch(req) {
      const { pathname } = new URL(req.url);
      assert(!pathname.endsWith("index.html"));
      return new Response(req.method === "HEAD" ? null : pathname, {
        status: pathname.includes("/missing/") ? 404 : 200,
        headers: { ETag: '"sample"' },
      });
    },
  },
});
test("package pages have no redirect and no transformations", async () => {
  const res = await send("/player/v1/index.html");
  assert.equal(await res.text(), "/player/v1/");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("etag"), '"sample"');
  assert.match(res.headers.get("cache-control")!, /no-transform/);
  assert.equal((await send("/player/v1/files.json", "HEAD")).body, null);
  assert.equal((await send("/player/v1/game.js", "POST")).status, 405);
  assert.equal((await send("/player/v1/game.js", "OPTIONS")).status, 204);
});
test("only successful digest paths have immutable cache policy", async () => {
  const hash = "a".repeat(64);
  for (const file of ["objects/" + hash + ".bin", "releases/" + hash + ".json"]) {
    const response = await send("/player/v1/" + file);
    assert.match(response.headers.get("cache-control")!, /immutable/);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
  }
  const missing = await send("/player/v1/missing/item");
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get("cache-control")!, /no-store/);
  for (const path of ["files.json", "directory/index.json", "objects/small.bin"]) {
    assert.match((await send("/player/v1/" + path)).headers.get("cache-control")!, /must-revalidate/);
  }
  const page = await send("/p/threert/tokyo/crossing/");
  assert.equal(await page.text(), "/p/threert/tokyo/crossing/");
});
