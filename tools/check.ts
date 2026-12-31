import { chromium, webkit, type Browser, type Page } from "playwright-core";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { listings } from "./list.ts";
import { sharePath } from "../kit/place.ts";
import { server } from "./serve.ts";

const dir = process.env.QA ?? "out/qa";
mkdirSync(dir, { recursive: true });
const host = server("out/site");
await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + (host.address() as { port: number }).port;
const chrome = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_PATH,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
const out: unknown[] = [];
const list = listings(),
  entry = list[0],
  sample = entry.scenes[0];
const compact = sharePath(entry.place, sample);

const capture = (page: Page, id: string) =>
  page.screenshot({ path: join(dir, id + ".jpg"), quality: 90, fullPage: true });
type Test = {
  name: string;
  slow?: number;
  viaHome?: boolean;
  forceStill?: boolean;
  request?: "live" | "still";
  phone?: boolean;
  error?: boolean;
  plain?: boolean;
  save?: boolean;
  webkit?: boolean;
  run?: boolean;
};
async function probe(browser: Browser, target: typeof entry, view: typeof sample, opt: Test) {
  const phone = !!opt.phone;
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    locale: "zh-CN",
    hasTouch: phone,
    isMobile: phone,
  });
  const errors: string[] = [],
    urls: string[] = [];
  let attempts = 0;
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  page.on("request", (req) => urls.push(req.url()));
  if (opt.save)
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", saveData: true } }),
    );
  if (opt.plain) await page.addInitScript(() => Object.defineProperty(globalThis, "Worker", { value: undefined }));
  if (opt.error)
    await page.route("**/*.vgb", (route) => {
      attempts++;
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.from("broken") });
    });
  if (opt.slow) {
    const net = await page.context().newCDPSession(page);
    await net.send("Network.enable");
    await net.send("Network.setCacheDisabled", { cacheDisabled: !opt.viaHome });
    await net.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 65,
      downloadThroughput: (opt.slow * 1e6) / 8,
      uploadThroughput: 2e6 / 8,
      connectionType: "wifi",
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", saveData: false } }),
    );
  }
  try {
    const address = sharePath(target.place, view);
    if (opt.viaHome) {
      await page.goto(origin);
      await page.locator(".hero img").evaluate((img: HTMLImageElement) => img.decode());
      await page.locator(".hero a").click();
      await page.waitForURL(origin + address);
    } else
      await page.goto(origin + address + (opt.request ? "?mode=" + opt.request : ""), {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
    let interactive: number | undefined;
    if (opt.slow === 25 && view.budget.transfer > 12e6) {
      await page.waitForFunction(
        () => !!document.body.dataset.looking || document.body.dataset.mode !== "cover",
        undefined,
        { timeout: 25000 },
      );
      interactive = await page.evaluate(() => Number(document.body.dataset.looking));
      assert(interactive > 0);
      assert(await page.locator("#view").isHidden());
      await page.mouse.move(700, 315);
      await page.mouse.down();
      await page.mouse.move(370, 322, { steps: 7 });
      await page.mouse.up();
      await page.waitForFunction(
        () => Number(document.querySelector<HTMLCanvasElement>("#pano canvas")?.dataset.yaw) > 0,
      );
      await capture(page, opt.name + "-looking");
    }
    await page.waitForFunction(() => document.body.dataset.mode !== "cover", undefined, { timeout: 70000 });
    const timing = await page.evaluate(() => {
      const a = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      const paint = performance.getEntriesByName("first-contentful-paint")[0];
      return {
        ready: Math.round(performance.now()),
        paint: paint && Math.round(paint.startTime),
        poster: Math.round(a.find((r) => r.name === document.querySelector("img")?.src)?.responseEnd || 0),
        documentBytes: a.reduce((n, v) => n + (v.transferSize || 0), 0),
        mode: document.body.dataset.mode,
        reason: document.body.dataset.reason,
        thread: document.body.dataset.thread,
        lang: document.documentElement.lang,
      };
    });
    const live = timing.mode === "live",
      geometry = urls.filter((u) => u.endsWith(".vgb"));
    assert.equal(timing.lang, "en");
    if (!opt.webkit && (opt.forceStill || opt.error || !opt.slow || opt.slow === 25))
      assert.equal(timing.mode, opt.forceStill || opt.error ? "panorama" : "live", JSON.stringify(timing));
    else assert(["live", "panorama"].includes(timing.mode!));
    const expected = new Set(view.resources.map((a) => origin + "/p/" + target.place.id + "/assets/" + a.file));
    assert(urls.every((u) => new URL(u).origin === origin && !/\/(objects|releases|native|catalog|player)\b/.test(u)));
    assert(geometry.every((u) => expected.has(u)));
    if (live) {
      assert.equal(geometry.length, expected.size);
      if (opt.plain) assert.equal(timing.thread, "page");
      await page.waitForFunction(() => !!document.body.dataset.frame);
      const [behind, triangles] = await page.evaluate(() => JSON.parse(document.body.dataset.frame!));
      assert.equal(behind, 0);
      assert.equal(triangles, view.triangles);
      if (interactive) {
        const heading = await page.evaluate(() => JSON.parse(document.body.dataset.frame!)[5]);
        const delta = (heading - view.yaw + 720) % 360;
        assert(delta > 17 && delta < 33, "Cover heading lost: " + heading + " " + view.yaw);
        assert.equal(await page.locator("#pano canvas").count(), 0);
      }
    } else if (opt.error) {
      assert(attempts > 0);
      assert.equal(timing.reason, "failed");
      assert(await page.locator("#view").isHidden());
    } else {
      assert.equal(geometry.length, 0);
      assert(!urls.some((u) => u.includes("/assets/worker-")));
    }
    await capture(page, opt.name);
    // ResourceTiming on the document omits transfers issued inside a worker.
    const info = {
      name: opt.name,
      place: target.place.id,
      view: view.key,
      interactive,
      ...timing,
      sceneBytes: live ? view.budget.transfer : opt.error ? undefined : 0,
      geometry: geometry.length,
    };
    out.push(info);
    console.log(JSON.stringify(info));
    assert.equal(errors.length, 0, errors.join(" "));
    const app = await page.locator("#native a.primary").getAttribute("href");
    assert.equal(
      app,
      "threert://github.com/" +
        (process.env.PLACES_PLAYER || "threert/Places") +
        "/open/" +
        target.place.id +
        "/" +
        view.key,
    );
    await page.locator("header [data-open=native]").click();
    assert(await page.locator("#native").isVisible());
    const install = page.locator("#native .install a");
    assert.equal(await install.getAttribute("href"), "https://threert.dev/download/");
    if (phone) {
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 360, height: 640 });
      assert(
        await install.evaluate((a) => {
          const link = a.getBoundingClientRect();
          const panel = a.closest("dialog")!.getBoundingClientRect();
          return link.top >= Math.max(panel.top, 0) && link.bottom <= Math.min(panel.bottom, innerHeight);
        }),
        "The download link should be visible without scrolling on a small phone",
      );
      await page.setViewportSize(size);
    }
    const original = page.locator("#native .original a");
    if (target.application) {
      assert.equal(
        await original.getAttribute("href"),
        target.item.release.repository.replace("https:", "threert:") + "/open/" + target.place.id + "/" + view.key,
      );
    } else assert.equal(await original.count(), 0);
    if (opt.run || phone) await capture(page, opt.name + "-open");
    await page.locator("#native .close").click();
    await page.locator("#help").click();
    assert(await page.locator("#about").isVisible());
    await page.locator("#about .close").click();
    if (opt.run && live) {
      await page.locator("#hour").evaluate((el: HTMLInputElement) => {
        el.value = "21.25";
        el.dispatchEvent(new Event("input"));
      });
      await page.waitForTimeout(390);
      await capture(page, opt.name + "-night");
      await page.locator("#reset").click();
      await page.keyboard.down("Shift");
      await page.keyboard.down("w");
      await page.waitForFunction(() => document.body.dataset.edge === "blocked", undefined, { timeout: 22000 });
      await page.keyboard.up("w");
      await page.keyboard.up("Shift");
      assert(await page.locator("#edge").isVisible());
      const [, , , x, z] = await page.evaluate(() => JSON.parse(document.body.dataset.frame!));
      const [l, t, r, b] = view.bounds;
      assert(x >= l && x <= r && z >= t && z <= b);
      await capture(page, opt.name + "-edge");
      await page.keyboard.press("Home");
      await page.waitForFunction(() => document.body.dataset.edge === "inside");
      const other = target.scenes.find((v) => v.key !== view.key);
      if (other) {
        await page.locator(".info [data-open=views]").click();
        await page.locator("#views .stop").first().click();
        await page.waitForURL(origin + sharePath(target.place, other));
        assert((await page.locator("#poster").isVisible()) || (await page.locator("body[data-mode=live]").count()));
        await page.waitForFunction(() => document.body.dataset.mode === "live", undefined, { timeout: 30000 });
      }
    }
    if (phone) {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(230);
      await capture(page, opt.name + "-landscape");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.equal(errors.length, 0, errors.join(" "));
  } catch (e) {
    await capture(page, opt.name + "-failed").catch(() => {});
    console.error(errors);
    throw e;
  } finally {
    await page.close();
  }
}
// Exercise a real explicitly still visit even when WebKit has working WebGPU.
// Validate that a missing face leaves the prior image and angle usable, then retry.
async function checkStills(browser: Browser, tag: string) {
  const page = await browser.newPage({
    viewport: { width: 393, height: 852 },
    locale: "zh-CN",
    isMobile: true,
    hasTouch: true,
  });
  const paths: string[] = [];
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(err.message));
  page.on("request", (r) => paths.push(new URL(r.url()).pathname));
  try {
    await page.goto(origin + compact + "?mode=still");
    const canvas = page.locator("#pano canvas");
    await page.waitForSelector('#pano canvas[data-revision="1"]');
    const { faces, variants } = await page.locator("#config").evaluate((el) => JSON.parse(el.textContent!).view);
    const future = variants.flatMap((v: { faces: string[] }) => v.faces).filter((s: string) => !faces.includes(s));
    assert(!paths.some((path) => future.includes(path)));
    const night = page.locator("#night"),
      near = page.locator("#near");
    const start = await night.getAttribute("aria-pressed");
    await page.locator("#pano").press("ArrowRight");
    await page.waitForSelector('#pano canvas[data-yaw="8"]');
    const key = start === "true" ? "day" : "night";
    const next = variants.find((v: { key: string }) => v.key === key);
    await page.route(origin + next.faces[0], (r) => r.abort());
    await night.click();
    await page.locator("#toast").waitFor();
    assert.equal(await canvas.getAttribute("data-revision"), "1");
    assert.equal(await night.getAttribute("aria-pressed"), start);
    await page.unrouteAll({ behavior: "wait" });
    await night.click();
    await page.waitForSelector('#pano canvas[data-revision="2"]');
    assert.equal(await canvas.getAttribute("data-yaw"), "8");
    assert.notEqual(await night.getAttribute("aria-pressed"), start);
    if (await near.isVisible()) {
      await near.click();
      await page.waitForSelector('#pano canvas[data-revision="3"]');
      assert.equal(await canvas.getAttribute("data-yaw"), "0");
      assert.equal(await near.getAttribute("aria-pressed"), "true");
    }
    assert(!paths.some((path) => path.endsWith(".vgb") || path.includes("/worker-")));
    assert.deepEqual(problems, []);
    await page.locator("#toast").waitFor({ state: "hidden" });
    await capture(page, tag + "-alternate");
  } finally {
    await page.close();
  }
}

// The native host lays out the library on a 960 × 540 stage before scaling it.
async function checkLibrary(browser: Browser) {
  const covers: Record<string, string> = JSON.parse(readFileSync("out/player/directory/covers.json", "utf8"));
  const cover = Object.values(covers)[0];
  if (!cover) return;
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  try {
    await page.setContent(readFileSync("out/player/index.html", "utf8"));
    await page.evaluate(async (src) => {
      const photo = document.querySelector<HTMLImageElement>("#photo")!;
      photo.src = src;
      photo.hidden = false;
      await photo.decode();
    }, cover);
    assert(
      await page.locator("#menu").evaluate((menu) => menu.scrollHeight <= menu.clientHeight),
      "The library cover pushes the controls below the native viewport",
    );
  } finally {
    await page.close();
  }
}

let safari: Browser | undefined;
try {
  const home = await chrome.newPage({ locale: "zh-CN", viewport: { width: 1360, height: 900 } });
  await home.goto(origin);
  assert.equal(await home.locator("html").getAttribute("lang"), "en");
  assert.equal(
    await home.locator(".stop").count(),
    list.reduce((n, l) => n + l.scenes.length, 0),
  );
  assert.equal(await home.locator(".hero a").getAttribute("href"), compact);
  const sampleBytes = await home.evaluate(
    () =>
      (
        performance
          .getEntriesByName(document.querySelector<HTMLImageElement>(".hero img")!.src)
          .at(-1) as PerformanceResourceTiming
      )?.encodedBodySize || 0,
  );
  await capture(home, "collection");
  await home.close();
  const names = new Set<string>();
  for (const target of list)
    for (const view of target.scenes) {
      const name = names.has(view.key) ? target.place.id.replace("/", "-") + "-" + view.key : view.key;
      names.add(name);
      await probe(chrome, target, view, { name, run: view === sample });
    }
  await probe(chrome, entry, sample, { name: "touch", phone: true });
  await probe(chrome, entry, sample, { name: "inline", plain: true });
  await probe(chrome, entry, sample, { name: "saving", save: true, forceStill: true, phone: true });
  await probe(chrome, entry, sample, { name: "override", save: true, request: "live" });
  await probe(chrome, entry, sample, { name: "damaged", error: true });
  for (const rate of [2, 10, 25]) {
    // Tiny third-party walks can fit even a slow connection. Only assert
    // the transfer heuristic when a useful image and clear margin exist.
    const forceStill =
      sampleBytes >= 32768 &&
      (sampleBytes * 8000) / (rate * 1e6) > 85 &&
      (sample.budget.transfer * 8000) / (rate * 1e6) > 19500;
    await probe(chrome, entry, sample, { name: rate + "Mbps", slow: rate, forceStill });
    if (rate === 10 && forceStill)
      await probe(chrome, entry, sample, { name: "via-gallery", slow: rate, forceStill: true, viaHome: true });
  }
  safari = await webkit.launch();
  await probe(safari, entry, sample, { name: "webkit", phone: true, webkit: true });
  await checkStills(chrome, "chrome");
  await checkStills(safari, "webkit");
  await checkLibrary(chrome);
  await checkLibrary(safari);
  console.log("Local web checks passed");
} finally {
  writeFileSync(join(dir, "web.json"), JSON.stringify(out, null, 2));
  await safari?.close();
  await chrome.close();
  host.closeAllConnections();
  host.close();
}
