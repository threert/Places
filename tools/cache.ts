import { Worker } from "node:worker_threads";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { inspect, type Submission } from "./source.ts";
import { recipe } from "../adapters/bake.ts";

export const cache = resolve(import.meta.dirname, "../.cache", recipe);
export async function prepare(s: Submission) {
  mkdirSync(cache, { recursive: true });
  const queue = s.blocks.filter((b) => b.views.length);
  let done = 0,
    total = queue.length;
  const jobs = Array.from(
    { length: Math.max(1, Math.min(6, availableParallelism() - 2)) },
    () =>
      new Worker(join(import.meta.dirname, "bake-worker.ts"), {
        execArgv: ["--disable-warning=ExperimentalWarning"],
      }),
  );
  try {
    await Promise.all(
      jobs.map(
        (w) =>
          new Promise<void>((ok, fail) => {
            const next = () => {
              const block = queue.shift();
              if (block) w.postMessage({ root: s.root, block, cache });
              else ok();
            };
            w.on("error", fail);
            w.on("message", (error) => {
              if (error) return fail(Error(error));
              if (++done % 100 === 0 || done === total) console.log(s.place.id, done + "/" + total);
              next();
            });
            next();
          }),
      ),
    );
  } finally {
    await Promise.all(jobs.map((w) => w.terminate()));
  }
}

if (import.meta.main) for (const folder of process.argv.slice(2)) await prepare(inspect(folder));
