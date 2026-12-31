import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const api = process.env.MAGPIE_API ?? "http://127.0.0.1:4180";

/** Lists the finished files in the service worker, so a new build is fetched whole or not at all. */
const offline = (): Plugin => {
  let out = "dist";
  return {
    name: "magpie-offline",
    apply: "build",
    configResolved: (c) => void (out = c.build.outDir),
    closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => "/" + relative(out, join(f.parentPath, f.name)));
      const keep = files.filter((f) => f !== "/sw.js" && !/^\/assets\/argon-|\.map$|icon-512|apple-touch/.test(f)).map((f) => (f === "/index.html" ? "/" : f)).sort();
      const hash = createHash("sha256");
      for (const f of keep) hash.update(f).update(readFileSync(join(out, f === "/" ? "index.html" : f)));
      const source = readFileSync("src/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(keep));
      writeFileSync(join(out, "sw.js"), source);
    },
  };
};

export default defineConfig({
  plugins: [react(), offline()],
  worker: { format: "es" },
  build: { target: "es2023", assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  server: {
    port: 5180,
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/mcp", "/oauth", "/openapi.json", "/.well-known"].map((p) => [p, { target: api, changeOrigin: false }])),
  },
});
