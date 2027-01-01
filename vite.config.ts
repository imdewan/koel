import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { around, inputs, site } from "./scripts/site.ts";

const api = process.env.KOEL_API ?? "http://127.0.0.1:4180";

/** Letter shapes and decoders that some PDFs need. The reader fetches one when a file asks for it. */
const pdf = (): Plugin => {
  const from = "node_modules/pdfjs-dist", folders = ["cmaps", "standard_fonts", "wasm", "iccs"];
  return {
    name: "koel-pdf",
    configureServer: (s) => void s.middlewares.use("/pdf", (req, res, next) => {
      const file = join(from, (req.url ?? "").replace(/\?.*/, ""));
      if (!folders.includes(file.split("/")[2]) || !existsSync(file)) return next();
      if (file.endsWith(".wasm")) res.setHeader("content-type", "application/wasm");
      res.end(readFileSync(file));
    }),
    writeBundle: (o) => { for (const f of folders) cpSync(join(from, f), join(o.dir!, "pdf", f), { recursive: true }); },
  };
};

/** Lists the finished files in the service worker, so a new build is fetched whole or not at all. */
const offline = (): Plugin => {
  let out = "dist";
  return {
    name: "koel-offline",
    apply: "build",
    configResolved: (c) => void (out = c.build.outDir),
    closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => "/" + relative(out, join(f.parentPath, f.name)));
      // Only what the app needs. The pages around it are read online.
      const beside = new RegExp(`^/(${around()}|sw\\.js|favicon\\.ico)$`);
      const keep = files.filter((f) => !beside.test(f) && !/^\/(assets\/argon-|mail\/|pdf\/|assets\/pdf)|\.map$|icon-512|apple-touch/.test(f)).map((f) => (f === "/app.html" ? "/app" : f)).sort();
      const hash = createHash("sha256");
      for (const f of keep) hash.update(f).update(readFileSync(join(out, f === "/app" ? "app.html" : f)));
      const source = readFileSync("src/sw.js", "utf8").replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(keep));
      writeFileSync(join(out, "sw.js"), source);
    },
  };
};

/** A stylesheet holds back whatever follows it. Behind the start picture, that picture shows at once instead of an empty window. */
const startFirst = (): Plugin => ({
  name: "koel-start",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(html, ctx) {
      if (!ctx.filename.endsWith("/app.html")) return;
      const sheets: string[] = [];
      const rest = html.replace(/\s*<link rel="stylesheet"[^>]*>/g, (tag) => (sheets.push(tag.trim()), ""));
      return rest.replace("</body>", `  ${sheets.join("\n    ")}\n  </body>`);
    },
  },
});

export default defineConfig({
  plugins: [react(), site(), pdf(), offline(), startFirst()],
  worker: { format: "es" },
  build: { target: "es2023", assetsInlineLimit: 0, chunkSizeWarningLimit: 900, rollupOptions: { input: inputs() } },
  server: {
    port: 5180,
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/mcp", "/oauth", "/openapi.json", "/.well-known"].map((p) => [p, { target: api, changeOrigin: false }])),
  },
});
