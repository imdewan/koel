/** Run Koel on your own machine or server: `npm run build && npm start`. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { envPostman } from "./letters.ts";
import { openPostgres, openSqlite } from "./db/index.ts";
import { envOAuthClients, SECURITY_HEADERS } from "./env.ts";
import { setAllowPrivate } from "./mail/guard.ts";
import { setOAuthClients } from "./mail/oauth-token.ts";

const port = Number(process.env.PORT ?? 4180);
const dir = process.env.KOEL_DATA ?? "data";
mkdirSync(dir, { recursive: true, mode: 0o700 });
const secretFile = join(dir, "secret");
if (!process.env.KOEL_SECRET && !existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString("base64url"), { mode: 0o600 });

if (process.env.KOEL_ALLOW_PRIVATE === "1") setAllowPrivate(true);
setOAuthClients(envOAuthClients());
const db = process.env.KOEL_NO_SYNC === "1" ? null : process.env.DATABASE_URL ? await openPostgres(process.env.DATABASE_URL) : await openSqlite(join(dir, "koel.db"));
const app = createApp({ mode: "web", db, secret: process.env.KOEL_SECRET ?? readFileSync(secretFile, "utf8"), publicUrl: process.env.KOEL_URL, postman: envPostman() });
app.use("*", async (c, next) => {
  await next();
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) c.header(k, v);
  // Built files carry their hash in the name. Everything else is checked for a newer copy each time.
  if (c.req.path.startsWith("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
  else if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-cache");
});
app.get("/app", serveStatic({ path: "./dist/app.html" }));
if (process.env.KOEL_SITE === "1") {
  app.use("*", serveStatic({ root: "./dist", rewriteRequestPath: (p) => (p === "/" ? "/index.html" : /^\/[a-z]+$/.test(p) ? `${p}.html` : p) }));
  app.get("*", serveStatic({ path: "./dist/404.html", onFound: (_p, c) => c.status(404) }));
} else {
  // The front page and its terms speak for koel.email. A Koel of your own opens at your mail.
  app.get("/", (c) => c.redirect(`/app${new URL(c.req.url).search}`));
  app.use("/assets/*", serveStatic({ root: "./dist" }));
  app.get("/:file{.+\\.(?!html)[a-z0-9]+}", serveStatic({ root: "./dist" }));
  app.get("*", (c) => c.redirect("/app"));
}
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, (info) => console.log(`Koel is running at http://localhost:${info.port}`));
