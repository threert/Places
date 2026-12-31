// Native packages use exact URLs and hashes. Resolve directory indexes internally
// so the client gets the file it asked for without redirects or HTML injection.
interface Assets { fetch(request: Request): Promise<Response> }

export default {
  async fetch(request: Request, env: { ASSETS: Assets }): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/player/")) return env.ASSETS.fetch(request);
    const headers = new Headers({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range",
      "Access-Control-Expose-Headers": "ETag, Content-Length, Content-Range, Accept-Ranges",
      "Cache-Control": "no-store, no-transform",
    });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET" && request.method !== "HEAD") {
      headers.set("Allow", "GET, HEAD, OPTIONS");
      return new Response(null, { status: 405, headers });
    }
    const source = url.pathname.endsWith("/index.html") ? new Request(new URL("./", url), request) : request;
    const response = await env.ASSETS.fetch(source);
    const result = new Headers(response.headers);
    headers.forEach((value, name) => result.set(name, value));
    if (response.ok || response.status === 304) {
      const immutable = /^\/player\/v\d+\/(?:objects\/[0-9a-f]{64}\.bin|releases\/[0-9a-f]{64}\.json)$/.test(url.pathname);
      result.set("Cache-Control", immutable
        ? "public, max-age=31536000, immutable, no-transform"
        : "no-cache, must-revalidate, no-transform");
    }
    return new Response(response.body, { status: response.status, headers: result });
  },
};
