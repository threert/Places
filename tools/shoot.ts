/** Reproducible studio captures. No debug or camera controls ship with the site. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { WebView } from "../adapters/view.ts";
import { listings } from "./list.ts";
import { stills } from "./stills.ts";
import { sha } from "./source.ts";

const script = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "ts",
    contents: `
  import { load } from "./adapters/web.ts";
  import { level } from "./kit/surface.ts";
  window.openView = async (view) => {
    const canvas=document.querySelector("canvas");
    const size={width:1920,height:1080,ratio:1};
    const {visit}=await load(canvas,{view,size,base:location.href},p=>{},e=>{ throw e },new AbortController().signal);
    console.log(JSON.stringify(visit.stats));
    window.shoot = async ({i, camera: spot, hour}) => {
      const photo = i === -1;
      if (i===0) visit.resize({ width:1024,height:1024,ratio:1 });
      const { camera }=visit.motion;
      if (i===0) {
        if (spot) {
          const y=level(visit.motion.ground,spot.x,spot.z);
          if (y==null) throw Error("No ground at close-up position for " + view.key);
          camera.position.set(spot.x,y+1.68,spot.z);
        } else camera.position.fromArray(view.eye);
        visit.light(hour);
      }
      if (!photo) {
        camera.fov=90;
        camera.updateProjectionMatrix();
        visit.motion.face((spot?.yaw ?? view.yaw) + (i<4 ? i*90 : 0), i<4 ? 0 : i===4 ? 90 : -90);
      }
      for (let frame=0;frame<3;frame++) {
        await new Promise(r=>requestAnimationFrame(r));
        visit.draw();
      }
      return canvas.toDataURL("image/png").split(",")[1];
    };
  };
`,
  },
  format: "esm",
  target: "es2022",
  platform: "browser",
  bundle: true,
  write: false,
  minify: true,
});
const options = process.argv.slice(2);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_PATH,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--disable-background-timer-throttling"],
});
try {
  for (const { root, place, scenes, revision, closeups } of listings()) {
    const files = new Set(scenes.flatMap((s) => s.resources.map((a) => a.file)));
    const host = createServer((req, res) => {
      const id = req.url?.slice(1);
      if (!id)
        res
          .writeHead(200, { "Content-Type": "text/html" })
          .end('<canvas></canvas><script type="module" src="/camera.js"></script>');
      else if (id === "camera.js")
        res.writeHead(200, { "Content-Type": "text/javascript" }).end(script.outputFiles[0].contents);
      else if (files.has(id)) res.writeHead(200).end(readFileSync(join(root, id)));
      else res.writeHead(404).end();
    });
    try {
      await new Promise<void>((r) => host.listen(0, "127.0.0.1", r));
      const base = "http://127.0.0.1:" + (host.address() as { port: number }).port + "/";
      for (const scene of scenes) {
        if (options.length && !options.includes(scene.key)) continue;
        const folder = join("out/captures", place.id, scene.key);
        mkdirSync(folder, { recursive: true });
        const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        page.on("console", (m) => {
          if (m.text().includes("404 (Not Found)")) return;
          if (m.type() === "error") errors.push(m.text().slice(0, 260));
          if (m.type() === "log" || m.type() === "warning") console.log(m.text().slice(0, 280));
        });
        await page.goto(base);
        console.log("Opening", scene.key);
        await page.evaluate((v: WebView) => (window as any).openView(v), scene);
        const shots: Record<string, string> = {};
        for (const { key, hour, camera } of stills(scene, closeups)) {
          for (let i = key === "start" ? -1 : 0; i < 6; i++) {
            const raw = await page.evaluate((option) => (window as any).shoot(option), { i, camera, hour });
            const bytes = Buffer.from(raw, "base64");
            if (errors.length) throw Error(errors.slice(0, 4).join("\n"));
            const name = i < 0 ? "poster" : key + "-" + i;
            writeFileSync(join(folder, name + ".png"), bytes);
            shots[name] = sha(bytes);
          }
        }
        writeFileSync(join(folder, "shots.json"), JSON.stringify({ revision, shots }));
        await page.close();
      }
    } finally {
      host.close();
    }
  }
} finally {
  await browser.close();
}
