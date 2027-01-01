/** The same server as one Vercel function. `scripts/vercel.ts` builds it. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { createApp } from "./app.ts";
import { envPostman } from "./letters.ts";
import { openPostgres } from "./db/index.ts";
import { envOAuthClients } from "./env.ts";
import { setOAuthClients } from "./mail/oauth-token.ts";

const { DATABASE_URL, KOEL_SECRET, KOEL_URL } = process.env;
const missing = [!DATABASE_URL && "DATABASE_URL", !KOEL_SECRET && "KOEL_SECRET"].filter(Boolean).join(" and ");

/** Vercel stops a function once it has answered, unless it is told that there is more to do. Where it cannot be told, the answer waits. */
const later = (work: Promise<void>): Promise<void> | void => {
  const now = (globalThis as { [k: symbol]: { get?(): { waitUntil?(p: Promise<unknown>): void } | undefined } | undefined })[Symbol.for("@vercel/request-context")]?.get?.();
  return now?.waitUntil ? now.waitUntil(work) : work;
};

const ready = missing
  ? null
  : (setOAuthClients(envOAuthClients()),
    // The build has already brought the database up to date.
    openPostgres(DATABASE_URL!, null).then((db) => getRequestListener(createApp({ mode: "web", db, secret: KOEL_SECRET!, publicUrl: KOEL_URL, postman: envPostman(), later }).fetch)));

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (ready) return void (await (await ready)(req, res));
  res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: `This server is not set up yet. Add ${missing} in its settings.` }));
}
