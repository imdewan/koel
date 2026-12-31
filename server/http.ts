import { createHash } from "node:crypto";
import type { Context } from "hono";

// Request bodies are checked field by field where they are used, so a loose type is the honest one here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export async function body(c: Context): Promise<Json> {
  const value = await c.req.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

export const hash = (s: string): string => createHash("sha256").update(s).digest("base64url");

export function clientIp(c: Context): string {
  return c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
}

/** The address people reach this server at. */
export function origin(c: Context, publicUrl?: string): string {
  if (publicUrl) return publicUrl.replace(/\/$/, "");
  const url = new URL(c.req.url);
  const proto = c.req.header("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${c.req.header("x-forwarded-host") ?? c.req.header("host") ?? url.host}`;
}
