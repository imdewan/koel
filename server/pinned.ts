import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { isPublicAddress } from "./mail/guard.ts";
import { MailError } from "./mail/errors.ts";

/**
 * An HTTPS request to an address someone else supplied (an unsubscribe link, an agent's metadata).
 * The host is resolved once, checked, and that exact address is used. Redirects are not followed.
 */
export async function pinnedFetch(raw: string, init: { method?: string; body?: string; headers?: Record<string, string>; maxBytes?: number } = {}): Promise<{ status: number; body: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MailError("blocked", "That link is not valid.");
  }
  const name = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username) throw new MailError("blocked", "Only plain https links are allowed here.");
  const found = isIP(name) ? [{ address: name, family: isIP(name) }] : await lookup(name, { all: true }).catch(() => []);
  if (!found.length || !found.every((a) => isPublicAddress(a.address))) throw new MailError("blocked", "That link does not point to a public site.");
  const max = init.maxBytes ?? 64 * 1024;
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: init.method ?? "GET",
        headers: { "user-agent": "Magpie", ...init.headers, ...(init.body ? { "content-length": String(Buffer.byteLength(init.body)) } : {}) },
        lookup: (_host, options, cb) =>
          (options as { all?: boolean }).all
            ? (cb as unknown as (e: null, a: typeof found) => void)(null, found)
            : cb(null, found[0].address, found[0].family),
        timeout: 10_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > max) res.destroy();
          else chunks.push(c);
        });
        res.on("close", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", () => {});
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => reject(new MailError("connect", `${name} did not answer.`)));
    if (init.body) req.write(init.body);
    req.end();
  });
}
