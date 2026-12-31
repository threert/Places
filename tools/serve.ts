import { createServer } from "node:http";
import { createReadStream, realpathSync, statSync } from "node:fs";
import { extname, sep, relative, resolve } from "node:path";
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".vgb": "application/octet-stream",
};
export function server(output: string) {
  const base = realpathSync(output);
  return createServer((req, res) => {
    const path = req.url?.split("?", 1)[0];
    if (
      !path ||
      !/^\/[a-zA-Z0-9_./-]*$/.test(path) ||
      path.includes("..") ||
      !["HEAD", "GET"].includes(req.method || "")
    ) {
      res.writeHead(400).end();
      return;
    }
    try {
      const target = realpathSync(resolve(base, "." + path));
      const file = statSync(target).isDirectory() ? realpathSync(resolve(target, "index.html")) : target;
      const type = mime[extname(file)];
      if (!type || !file.startsWith(base + sep) || !statSync(file).isFile()) throw Error("Not a site asset");
      if (file !== target && !path.endsWith("/")) {
        res.writeHead(308, { Location: "/" + relative(base, target).split(sep).join("/") + "/" }).end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": statSync(file).size,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": file.endsWith(".html") ? "no-cache" : "public, max-age=86400",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });
}
if (import.meta.main) {
  const port = Number(process.env.PORT || 4181);
  server("out/site").listen(port, "127.0.0.1", () =>
    console.log("Places local http://127.0.0.1:" + port + "/ PID " + process.pid),
  );
}
