/**
 * Makes the small update that installed desktop apps fetch by themselves. Run it on your own computer, never on GitHub:
 * whoever holds the key can change Koel on everybody's computer.
 *
 *   node scripts/update.ts key      once: makes the key and puts it in this Mac's keychain
 *   node scripts/update.ts          signs desktop/build, for the version tag that is checked out
 */
import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pack, publicKey, unpack } from "../desktop/src/pack.ts";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const NAME = "koel-update-key";
const PUB = "desktop/update.pub";
const run = (cmd: string, args: string[], input?: string) => execFileSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] }).trim();
const stored = (): string | null => {
  if (process.env.KOEL_UPDATE_KEY) return process.env.KOEL_UPDATE_KEY;
  try {
    return run("security", ["find-generic-password", "-s", NAME, "-w"]);
  } catch {
    return null;
  }
};

if (process.argv[2] === "key") {
  if (stored() || existsSync(PUB)) throw new Error("There is a key already. A new one would cut off every app that is installed now.");
  const made = generateKeyPairSync("ed25519");
  const secret = made.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  // Through standard input, so the key never shows up in the list of running programs.
  run("security", ["-i"], `add-generic-password -a koel -s ${NAME} -l "Koel update key" -w "${secret}"\n`);
  if (stored() !== secret) throw new Error("The keychain did not keep the key.");
  writeFileSync(PUB, `${made.publicKey.export({ format: "der", type: "spki" }).toString("base64")}\n`);
  console.log(`The key is in the keychain as "${NAME}". Its public half is in ${PUB}.`);
  process.exit();
}

const { version } = JSON.parse(readFileSync("desktop/package.json", "utf8")) as { version: string };
// What goes out to everybody is exactly what is public under that tag.
if (run("git", ["status", "--porcelain"])) throw new Error("There are changes that are not committed.");
if (run("git", ["rev-parse", "HEAD"]) !== run("git", ["rev-parse", `v${version}^{commit}`])) throw new Error(`Check out v${version} first.`);
const secret = stored();
if (!secret) throw new Error("There is no update key on this computer.");
const key = createPrivateKey({ key: Buffer.from(secret, "base64"), format: "der", type: "pkcs8" });
const pub = publicKey(readFileSync(PUB, "utf8").trim());
if (!createPublicKey(key).equals(pub)) throw new Error("The key on this computer is not the one the apps know.");

const files = collect("desktop/build");
const data = pack(files, version, key);
unpack(data, pub);
mkdirSync("desktop/release", { recursive: true });
writeFileSync("desktop/release/Koel-update.bin", data);
console.log(`desktop/release/Koel-update.bin is ready: Koel ${version}, ${files.size} files, ${(data.length / 1e6).toFixed(1)} MB`);

/** Everything but the parts that stay with the installed app. */
function collect(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.startsWith(".")) continue;
    const path = join(f.parentPath, f.name).slice(dir.length + 1).replaceAll("\\", "/");
    if (path !== "loader.cjs" && path !== "bridge.cjs") out.set(path, readFileSync(join(dir, path)));
  }
  return out;
}
