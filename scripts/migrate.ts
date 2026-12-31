/** Brings the hosted database up to date: `npm run db:migrate`. Reads DATABASE_URL, from .env.local if it is there. */
import { openPostgres } from "../server/db/index.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL first.");
const db = await openPostgres(url);
await db.close();
console.log("The database is up to date");
