import { defineConfig } from "drizzle-kit";

/** `npm run db:generate` runs this once for each kind of database. */
const kind = process.env.DB === "sqlite" ? "sqlite" : "pg";
export default defineConfig({
  dialect: kind === "pg" ? "postgresql" : "sqlite",
  schema: `./server/db/${kind}.ts`,
  out: `./drizzle/${kind}`,
});
