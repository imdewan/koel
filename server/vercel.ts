/** The same server as one Vercel function. `scripts/vercel.ts` builds it. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { createApp } from "./app.ts";
import { envPostman } from "./codes.ts";
import { openPostgres } from "./db/index.ts";
import { envOAuthClients } from "./env.ts";
import { setOAuthClients } from "./mail/oauth-token.ts";

const { DATABASE_URL, KOEL_SECRET, KOEL_URL } = process.env;
const missing = [!DATABASE_URL && "DATABASE_URL", !KOEL_SECRET && "KOEL_SECRET"].filter(Boolean).join(" and ");

const ready = missing
  ? null
  : (setOAuthClients(envOAuthClients()),
    // The build has already brought the database up to date.
    openPostgres(DATABASE_URL!, null).then((db) => getRequestListener(createApp({ mode: "web", db, secret: KOEL_SECRET!, publicUrl: KOEL_URL, postman: envPostman() }).fetch)));

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (ready) return void (await (await ready)(req, res));
  res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: `This server is not set up yet. Add ${missing} in its settings.` }));
}
