import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Host } from "../desktop/src/host.ts";
import { later } from "../desktop/src/later.ts";
import { Updates, type Version } from "../desktop/src/update.ts";
import { setAllowPrivate } from "../server/mail/guard.ts";
import { setOAuthClients } from "../server/mail/oauth-token.ts";

const dir = mkdtempSync(join(tmpdir(), "koel-desktop-"));
let online = true;
let host: Host;
const ask = (path: string, data?: unknown) => host.handle(new Request(`app://mail${path}`, { method: data ? "POST" : "GET", headers: { "x-koel": "1", "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined }));
const account = (name: string, port = 1) => ({ imap: { host: name, port, security: "tls" }, smtp: { host: name, port, security: "tls" }, auth: { type: "password", user: "a@example.com", pass: "x" } });
const said = async (res: Response) => [res.status, ((await res.json()) as { code?: string }).code];

before(async () => {
  host = new Host({ dir, migrations: "drizzle", port: 47860, clients: {}, bridge: undefined as never, onSignIn() {}, onConnect() {}, online: () => online });
  await host.start();
});
after(() => {
  host.stop();
  setAllowPrivate(false);
  setOAuthClients({});
  rmSync(dir, { recursive: true, force: true });
});

test("without a connection the app says so at once, and keeps working by itself", async () => {
  online = false;
  const began = Date.now();
  assert.deepEqual(await said(await ask("/api/mail/folders", { access: account("imap.example.com", 993) })), [503, "offline"]);
  assert.ok(Date.now() - began < 200);
  assert.equal((await ask("/api/config")).status, 200);
  // A mail server on this very computer is still there. This one is not, and that is a different thing to say.
  assert.deepEqual(await said(await ask("/api/mail/folders", { access: account("127.0.0.1") })), [502, "connect"]);
  online = true;
  assert.deepEqual(await said(await ask("/api/mail/folders", { access: account("localhost") })), [502, "connect"]);
});

test("a newer version is found, told once, and never an older one", async () => {
  assert.deepEqual([later("0.1.1", "0.1.0"), later("0.10.0", "0.9.9"), later("1.0.0", "0.99.0"), later("0.1.0", "0.1.0"), later("0.1.0", "0.2.0")], [true, true, true, false, false]);
  let tag = "v0.1.0";
  const github: Server = createServer((_req, res) => res.writeHead(tag ? 302 : 503, tag ? { location: `https://github.com/imdewan/koel/releases/tag/${tag}` } : {}).end());
  await new Promise<void>((done) => github.listen(0, "127.0.0.1", done));
  const heard: Version[] = [];
  const u = new Updates("0.1.0", (v) => heard.push(v), undefined, `http://127.0.0.1:${(github.address() as AddressInfo).port}/`);
  assert.deepEqual(await u.check(), { current: "0.1.0" });
  tag = "v0.2.0";
  assert.deepEqual(await u.check(), { current: "0.1.0", next: "0.2.0" });
  await u.check();
  assert.deepEqual(heard, [{ current: "0.1.0", next: "0.2.0" }]);
  tag = "";
  await assert.rejects(u.check());
  assert.equal(u.now.next, "0.2.0");
  github.close();
  github.closeAllConnections();
});
