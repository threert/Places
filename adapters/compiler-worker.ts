import { bake } from "./bake.ts";
const worker = self as unknown as Worker;
worker.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const cooked = await bake(new Uint8Array(data));
    worker.postMessage({ bytes: cooked.buffer }, [cooked.buffer]);
  } catch (e) {
    worker.postMessage({ error: String(e) });
  }
};
