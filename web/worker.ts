import { canDrawPreview, type PreviewMessage, type PreviewPort, type Progress } from "@threert/three/preview";
import { load, type Request } from "../adapters/web.ts";
import type { Input, Navigation } from "../app/motion.ts";
import type { Size } from "../app/scene.ts";

export type Event =
  | { type: "move"; input: Input }
  | { type: "look"; x: number; y: number }
  | { type: "face"; yaw: number; pitch: number }
  | { type: "light"; hour: number }
  | { type: "reset" }
  | { type: "resize"; size: Size }
  | { type: "pause"; paused: boolean };
export type Result = {
  type: "info";
  stats: Navigation;
  fps: number;
  behind: number;
  triangles: number;
  x: number;
  z: number;
};

export function connect(send: (packet: PreviewMessage<Result>) => void): PreviewPort<Request, Event> {
  const cancel = new AbortController();
  const { signal } = cancel;
  let current: Awaited<ReturnType<typeof load>> | undefined;
  let animation = 0,
    paused = false,
    now = 0,
    start = 0,
    frames = 0;
  let last = "",
    at = 0;
  let resize: Size | undefined;
  const stop = () => {
    cancel.abort();
    cancelAnimationFrame(animation);
    current?.close();
    current = undefined;
  };
  function fail(e: unknown) {
    if (signal.aborted) return;
    send({ type: "error", message: e instanceof Error ? e.message : String(e) });
    stop();
  }
  function paint(t: number) {
    if (!current || signal.aborted || paused) return;
    const { visit: v } = current;
    try {
      if (resize) {
        v.resize(resize);
        resize = undefined;
      }
      v.frame(now ? (t - now) * 0.001 : 0);
      now = t;
      if (!start) start = t;
      if (++frames && t - start > 240) {
        const { behind, triangles } = v.stats;
        const { x, z } = v.motion.camera.position;
        send({
          type: "info",
          stats: v.motion.stats,
          fps: Math.round((1000 * frames) / (t - start)),
          behind,
          triangles,
          x,
          z,
        });
        start = t;
        frames = 0;
      }
      animation = requestAnimationFrame(paint);
    } catch (e) {
      fail(e);
    }
  }
  let initial: Extract<Event, { type: "face" }> | undefined;
  let ready: Progress | undefined;
  const advance = (p: Progress) => {
    // Wait for the visitor's last cover angle before exposing the live canvas.
    if (p.ready && !current) {
      ready = p;
      return;
    }
    if (p.ready || p.stage !== last || p.elapsed - at > 60 || p.completed === p.total) {
      last = p.stage;
      at = p.elapsed;
      send({ type: "progress", progress: p });
    }
  };
  return {
    stop,
    input(e) {
      if (signal.aborted) return;
      if (e.type === "start") {
        void load(e.canvas, e.visit, advance, fail, signal)
          .then((visit) => {
            if (signal.aborted) {
              visit.close();
              return;
            }
            current = visit;
            if (initial) {
              current.visit.motion.face(initial.yaw, initial.pitch);
              current.visit.frame(0);
            }
            if (ready) advance(ready);
            if (!paused) animation = requestAnimationFrame(paint);
          })
          .catch(fail);
      } else if (e.type === "face") {
        initial = e;
        current?.visit.motion.face(e.yaw, e.pitch);
      } else if (e.type === "resize") resize = e.size;
      else if (e.type === "pause" && paused !== e.paused) {
        paused = e.paused;
        if (paused) cancelAnimationFrame(animation);
        else if (current) {
          start = frames = now = 0;
          animation = requestAnimationFrame(paint);
        }
      } else if (current) {
        const { visit: v } = current;
        if (e.type === "move") v.motion.input = e.input;
        if (e.type === "look") v.motion.look(e.x, e.y);
        if (e.type === "light") v.light(e.hour);
        if (e.type === "reset") v.motion.reset();
      }
    },
  };
}

if (typeof document === "undefined") {
  const controller = connect((data) => postMessage(data));
  globalThis.onmessage = ({ data }) => controller.input(data);
  const capable = typeof requestAnimationFrame === "function" && typeof OffscreenCanvas === "function";
  postMessage({ type: "support", worker: capable && (await canDrawPreview(navigator.gpu)) });
}
