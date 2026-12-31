import { bytes } from "../adapters/display.ts";
import {
  choosePreview,
  loadingPanorama,
  mountPreview,
  openPanorama,
  type PreviewChoice,
  type Progress,
} from "@threert/three/preview";
import type { Request } from "../adapters/web.ts";
import type { Event as InputEvent, Result } from "./worker.ts";
import type { Shot } from "../tools/pages.ts";
import { fieldOfView, limits, stillTime } from "../adapters/view.ts";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const { view, worker, base, path } = JSON.parse(get("config").textContent!) as {
  view: Shot;
  worker: string;
  base: string;
  path: string;
};
const poster = get<HTMLImageElement>("poster"),
  pano = get("pano"),
  live = get("live"),
  still = get("still"),
  edge = get("edge");
const mode = get("mode"),
  note = get("note"),
  stage = get("stageName"),
  amount = get("amount"),
  progress = get("progress"),
  bar = get<HTMLProgressElement>("bar");
const hour = get<HTMLInputElement>("hour"),
  joy = get("joy"),
  dock = get("dock"),
  body = document.body;
const canvas = get<HTMLCanvasElement>("view"),
  tools = document.querySelectorAll<HTMLButtonElement>("[data-open]");
const params = new URLSearchParams(location.search);
const link = new URL(path, location.origin).href;
const abort = new AbortController(),
  { signal } = abort;
let renderer: ReturnType<typeof mountPreview<Request, InputEvent, Result>> | undefined,
  toastTimer = 0;
let playing = false,
  suspended = false,
  closed = false;
const controls = new Set<string>();
let look: { id: number; x: number; y: number } | undefined,
  stick: number | undefined,
  x = 0,
  y = 0;
const ready = () => body.dataset.mode === "live" && !suspended;
function navigate(to: "still" | "live") {
  // A new document owns each GPU session, including after a fallback.
  location.assign(link + "?mode=" + to);
}
function notify(message: string) {
  clearTimeout(toastTimer);
  const toast = get("toast");
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}
get("copy").onclick = async () => {
  try {
    if (navigator.share && matchMedia("(pointer:coarse)").matches)
      await navigator.share({ title: document.title, url: link });
    else {
      await navigator.clipboard.writeText(link);
      notify("Link copied");
    }
  } catch (e) {
    if ((e as Error)?.name !== "AbortError") window.prompt("Copy this link", link);
  }
};
const size = () => ({
  width: Math.max(1, innerWidth),
  height: Math.max(1, innerHeight),
  ratio: Math.min(1.6, devicePixelRatio || 1),
});
function move() {
  const n = (key: string) => Number(controls.has(key));
  renderer?.input({
    type: "move",
    input: {
      forward: n("KeyW") - n("KeyS") - y,
      right: n("KeyD") - n("KeyA") + x,
      up: 0,
      turn: n("ArrowRight") - n("ArrowLeft"),
      tilt: n("ArrowUp") - n("ArrowDown"),
      fast: controls.has("ShiftLeft") || controls.has("ShiftRight"),
    },
  });
}
function release() {
  controls.clear();
  x = y = 0;
  stick = look = undefined;
  joy.firstElementChild?.removeAttribute("style");
  move();
}
function pause() {
  suspended = document.hidden || !!document.querySelector("dialog[open]");
  if (suspended) release();
  renderer?.input({ type: "pause", paused: suspended });
}
for (const tool of tools) {
  const dialog = get<HTMLDialogElement>(tool.dataset.open!);
  tool.onclick = () => {
    dialog.showModal();
    pause();
  };
  dialog.onclose = pause;
  dialog.onclick = (e) => {
    if (e.target === dialog && !dialog.matches(":hover")) dialog.close();
  };
}
const app = get<HTMLDialogElement>("native").querySelector<HTMLAnchorElement>("a.primary")!;
app.addEventListener("click", () => {
  setTimeout(() => {
    if (!document.hidden && get<HTMLDialogElement>("native").open)
      notify("If nothing opened, install a compatible ThreeRT client and try again.");
  }, 1800);
});
live.onclick = () => navigate("live");
still.onclick = () => navigate("still");
document.addEventListener("visibilitychange", pause);
window.addEventListener("blur", release);
window.addEventListener("resize", () => renderer?.input({ type: "resize", size: size() }));
window.addEventListener("pagehide", () => {
  closed = true;
  abort.abort();
  renderer?.stop();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted && closed) location.reload();
});
function reset() {
  release();
  renderer?.input({ type: "reset" });
  edge.hidden = true;
  canvas.focus();
}
get("reset").onclick = reset;
function clock() {
  const minutes = Math.round(hour.valueAsNumber * 60);
  get("clock").textContent =
    String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  renderer?.input({ type: "light", hour: hour.valueAsNumber });
}
hour.oninput = clock;
clock();
const directions = [
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ShiftLeft",
  "ShiftRight",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];
window.addEventListener("keydown", (e) => {
  if (!ready() || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.target === hour && (e.code.startsWith("Arrow") || e.code === "Home")) return;
  if (e.code === "Home") {
    reset();
    e.preventDefault();
    return;
  }
  if (!directions.includes(e.code)) return;
  e.preventDefault();
  if (!controls.has(e.code)) {
    controls.add(e.code);
    move();
  }
});
window.addEventListener("keyup", (e) => {
  if (controls.delete(e.code)) move();
});
canvas.onpointerdown = (e) => {
  if (!ready() || look) return;
  look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
  if (!look || look.id !== e.pointerId || !ready()) return;
  const k = 2.1 / Math.max(360, Math.min(900, innerHeight));
  renderer?.input({ type: "look", x: (look.x - e.clientX) * k, y: (e.clientY - look.y) * k });
  look.x = e.clientX;
  look.y = e.clientY;
};
canvas.onlostpointercapture = () => {
  look = undefined;
};
const walk = (e: PointerEvent) => {
  if (stick !== e.pointerId) return;
  const b = joy.getBoundingClientRect(),
    dx = e.clientX - b.left - b.width / 2,
    dy = e.clientY - b.top - b.height / 2;
  const r = Math.max(Math.hypot(dx, dy), b.width * 0.34);
  x = dx / r;
  y = dy / r;
  (joy.firstElementChild as HTMLElement).style.transform = "translate(" + x * 26 + "px," + y * 26 + "px)";
  move();
};
joy.onpointerdown = (e) => {
  if (stick !== undefined || !ready()) return;
  stick = e.pointerId;
  joy.setPointerCapture(stick);
  walk(e);
};
joy.onpointermove = walk;
joy.onlostpointercapture = () => {
  stick = undefined;
  x = y = 0;
  joy.firstElementChild?.removeAttribute("style");
  move();
};

const phases: Record<string, string> = {
  check: "Checking graphics",
  download: "Downloading this walk",
  present: "Finishing the first view",
};
let finishLoading: (() => void) | undefined;
function clearCover() {
  finishLoading?.();
  finishLoading = undefined;
  delete body.dataset.looking;
}
function update(p: Progress) {
  stage.textContent = phases[p.stage] ?? p.stage;
  bar.value = p.fraction;
  amount.textContent =
    (p.unit === "bytes" && p.total ? bytes(p.completed) + " / " + bytes(p.total) + " · " : "") +
    Math.floor(p.fraction * 100) +
    "%";
  if (!p.ready) return;
  clearCover();
  playing = true;
  body.dataset.mode = "live";
  body.dataset.thread = renderer?.worker ? "worker" : "page";
  body.dataset.ms = String(Math.round(p.elapsed));
  mode.textContent = "Web preview · Live";
  note.textContent = matchMedia("(pointer:coarse)").matches
    ? "Walk with the stick. Drag to look. More streets in ThreeRT."
    : "WASD to walk. Drag to look. This web walk has a boundary.";
  progress.hidden = poster.hidden = true;
  canvas.hidden = dock.hidden = joy.hidden = false;
  still.hidden = !view.faces.length;
  if (!suspended) canvas.focus();
}
function info(data: Result) {
  const { stats, behind, triangles, fps, x, z } = data;
  body.dataset.edge = stats.boundary;
  body.dataset.frame = JSON.stringify([behind, triangles, fps, x, z, stats.heading]);
  edge.hidden = stats.boundary === "inside";
  edge.querySelector("b")!.textContent =
    stats.boundary === "near" ? "Near the edge of this walk" : "Edge of the web walk";
}

function offerStills(deck: Awaited<ReturnType<typeof openPanorama>>) {
  const group = get("stills"),
    near = get<HTMLButtonElement>("near"),
    night = get<HTMLButtonElement>("night");
  const label = mode.textContent;
  const first = stillTime(view.hour);
  let close = false,
    dark = first === "night";
  const variant = (atNear: boolean, atNight: boolean) => {
    const time = atNight ? "night" : "day";
    if (!atNear && time === first) return view;
    return view.variants?.find((v) => v.key === (atNear ? "near-" : "") + time);
  };
  const sync = () => {
    group.setAttribute("aria-busy", "false");
    near.disabled = night.disabled = false;
    near.setAttribute("aria-pressed", String(close));
    night.setAttribute("aria-pressed", String(dark));
    near.hidden = !variant(!close, dark);
    night.hidden = !variant(close, !dark);
    group.hidden = near.hidden && night.hidden;
    mode.textContent = label;
  };
  const change = async (nextClose: boolean, nextDark: boolean) => {
    const target = variant(nextClose, nextDark);
    if (!target || signal.aborted || near.disabled) return;
    group.setAttribute("aria-busy", "true");
    near.disabled = night.disabled = true;
    const timer = setTimeout(() => deck.cancel(), 18000);
    try {
      await deck.replace(
        target.faces,
        (done, total) => {
          mode.textContent = "360° still · Loading " + done + " / " + total;
        },
        nextClose === close ? undefined : target.pitch,
      );
      close = nextClose;
      dark = nextDark;
    } catch {
      if (!signal.aborted) notify("This still could not load. Your previous view is still available.");
    } finally {
      clearTimeout(timer);
      if (!signal.aborted) sync();
    }
  };
  near.onclick = () => change(!close, dark);
  night.onclick = () => change(close, !dark);
  sync();
}

async function displayStill(choice: PreviewChoice, error = false) {
  if (signal.aborted) return;
  clearCover();
  renderer?.stop();
  renderer = undefined;
  playing = false;
  canvas.hidden = dock.hidden = joy.hidden = edge.hidden = still.hidden = true;
  poster.hidden = false;
  progress.hidden = !view.faces.length;
  body.dataset.mode = "cover";
  mode.textContent = "Web preview · Still";
  stage.textContent = "Loading the panorama";
  live.hidden = !choice.canStart;
  const why = error
    ? "The live view could not finish."
    : choice.reason === "graphics"
      ? "WebGPU is unavailable."
      : choice.reason === "connection" || choice.reason === "transfer"
        ? "Using less data on this connection."
        : choice.reason === "capacity"
          ? "This view exceeds the web budget."
          : "";
  try {
    if (!view.faces.length) throw Error("No panorama");
    pano.hidden = false;
    const deck = await openPanorama(
      pano,
      view.faces,
      (i, n) => {
        bar.value = i / n;
        amount.textContent = i + " / " + n;
      },
      signal,
      { pitch: view.pitch, fov: fieldOfView },
    );
    if (signal.aborted) return;
    poster.hidden = true;
    body.dataset.mode = "panorama";
    mode.textContent = "Web preview · 360° still";
    note.textContent = (why + " Drag to look around. Open ThreeRT to explore further.").trim();
    offerStills(deck);
    if (!suspended) {
      pano.tabIndex = 0;
      pano.focus();
    }
  } catch {
    pano.hidden = true;
    body.dataset.mode = "poster";
    note.textContent = (why + " Showing a still image. Open ThreeRT to explore.").trim();
  } finally {
    progress.hidden = true;
  }
}
async function start() {
  const choice = await choosePreview({
    budget: view.budget,
    limit: limits,
    poster,
    panorama: !!view.faces.length,
    remember: true,
    budgetMs: 16500,
    minSampleMs: 72,
    posterTimeoutMs: 1200,
    request: params.get("mode") === "still" ? "still" : params.get("mode") === "live" ? "live" : "auto",
    signal,
  });
  body.dataset.reason = choice.reason;
  if (choice.mode !== "live") return displayStill(choice);
  still.hidden = !view.faces.length;
  finishLoading = loadingPanorama({
    host: pano,
    faces: view.faces,
    signal,
    pitch: view.pitch,
    fov: fieldOfView,
    needed: () => bar.value < 0.6,
    ready() {
      body.dataset.looking = String(Math.round(performance.now()));
      poster.hidden = true;
      pano.tabIndex = 0;
      mode.textContent = "Web preview · 360° still";
      note.textContent = "Drag to look around while your live walk loads.";
      if (!suspended && document.activeElement === body) pano.focus({ preventScroll: true });
    },
    onTurn: (yaw, pitch) => renderer?.input({ type: "face", yaw: view.yaw + yaw, pitch }),
  });
  renderer = mountPreview<Request, InputEvent, Result>({
    canvas,
    module: worker,
    visit: { base: new URL(base, location.origin).href, size: size(), view },
    inline: () => import(worker) as Promise<typeof import("./worker.ts")>,
    message(e) {
      if (signal.aborted) return;
      if (e.type === "progress") update(e.progress);
      else if (e.type === "info" && playing) info(e);
      else if (e.type === "error") {
        console.warn("Preview unavailable", e.message);
        body.dataset.reason = "failed";
        void displayStill(choice, true);
      }
    },
  });
  if (suspended) pause();
}
void start().catch((e) => {
  if (!signal.aborted) {
    console.warn(e);
    void displayStill({ mode: "panorama", reason: "graphics", canStart: true }, true);
  }
});
