import { inputScheme } from "@threert/three/controls";
import type { Input } from "./motion.ts";
const axis = (n = 0) => (Math.abs(n) < 0.16 ? 0 : (Math.sign(n) * (Math.abs(n) - 0.16)) / 0.84);
const pressed = (p: Gamepad | undefined, i: number) => !!p?.buttons[i]?.pressed;
export const ui = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>("#" + id)!;
export const button = (id: string) => ui<HTMLButtonElement>(id);
const navigation = [
  "KeyW",
  "KeyS",
  "KeyA",
  "KeyD",
  "KeyE",
  "KeyQ",
  "ShiftLeft",
  "ShiftRight",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];

export function controls(
  inFlight: () => boolean,
  action: (code: string) => void,
  look: (x: number, y: number) => void,
) {
  const canvas = ui<HTMLCanvasElement>("scene");
  const keys = new Set<string>();
  let move: { id: number; x: number; y: number } | undefined;
  let stick: number | undefined,
    x = 0,
    z = 0;
  const joy = ui("joy"),
    pad = joy.querySelector<HTMLElement>("i")!;
  const lifting = new Map<number, string>();
  const reset = () => {
    lifting.clear();
    keys.clear();
    move = undefined;
    stick = undefined;
    x = z = 0;
    pad.style.transform = "none";
  };
  addEventListener("keydown", (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const code = e.code;
    if (!code) return;
    if (code === "Enter" || navigation.includes(code)) e.preventDefault();
    if (inFlight() && navigation.includes(code)) keys.add(code);
    else if (!e.repeat) action(code);
  });
  addEventListener("keyup", (e) => keys.delete(e.code));
  addEventListener("blur", reset);
  canvas.addEventListener("pointerdown", (e) => {
    if (!inFlight() || move) return;
    move = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
  });
  addEventListener("pointermove", (e) => {
    if (!move || move.id !== e.pointerId) return;
    const k = 2 / Math.max(390, Math.min(innerHeight, 960));
    look((move.x - e.clientX) * k, (e.clientY - move.y) * k);
    move.x = e.clientX;
    move.y = e.clientY;
  });
  const touch = (e: PointerEvent) => {
    if (stick !== e.pointerId) return;
    const b = joy.getBoundingClientRect(),
      dx = e.clientX - b.left - b.width / 2,
      dy = e.clientY - b.top - b.height / 2;
    const d = Math.max(24, Math.hypot(dx, dy), b.width * 0.32);
    x = dx / d;
    z = dy / d;
    pad.style.transform = "translate(" + x * 29 + "px," + z * 29 + "px)";
  };
  joy.addEventListener("pointerdown", (e) => {
    if (stick !== undefined) return;
    stick = e.pointerId;
    joy.setPointerCapture?.(e.pointerId);
    touch(e);
  });
  joy.addEventListener("pointermove", touch);
  for (const [id, key] of [
    ["raise", "KeyE"],
    ["lower", "KeyQ"],
  ])
    ui(id).addEventListener("pointerdown", (e) => {
      lifting.set(e.pointerId, key);
      ui(id).setPointerCapture?.(e.pointerId);
      keys.add(key);
    });
  function end(e: PointerEvent) {
    if (move?.id === e.pointerId) move = undefined;
    if (stick === e.pointerId) {
      stick = undefined;
      x = z = 0;
      pad.style.transform = "none";
    }
    const key = lifting.get(e.pointerId);
    if (key) {
      keys.delete(key);
      lifting.delete(e.pointerId);
    }
  }
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
  let held = 0;
  const map = [
    "Enter",
    "Escape",
    "KeyT",
    "KeyG",
    "KeyL",
    "KeyR",
    null,
    null,
    "KeyH",
    "KeyF",
    null,
    "KeyM",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
  ];
  const down = (code: string) => Number(keys.has(code));
  // The host has already negotiated the play scheme with the title. A
  // display may have both a fine pointer and a touch surface.
  const scheme = inputScheme();
  let touchScreen = scheme === "touch";
  addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch" && !touchScreen) {
        touchScreen = true;
        ui("touch").hidden = false;
        ui("keys").hidden = true;
      }
    },
    true,
  );
  function sample(): Input {
    const gamepad = Array.from(navigator.getGamepads?.() ?? []).find(
      (v): v is Gamepad => !!v && v.connected !== false,
    );
    let now = 0;
    for (let i = 0; i < map.length; i++)
      if (pressed(gamepad, i)) {
        const code = map[i];
        const bit = 1 << i;
        now |= bit;
        if (!(held & bit) && code) action(code);
      }
    held = now;
    const axes = gamepad?.axes ?? [];
    return {
      right: down("KeyD") - down("KeyA") + axis(axes[0]) + x,
      forward: down("KeyW") - down("KeyS") - axis(axes[1]) - z,
      up:
        down("KeyE") +
        down("Space") -
        down("KeyQ") +
        (gamepad?.buttons[7]?.value ?? 0) -
        (gamepad?.buttons[6]?.value ?? 0),
      turn: down("ArrowRight") - down("ArrowLeft") + axis(axes[2]),
      tilt: down("ArrowUp") - down("ArrowDown") - axis(axes[3]),
      fast: keys.has("ShiftLeft") || keys.has("ShiftRight") || pressed(gamepad, 10),
    };
  }
  return {
    reset,
    sample,
    scheme,
    get touchScreen() {
      return touchScreen;
    },
  };
}
