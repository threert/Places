import { rememberPoster } from "@threert/three/preview";

// The cover is also the poster of the featured walk. Its next transfer
// will normally be served from cache.
const cover = document.querySelector<HTMLImageElement>(".hero img");
if (cover) void rememberPoster(cover);
