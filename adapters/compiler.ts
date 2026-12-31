import text from "../out/code/compiler.ts";

/** Each isolate owns its mesh optimizer and accepts a single in-flight block.
 * No code, address or job name comes from an author. */
export function compilers(count: number, signal?: AbortSignal) {
  const all: Worker[] = [],
    idle: Worker[] = [];
  const pending = new Map<Worker, (e: Error) => void>();
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  let stopped = false;
  const close = () => {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener("abort", close);
    for (const w of all) {
      w.terminate();
      pending.get(w)?.(new Error("Local preparation cancelled"));
    }
    pending.clear();
    URL.revokeObjectURL(url);
  };
  signal?.addEventListener("abort", close, { once: true });
  function run(bytes: Uint8Array) {
    signal?.throwIfAborted();
    return new Promise<Uint8Array>((resolve, reject) => {
      if (stopped || (!idle.length && all.length >= count)) throw Error("Local compiler unavailable");
      const w = idle.pop() ?? new Worker(url);
      if (!all.includes(w)) all.push(w);
      const timer = setTimeout(() => fail(new Error("Compiler did not respond")), 90000);
      const finish = () => {
        clearTimeout(timer);
        w.onmessage = null;
        w.onerror = null;
        idle.push(w);
        pending.delete(w);
      };
      const fail = (e: Error) => {
        finish();
        reject(e);
      };
      pending.set(w, fail);
      w.onerror = (e) => {
        e.preventDefault?.();
        fail(new Error(e.message || "Local compiler failed"));
      };
      w.onmessage = (e) => {
        if (!e.data?.bytes) return fail(Error(e.data?.error ?? "Missing compiler output"));
        finish();
        resolve(new Uint8Array(e.data.bytes));
      };
      const input =
        bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
      try {
        w.postMessage(input, [input]);
      } catch (e) {
        fail(new Error(String(e)));
      }
    });
  }
  return { run, close };
}
