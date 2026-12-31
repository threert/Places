import * as T from "three/webgpu";
import {
  library,
  removeGroup,
  type ContentLibrary,
  type InstalledGroup,
  type ContentStore,
} from "@threert/three/content";
import { presentProgress, progressRange, type Progress } from "@threert/three/preview";
import type { Activity, Directory, Listing, Place } from "../kit/place.ts";
import { selection } from "../kit/place.ts";
import { bytes } from "../adapters/display.ts";
import { loadDirectory, newStop } from "../adapters/directory.ts";
import { install } from "../adapters/library.ts";
import { local } from "../adapters/local.ts";
import { recipe } from "../adapters/packed.ts";
import { configure, sizeRenderer, type Visit } from "./scene.ts";
import { controls, button, ui } from "./controls.ts";

const client = (globalThis as typeof globalThis & { ThreeRT?: { content?: ContentStore; entry?: string } }).ThreeRT;
const text = (id: string, s: string) => {
  const el = ui(id);
  if (el.textContent !== s) el.textContent = s;
};
const hidden = (id: string, hide: boolean) => {
  const el = ui(id);
  if (el.hidden !== hide) el.hidden = hide;
};
const explain = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 240);
const size = () => ({
  width: Math.max(1, innerWidth),
  height: Math.max(1, innerHeight),
  ratio: globalThis.devicePixelRatio || 1,
});
type Row = { entry?: Listing; installed?: InstalledGroup<Place>; place: Place };

async function player(store: ContentStore, catalog: Directory, cards: Record<string, string>) {
  const renderer = new T.WebGPURenderer({ canvas: ui<HTMLCanvasElement>("scene"), antialias: false });
  await renderer.init();
  configure(renderer);
  sizeRenderer(renderer, size());
  const idle = new T.Scene(),
    camera = new T.PerspectiveCamera();
  idle.background = new T.Color(0x102328);
  const target = selection(catalog, client?.entry);
  let data: ContentLibrary<Place> | undefined;
  let rows: Row[] = [],
    selected = 0,
    start = target?.view.key;
  let job: AbortController | undefined, active: Visit | undefined;
  let confirm: "remove" | "clear" | undefined,
    message = "",
    hour = 12;
  const current = () => rows[selected];
  const pendingView = () => newStop(current().installed?.data, current().entry, start);
  const view = () => {
    const { place } = current();
    return pendingView() ?? place.views.find((v) => v.key === start) ?? place.views[0];
  };
  const playable = (g?: InstalledGroup<Place>) =>
    !!g && g.recipe === recipe && g.outputs.every((k) => !!data?.status.objects[k]);
  const click = (id: string, fn: () => void) =>
    button(id).addEventListener("click", () => {
      button(id).blur();
      fn();
    });
  const input = controls(
    () => !!active,
    handle,
    (x, y) => active?.motion.look(x, y),
  );
  console.info("Places input", input.scheme);
  function show(screen: "menu" | "busy" | "hud") {
    for (const id of ["menu", "busy", "hud"]) hidden(id, id !== screen);
    input.reset();
  }

  function display() {
    const row = current();
    if (!row || !data) return;
    const { entry, installed, place } = row,
      { status } = data,
      choices = place.views;
    const ready = playable(installed),
      canUpgrade = installed && entry && installed.version < entry.release.place.version;
    const pending = pendingView();
    const obsolete =
      installed &&
      entry &&
      (installed.version > entry.release.place.version ||
        (installed.version === entry.release.place.version && installed.digest !== entry.digest));
    const owned = new Set(data.groups.flatMap((g) => g.outputs));
    const partial = Object.entries(status.objects).reduce((sum, [key, n]) => sum + (owned.has(key) ? 0 : n), 0);
    text(
      "selectionKeys",
      input.touchScreen
        ? "Choose a view, then tap to play."
        : input.scheme === "gamepad"
          ? "D-pad to browse · A to select · B to return"
          : "← → Places   ↑ ↓ Views   Enter Select",
    );
    text("storage", data.groups.length + " installed  ·  " + bytes(status.bytes) + " / " + bytes(status.limit));
    text("ordinal", String(selected + 1).padStart(2, "0") + "  /  " + String(rows.length).padStart(2, "0"));
    text("city", place.title);
    text(
      "region",
      place.region + "   /   " + (installed ? "On device · v" + installed.version : "Available · v" + place.version),
    );
    const photo = ui<HTMLImageElement>("photo");
    if (cards[place.id]) photo.src = cards[place.id];
    hidden("photo", !cards[place.id]);
    const views = ui("stops");
    views.textContent = "";
    for (const item of choices) {
      const e = document.createElement("button");
      e.textContent = item.title;
      e.className = item.key === view().key ? "chosen" : "";
      e.addEventListener("click", () => {
        if (!job && !confirm) {
          start = item.key;
          message = "";
          display();
        }
      });
      views.appendChild(e);
    }
    const [a, b, c, d] = place.native.bounds;
    const area = Math.round(c - a) + " × " + Math.round(d - b) + " m";
    const total = entry?.release.bytes ?? 0;
    const selectedSize = installed?.outputs.reduce((n, k) => n + (status.objects[k] ?? 0), 0) ?? 0;
    text(
      "limits",
      area +
        " · " +
        (ready
          ? bytes(selectedSize) + " prepared · Offline play"
          : entry
            ? bytes(total) + " download · Extra space needed for local geometry"
            : "No longer in this catalog"),
    );
    text(
      "notice",
      confirm === "remove"
        ? "Remove the downloaded copy of " + place.title + "?"
        : confirm === "clear"
          ? "Clear unfinished setup data? Your installed places will stay."
          : message ||
            (pending
              ? "Update to open " + pending.title + ". Choose an installed view to play offline."
              : obsolete
                ? "The installed pack is newer or differs from this catalog. Updates are disabled."
                : canUpgrade
                  ? "Update available. Select Update or play your current version offline."
                  : ready
                    ? "Free flight" +
                      (place.native.activities.includes("tour") ? " · Guided tour" : "") +
                      (place.native.activities.includes("rings") ? " · Ring course" : "")
                    : entry
                      ? "Download and prepare this pack once. You can cancel and resume setup."
                      : "This pack needs a compatible player."),
    );
    text(
      "main",
      confirm
        ? "Confirm"
        : pending
          ? "Update & open"
          : ready
            ? "Play offline"
            : installed
              ? "Repair & prepare"
              : "Download & prepare",
    );
    button("main").disabled = !confirm && !ready && (!entry || !!obsolete);
    hidden("update", !!confirm || !ready || !entry || !!pending || !!obsolete);
    text("update", canUpgrade ? "Update" : "Repair");
    hidden("remove", !!confirm || !installed);
    hidden("keep", !confirm);
    hidden("clear", !!confirm || !partial);
    text("clear", "Clear unfinished · " + bytes(partial));
    for (const id of ["prev", "next"]) button(id).disabled = !!confirm || rows.length < 2;
    text("legal", place.credits.map((c) => c.by + " · " + c.terms + "\n" + c.url).join("\n\n"));
    console.info(
      "Places library",
      place.id,
      view().key,
      ready ? "ready" : "available",
      "installed",
      data.groups.length,
    );
  }
  async function read(id?: string) {
    data = await library<Place>(store);
    const byId = new Map(data.groups.map((g) => [g.id, g]));
    rows = catalog.entries.map((entry) => {
      const installed = byId.get(entry.release.place.id);
      byId.delete(entry.release.place.id);
      return { entry, installed, place: installed?.data ?? entry.release.place };
    });
    for (const g of byId.values()) rows.push({ place: g.data, installed: g });
    selected = Math.max(
      0,
      rows.findIndex((r) => r.place.id === id),
    );
    if (!rows.length) throw Error("No places in this player");
    start = view().key;
  }
  function choose(delta: number, vertical = false) {
    if (job || active || confirm || !rows.length) return;
    const { views } = current().place;
    if (vertical) start = views[(views.indexOf(view()) + delta + views.length) % views.length].key;
    else {
      selected = (selected + delta + rows.length) % rows.length;
      start = current().place.views[0].key;
      hidden("legal", true);
    }
    message = "";
    display();
  }
  let phase = "",
    shown = 0;
  function report(p: Progress) {
    if (p.stage === phase && !p.ready && p.elapsed - shown < 60 && p.completed !== p.total) return;
    if (phase !== p.stage) console.info("Places progress", p.stage);
    shown = p.elapsed;
    phase = p.stage;
    presentProgress(p, {
      stage: ui("stage"),
      bar: ui("fill"),
      detail: ui("detail"),
      describe: (q) =>
        !q.total
          ? "Working…"
          : q.transfer && q.transfer.total
            ? bytes(q.transfer.received) +
              " / " +
              bytes(q.transfer.total) +
              " downloaded · " +
              q.completed +
              " / " +
              q.total +
              " prepared"
            : q.unit === "bytes"
              ? bytes(q.completed) + " / " + bytes(q.total)
              : q.completed + " / " + q.total + " " + q.unit,
    });
    text("percent", Math.floor(p.fraction * 100) + "%");
    const saving = p.stage === "Saving content";
    button("cancel").disabled = saving || !!job?.signal.aborted;
    text(
      "remaining",
      p.remaining && p.remaining >= 1000
        ? "About " + Math.ceil(p.remaining / 1000) + " seconds left in this step."
        : p.stage === "Preparing local data" || p.stage === "Downloading and preparing"
          ? "Baking geometry on this device. Progress is saved in batches."
          : p.stage === "Downloading content"
            ? "Verified downloads can resume after cancellation."
            : "",
    );
  }
  const cancel = () => {
    if (!job || button("cancel").disabled) return;
    job.abort();
    text("stage", "Stopping…");
    button("cancel").disabled = true;
  };
  async function perform(what: "install" | "play" | "remove" | "clear") {
    if (job || active || !data || !rows.length) return;
    const { entry, installed, place } = current();
    const id = place.id;
    confirm = undefined;
    const abort = (job = new AbortController());
    const { signal } = abort;
    phase = message = "";
    text("preparing", place.title + "  /  " + view().title);
    text("stage", "Preparing…");
    text("percent", "");
    text("detail", "");
    text("remaining", "");
    ui("fill").style.width = "0%";
    button("cancel").disabled = what === "remove" || what === "clear";
    show("busy");
    function reveal(visit: Visit, preparedAt: ReturnType<typeof size>) {
      const now = size();
      // Setting the same canvas size again can discard the prepared back buffer.
      if (preparedAt.width !== now.width || preparedAt.height !== now.height || preparedAt.ratio !== now.ratio)
        visit.resize(now);
      active = visit;
      hour = view().hour;
      text("location", place.title);
      text("current", view().title);
      hidden("touch", !input.touchScreen);
      hidden("keys", input.touchScreen);
      for (const mode of ["tour", "rings"] as const) hidden(mode, !current().place.native.activities.includes(mode));
      setMode("fly");
      active.frame(0);
      updateScore(active);
      show("hud");
      console.info(
        "Places playing",
        id,
        view().key,
        active.stats.resident,
        active.stats.triangles,
        active.stats.behind,
      );
    }
    try {
      if (what === "remove" || what === "clear") {
        await removeGroup(store, what === "remove" ? id : undefined);
        message = what === "remove" ? "Pack removed." : "Cleared unfinished downloads.";
      } else if (what === "install" && entry) {
        const result = await install(store, entry, signal, progressRange(report, 0, 0.85));
        console.info("Places installed", id, result.prepared, result.reused, result.received);
        message = "Prepared for offline play. " + result.reused + " blocks reused.";
        await read(id);
        if (!signal.aborted) {
          const pack = current().installed!;
          await local(renderer, size(), store, pack, view(), signal, progressRange(report, 0.85, 1), reveal);
        }
      } else if (what === "play" && installed)
        await local(renderer, size(), store, installed, view(), signal, report, reveal);
    } catch (e) {
      // local() disposes any partially opened scene, including a failed first frame.
      active = undefined;
      message = signal.aborted ? "Cancelled. Verified downloads and baked blocks are saved." : explain(e);
      console.warn("Places", message);
    } finally {
      if (!active) {
        // The library is ready for input again, even if the job was cancelled.
        if (phase)
          presentProgress({
            stage: "Library",
            index: 0,
            stages: 1,
            completed: 1,
            total: 1,
            unit: "",
            fraction: 1,
            elapsed: 0,
            ready: true,
          });
        try {
          await read(id);
          display();
        } catch (e) {
          text("notice", explain(e));
        }
        show("menu");
      }
      job = undefined;
    }
  }
  function select() {
    if (!data || !rows.length || button("main").disabled) return;
    void perform(confirm ?? (!pendingView() && playable(current().installed) ? "play" : "install"));
  }
  function request(action?: "remove" | "clear") {
    if (job || active || !rows.length) return;
    if (action === "remove" && !current().installed) return;
    confirm = action;
    display();
  }
  function close() {
    const old = active;
    active = undefined;
    old?.dispose();
    message = "";
    show("menu");
    display();
  }
  function setMode(next: Activity) {
    if (!active || !current().place.native.activities.includes(next)) return;
    const { motion } = active;
    motion.setMode(next);
    for (const mode of ["fly", "tour", "rings"]) button(mode).className = next === mode ? "chosen" : "";
    hidden("aim", next !== "rings");
    text(
      "time",
      Math.floor(hour).toString().padStart(2, "0") +
        ":" +
        Math.floor((hour * 60) % 60)
          .toString()
          .padStart(2, "0"),
    );
    hidden("touch", !input.touchScreen || next === "tour");
    text(
      "keys",
      input.scheme === "gamepad"
        ? "Sticks to fly and look · LT / RT down / up · X tour · Y rings · B library"
        : next === "tour"
          ? "Shift to speed up · F for free flight · B for library"
          : next === "rings"
            ? "Fly through the markers · M to face the next ring · G to restart · B for library"
            : "WASD move · Drag to look · Q / E down / up · Shift boost · T tour · G rings · B library",
    );
    console.info("Places mode", next);
  }
  function handle(code: string) {
    if (job) {
      if (["Escape", "KeyB", "KeyC"].includes(code)) cancel();
      return;
    }
    if (!data) return;
    if (!active) {
      if (code === "Enter") select();
      else if (code === "Escape" || code === "KeyB") request();
      else if (confirm) return;
      else if (code === "ArrowLeft") choose(-1);
      else if (code === "ArrowRight") choose(1);
      else if (code === "ArrowUp") choose(-1, true);
      else if (code === "ArrowDown") choose(1, true);
      else if (code === "KeyD") request("remove");
      else if (code === "KeyC" && !button("clear").hidden) request("clear");
      else if (code === "KeyU" && current().entry && (!button("update").hidden || pendingView()))
        void perform("install");
      return;
    }
    switch (code) {
      case "KeyB":
      case "Escape":
      case "KeyH":
        close();
        break;
      case "KeyF":
        setMode("fly");
        break;
      case "KeyT":
        setMode("tour");
        break;
      case "KeyG":
        setMode("rings");
        break;
      case "KeyM":
        active.motion.aim();
        break;
      case "KeyL":
        hour = hour >= 19 ? 8 : hour < 11 ? 14 : hour < 17 ? 17.5 : 21;
        active.light(hour);
        text("time", Math.floor(hour).toString().padStart(2, "0") + ":" + (hour % 1 ? "30" : "00"));
        break;
      case "KeyR":
        active.motion.reset();
        setMode("fly");
        break;
    }
  }
  click("main", select);
  click("next", () => choose(1));
  click("prev", () => choose(-1));
  click("update", () => void perform("install"));
  click("remove", () => request("remove"));
  click("clear", () => request("clear"));
  click("keep", () => request());
  click("cancel", cancel);
  click("details", () => hidden("legal", !ui("legal").hidden));
  for (const [id, code] of Object.entries({
    back: "KeyB",
    fly: "KeyF",
    tour: "KeyT",
    rings: "KeyG",
    aim: "KeyM",
    time: "KeyL",
    start: "KeyR",
  }))
    click(id, () => handle(code));
  let before = 0,
    refresh = 0;
  addEventListener("resize", () => {
    if (active) active.resize(size());
    else if (!job) sizeRenderer(renderer, size());
  });
  function updateScore(visit: Visit) {
    const n = visit.motion.stats;
    const line =
      n.mode === "rings"
        ? n.complete
          ? "Course complete · " + n.seconds.toFixed(1) + " s · Select Rings to replay"
          : "Ring " + (n.gate + 1) + " / " + n.total + " · " + n.metres + " m · " + n.seconds.toFixed(1) + " s"
        : n.boundary !== "inside"
          ? "Edge of this pack"
          : (n.mode === "fly" ? "Free flight" : "Tour") + " · " + n.altitude + " m above ground · " + n.heading + "°";
    text("score", line);
  }
  await renderer.setAnimationLoop(() => {
    const now = performance.now(),
      dt = Math.min(0.08, (now - before) / 1000);
    before = now;
    const state = input.sample();
    if (!active) {
      if (!renderer.getRenderTarget() && !job) renderer.render(idle, camera);
      return;
    }
    active.motion.input = state;
    active.frame(dt);
    if (now - refresh > 95) {
      refresh = now;
      updateScore(active);
    }
  });
  if (client?.entry && !target) message = "This view is unavailable in this catalog. Choose another place.";
  await read(target?.item.release.place.id);
  display();
}
async function boot() {
  if (!client?.content || typeof Worker !== "function")
    throw Error("Install the updated ThreeRT client to use offline places.");
  const { directory, covers } = await loadDirectory(location.href);
  await player(client.content, directory, covers);
}
await boot().catch((e) => {
  text("notice", explain(e));
  text("storage", "Player unavailable");
  console.error(e);
});
