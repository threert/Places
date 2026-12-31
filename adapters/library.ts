import { installGroup, type ContentStore } from "@threert/three/content";
import type { Reporter } from "@threert/three/preview";
import { downloadRelease } from "./directory.ts";
import type { Listing, Place } from "../kit/place.ts";
import { compilers } from "./compiler.ts";
import { recipe } from "./packed.ts";

/** Only the player's package origin can supply immutable blocks. The entry is
 * already pinned by the platform. The author never specifies a fetch URL. */
export async function install(store: ContentStore, item: Listing, signal: AbortSignal, report: Reporter) {
  signal.throwIfAborted();
  const { digest } = item;
  const { place, blocks, navigation } = await downloadRelease(location.href, item, signal);
  signal.throwIfAborted();
  // Leave room for rendering and the host. Each compiler owns its mesh optimizer.
  const workers = Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  const pool = compilers(workers, signal);
  try {
    return await installGroup<Place>(
      store,
      {
        id: place.id,
        version: place.version,
        digest,
        recipe,
        data: place,
        sources: [...blocks, navigation].map(({ sha256, bytes }) => ({ sha256, bytes })),
      },
      {
        signal,
        report,
        downloads: 4,
        compilers: workers,
        pipeline: true,
        async fetch({ sha256 }, signal) {
          const reply = await fetch(new URL("objects/" + sha256 + ".bin", location.href).href, { signal });
          if (!reply.ok) throw Error("Could not download data (" + reply.status + ")");
          return new Uint8Array(await reply.arrayBuffer());
        },
        bake: (bytes) => pool.run(bytes),
      },
    );
  } finally {
    pool.close();
  }
}
