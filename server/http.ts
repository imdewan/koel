import type { Context } from "hono";

// Request bodies are checked field by field where they are used, so a loose type is the honest one here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export async function body(c: Context): Promise<Json> {
  const value = await c.req.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}
