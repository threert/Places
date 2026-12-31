import { bytes as mb } from "../adapters/display.ts";
import type { PublishedPreview } from "@threert/three/preview/build";
import type { Approval } from "./source.ts";
import type { WebView } from "../adapters/view.ts";
import { sharePath, type Entry, type Place } from "../kit/place.ts";

export type Shot = PublishedPreview<WebView>;
export type Listing = { place: Place; scenes: Shot[] };
export type Scripts = {
  gallery: string;
  css: string;
  entry: string;
  worker: string;
  repo: string;
  homepage?: string;
};
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const json = (o: unknown) => JSON.stringify(o).replaceAll("<", "\\u003c");
const number = (n: number) => String(n).padStart(2, "0");
const mark = `<svg width="27" height="28" viewBox="0 0 30 30" fill="none" aria-hidden="true"><path d="M15 1 29 26H1L15 1Z" fill="currentColor"/><path d="M15 11v8L7.8 23H22L15 11Z" fill="var(--ink)"/></svg>`;
const arrow = `<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 15 14 4M3 4h11v11"/></svg>`;
const linkIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m14 10-4 4m-1-4-4 4a3.5 3.5 0 0 0 5 5l4-4m1-1 4-4a3.5 3.5 0 0 0-5-5l-4 4"/></svg>`;
const logo = `<a href="/" class="brand" aria-label="Places home">${mark} Places</a>`;
const out = (url: string, title: string) =>
  `<a target="_blank" rel="noopener noreferrer" href="${escape(url)}">${escape(title)} ${arrow}</a>`;
function head(files: Scripts, title: string, desc: string, path: string, shot: Shot) {
  const url = (path: string) => escape(files.homepage ? new URL(path, files.homepage).href : path);
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#101f25"><title>${escape(title)} · Places</title>
<meta name="description" content="${escape(desc)}"><meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)} · Places"><meta property="og:description" content="${escape(desc)}">
<meta property="og:image" content="${url(shot.card)}"><meta name="twitter:card" content="summary_large_image">
${files.homepage ? `<meta property="og:url" content="${url(path)}"><link rel="canonical" href="${url(path)}">` : ""}
<link rel="preload" as="image" href="${shot.poster}" fetchpriority="high"><link rel="stylesheet" href="${files.css}">
<link rel="icon" href="/mark.svg" type="image/svg+xml"></head>`;
}
const nearby = (p: Place, s: Shot, i: number) => `<a class="stop" href="${sharePath(p, s)}">
<img src="${s.thumb}" alt="" width="168" height="100" loading="lazy">
<span><b>${escape(s.title)}</b><small>${escape(p.title)} · ${mb(s.budget.transfer)}</small></span><span class="index">${number(i + 1)} ${arrow}</span></a>`;

export function home(files: Scripts, items: Listing[]) {
  const { place, scenes } = items[0],
    first = scenes[0];
  const title = escape(place.title);
  const total = items.reduce((n, it) => n + it.scenes.length, 0);
  return (
    head(
      files,
      "Explore street views",
      "Walk a street in your browser. Keep a larger area offline and fly in ThreeRT.",
      "/",
      first,
    ) +
    `
<body class="home"><header>${logo}<span class="wordmark">A ThreeRT collection</span><a class="textlink" href="#locations">All places ↓</a></header>
<main><section class="hero"><img src="${first.poster}" alt="${escape(first.title)}" fetchpriority="high">
<div><span class="label">Featured walk &nbsp; / &nbsp; ${escape(place.region)}</span>
<h1>${title}</h1><a class="primary" href="${sharePath(place, first)}">Walk ${escape(first.title)} ${arrow}</a></div>
<span class="coordinate">${place.origin.latitude.toFixed(4)}° &nbsp; ${place.origin.longitude.toFixed(4)}°</span></section>
<section id="locations"><div class="sectionhead"><div><span class="label">${number(items.length)} places &nbsp; / &nbsp; ${number(total)} walks</span>
<h2>Explore on foot</h2></div><p>Each web walk covers a small area. Open it in ThreeRT to download the larger pack, prepare it locally and fly offline.</p></div>
<div class="destinations">${items
      .map(
        ({ place: p, scenes: ss }) => `<section><h3>${escape(p.title)} <span>${escape(p.region)}</span></h3>
${ss.map((s, i) => nearby(p, s, i)).join("")}</section>`,
      )
      .join("")}</div></section></main>
<footer>${logo}<span>${files.homepage ? "Web preview" : "Local preview"}</span>${out("https://threert.dev/download/", "Get ThreeRT")}</footer><script type="module" src="${files.gallery}"></script></body></html>`
  );
}

export function page(
  files: Scripts,
  item: Entry,
  view: Shot,
  selection: Shot[],
  application?: Approval["application"],
) {
  const { place, repository, bytes } = item.release;
  const cap = escape(view.title),
    city = escape(place.title),
    where = escape(place.region);
  const [a, b, c, d] = view.bounds,
    [l, t, r, h] = place.native.bounds;
  const path = sharePath(place, view);
  const suffix = "/open/" + place.id + "/" + view.key;
  const handoff = "threert://github.com/" + files.repo + suffix;
  // Only a publisher can approve an original project. Content cannot supply a launch URL.
  const original =
    application && repository.startsWith("https://github.com/")
      ? '<section class="original"><h3>' +
        escape(application.name) +
        "</h3><p>" +
        escape(application.description) +
        '</p><a class="secondary" href="threert://' +
        repository.slice(8) +
        suffix +
        '">Open ' +
        escape(application.name) +
        " " +
        arrow +
        "</a></section>"
      : "";
  const more = selection.filter((s) => s.key !== view.key);
  const button = `<a class="primary" href="${handoff}">Open district in Places ${arrow}</a>`;
  const desc = `Explore ${view.title} in ${place.title}. This browser preview covers a local walk. Download a larger pack in ThreeRT.`;
  return (
    head(files, view.title + " · " + place.title, desc, path, view) +
    `
<body class="walk" data-mode="cover">
<main id="stage" aria-label="${cap}"><img id="poster" src="${view.poster}" alt="${cap}, ${city}" fetchpriority="high">
<div id="pano" tabindex="-1" aria-label="Drag to look around this still panorama" hidden></div><canvas id="view" tabindex="-1" hidden aria-label="Live street walk"></canvas></main>
<header>${logo}<button id="locations" data-open="views" aria-label="Choose another view">${city} <span>⌄</span></button>
<div class="tools"><button class="icon" id="copy" aria-label="Copy link">${linkIcon}<span>Share</span></button>
<button class="primary" data-open="native">Open in ThreeRT ${arrow}</button></div></header>
<div id="stills" role="group" aria-label="360° still views" hidden>
<button id="near" type="button" aria-pressed="false">Close-up</button>
<button id="night" type="button" aria-pressed="false">Night</button></div>
<section class="info"><div class="eyebrow"><i></i><span id="mode">Web preview</span></div>
<h1>${cap}</h1><p id="note">A limited walk in ${city}, ${where}. More of this area is available in ThreeRT.</p>
<div id="progress" role="status"><span id="stageName">Checking your browser…</span><span id="amount">${mb(view.budget.transfer)}</span>
<progress max="1" id="bar" value="0" aria-label="Preparing view"></progress></div>
<div class="actions"><button id="live" hidden>Load live walk · ${mb(view.budget.transfer)}</button>
<button id="still" hidden>360° view</button><button data-open="views">Other views</button>
<button data-open="about" id="help">About</button></div></section>
<div id="dock" hidden><label for="hour"><span aria-hidden="true">☼</span><output id="clock"></output></label>
<input id="hour" type="range" aria-label="Local time of day" min="0" max="23.9" step="0.1" value="${view.hour}">
<button id="reset" aria-label="Return to starting point" title="Return to starting point">↺</button></div>
<div class="joystick" id="joy" hidden aria-label="Drag to walk"><i></i></div>
<div id="edge" role="status" hidden><b>Edge of the web walk</b><button data-open="native">Explore further in ThreeRT ${arrow}</button></div>
<div id="toast" role="status" hidden></div>
<dialog id="views"><form method="dialog"><button class="close" aria-label="Close">×</button></form>
<span class="label">Choose a walk</span><h2>${city}</h2>
<p>Each view opens separately. A still image stays on screen until the new view is ready.</p>
${more.map((s, i) => nearby(place, s, i)).join("")}<a class="secondary" href="/#locations">Browse all places</a></dialog>
<dialog id="native"><form method="dialog"><button class="close" aria-label="Close">×</button></form>
<span class="label">${city} · ThreeRT</span><h2>Explore further</h2>
<p>This web walk covers ${Math.round(c - a)} × ${Math.round(d - b)} m.</p>
<div class="install">Need the app? ${out("https://threert.dev/download/", "Get ThreeRT")}</div>
${files.homepage ? "" : '<p class="local">Local build. These links need the matching client and project builds. Public access is not enabled yet.</p>'}
<h3>Places · ${Math.round(r - l)} × ${Math.round(h - t)} m</h3>
<p>Download ${mb(bytes)} and prepare the district on your device. ${place.native.activities.includes("rings") ? "Fly offline or try the ring course." : "Fly offline after setup."}</p>
<div class="stack">${button}</div>
${original}
</dialog>
<dialog id="about"><form method="dialog"><button class="close" aria-label="Close">×</button></form>
<span class="label">${city} · ${where}</span><h2>${cap}</h2>
<p>Drag to look. Walk with WASD or the touch stick. Hold Shift to move faster. Use the arrow keys to turn and Home to reset.</p>
<p>On slower connections or devices without WebGPU, drag to explore 360° stills. Day, night and optional close-ups load only when selected. The live walk opens once the scene is ready.</p>
<h3>Credits</h3>${place.credits.map((c) => `<p class="credit">${out(c.url, c.by)}<br>${escape(c.terms)}</p>`).join("")}
<p class="credit">${out(repository, "Source repository")} · Pack ${place.version}</p></dialog>
<noscript>This is a still view. Enable JavaScript for the interactive preview. ${button}</noscript>
<script type="application/json" id="config">${json({ view, base: "/p/" + place.id + "/assets/", path, worker: files.worker })}</script>
<script type="module" src="${files.entry}"></script></body></html>`
  );
}
