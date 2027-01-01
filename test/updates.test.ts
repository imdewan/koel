import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { LEVEL, pack, publicKey, unpack } from "../desktop/src/pack.ts";
import { Shelf } from "../desktop/src/shelf.ts";
import { Updates, type Version } from "../desktop/src/update.ts";

const koel = generateKeyPairSync("ed25519");
const stranger = generateKeyPairSync("ed25519");
const app = (mark: string) => new Map([["main.cjs", Buffer.from(`// ${mark}`)], ["ui/app.html", Buffer.from(`<p>${mark}`)], ["ui/assets/empty.css", Buffer.alloc(0)], ["ui/assets/a b@2x.png", Buffer.from([0, 255, 1])]]);
const update = (version: string, key: KeyObject = koel.privateKey, level = LEVEL) => pack(app(version), version, key, level);

const root = mkdtempSync(join(tmpdir(), "koel-updates-"));
let dir = "";
let shelf: Shelf;
let n = 0;
beforeEach(() => {
  dir = join(root, String(n++));
  shelf = new Shelf(dir, koel.publicKey, "0.1.3");
});
after(() => rmSync(root, { recursive: true, force: true }));

test("an update comes out as it went in, and the key the apps know is a proper one", () => {
  const { sheet, files } = unpack(update("0.1.4"), koel.publicKey);
  assert.equal(sheet.version, "0.1.4");
  assert.deepEqual([...files].map(([p, d]) => [p, d.toString("hex")]).sort(), [...app("0.1.4")].map(([p, d]) => [p, d.toString("hex")]).sort());
  assert.equal(publicKey(readFileSync("desktop/update.pub", "utf8").trim()).asymmetricKeyType, "ed25519");
});

test("an update that Koel did not sign, or that was changed anywhere, is refused", () => {
  assert.throws(() => shelf.put(update("0.1.4", stranger.privateKey), "0.1.4"), /not signed by Koel/);
  const real = update("0.1.4");
  for (let at = 0; at < real.length; at += 7) {
    const bent = Buffer.from(real);
    bent[at] ^= 1;
    assert.throws(() => shelf.put(bent, "0.1.4"), `byte ${at}`);
  }
  for (const size of [0, 10, 67, 68, 200, real.length - 1]) assert.throws(() => shelf.put(real.subarray(0, size), "0.1.4"), `${size} bytes`);
  // A real one, handed out as something else.
  assert.throws(() => shelf.put(real, "0.1.5"), /another version/);
  assert.equal(shelf.pick(), null);
  assert.equal(shelf.has("0.1.4"), null);
});

test("no file of an update can land outside its folder", () => {
  for (const path of ["../main.cjs", "ui/../../x", "/etc/x", "a\\b", "ui//x", "./x", ".."]) {
    assert.throws(() => shelf.put(pack(new Map([[path, Buffer.from("x")]]), "0.1.4", koel.privateKey), "0.1.4"), /not put together/, path);
  }
});

test("the newest version that is signed and whole is started, and never one older than what was installed", () => {
  for (const v of ["0.1.4", "0.1.10", "0.1.9"]) assert.equal(shelf.put(update(v), v), "ready");
  assert.deepEqual(shelf.pick(), { version: "0.1.10", dir: join(dir, "0.1.10", "app") });
  // Changed on the disk afterwards.
  writeFileSync(join(dir, "0.1.10", "app", "ui", "app.html"), "<p>something else");
  assert.equal(shelf.has("0.1.10"), null);
  assert.equal(shelf.pick()?.version, "0.1.9");
  assert.equal(existsSync(join(dir, "0.1.10")), false);
  // A full install brought something newer.
  assert.equal(new Shelf(dir, koel.publicKey, "0.2.0").pick(), null);
  assert.deepEqual(readdirSync(dir).filter((f) => /^\d/.test(f)), []);
});

test("a version that does not come up gives way to the one before it, and is not tried again", () => {
  shelf.put(update("0.1.4"), "0.1.4");
  shelf.good("0.1.4");
  shelf.put(update("0.1.5"), "0.1.5");
  for (let i = 0; i < 3; i++) {
    assert.equal(shelf.pick()?.version, "0.1.5");
    shelf.begun("0.1.5");
  }
  assert.equal(shelf.pick()?.version, "0.1.4");
  assert.equal(shelf.has("0.1.5"), "bad");
  // One that says so itself needs no three tries.
  shelf.bad("0.1.4");
  assert.equal(shelf.pick(), null);
  shelf.put(update("0.1.6"), "0.1.6");
  for (let i = 0; i < 9; i++) {
    assert.equal(shelf.pick()?.version, "0.1.6");
    shelf.begun("0.1.6");
    shelf.good("0.1.6");
  }
});

test("only the version in use and the one before it are kept", () => {
  for (const v of ["0.1.4", "0.1.5", "0.1.6", "0.1.7"]) shelf.put(update(v), v);
  shelf.good("0.1.7");
  assert.deepEqual(readdirSync(dir).filter((f) => /^\d/.test(f)).sort(), ["0.1.6", "0.1.7"]);
});

test("a small update is fetched by itself, and people are only sent to the download page when there is none for them", async () => {
  let tag = "v0.1.3";
  let file: Buffer | number = 404;
  let asked = 0;
  const github: Server = createServer((req, res) => {
    if (req.url === "/releases/latest") return void res.writeHead(302, { location: `https://github.com/imdewan/koel/releases/tag/${tag}` }).end();
    asked++;
    assert.equal(req.url, `/releases/download/${tag}/Koel-update.bin`);
    if (typeof file === "number") res.writeHead(file).end();
    else res.writeHead(200).end(file);
  });
  await new Promise<void>((done) => github.listen(0, "127.0.0.1", done));
  const heard: Version[] = [];
  const make = () => new Updates("0.1.3", (v) => heard.push(v), shelf, `http://127.0.0.1:${(github.address() as AddressInfo).port}/releases/latest`);
  let u = make();
  assert.deepEqual(await u.check(), { current: "0.1.3" });
  assert.equal(asked, 0);

  tag = "v0.1.4";
  assert.deepEqual(await u.check(), { current: "0.1.3", next: "0.1.4" });

  tag = "v0.1.5";
  file = update("0.1.5");
  // Two at once are one.
  await Promise.all([u.check(), u.check()]);
  assert.deepEqual(u.now, { current: "0.1.3", next: "0.1.5", ready: true });
  assert.equal(asked, 2);
  await u.check();
  assert.equal(asked, 2, "what is here is not fetched again");
  assert.deepEqual(heard.at(-1), { current: "0.1.3", next: "0.1.5", ready: true });
  assert.equal(heard.length, 2);

  // Something that is not from Koel: nobody is told to get it.
  tag = "v0.1.6";
  file = update("0.1.6", stranger.privateKey);
  await assert.rejects(u.check(), /not signed by Koel/);
  assert.equal(heard.length, 2);

  // Needs a newer Electron, and so a full install.
  tag = "v0.1.7";
  file = update("0.1.7", koel.privateKey, LEVEL + 1);
  assert.deepEqual(await u.check(), { current: "0.1.3", next: "0.1.7" });

  // A bad moment says nothing. A lasting one sends people to the download page.
  tag = "v0.1.8";
  file = 503;
  u = make();
  await assert.rejects(u.check(), /503/);
  await assert.rejects(u.check(), /503/);
  assert.deepEqual(await u.check(), { current: "0.1.3", next: "0.1.8" });
  file = update("0.1.8");
  assert.deepEqual(await u.check(), { current: "0.1.3", next: "0.1.8", ready: true });
  // It was started, and did not work.
  shelf.bad("0.1.8");
  assert.deepEqual(await make().check(), { current: "0.1.3", next: "0.1.8" });
  github.close();
  github.closeAllConnections();
});
