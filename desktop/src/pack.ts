import { createHash, createPublicKey, type KeyObject, sign, verify } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

/**
 * A small update: the app's own code and pages in one file, without Electron around them.
 * It starts with a signature, then a sheet that lists every file with its hash, then the files. Nothing behind
 * the signature is looked at before the signature has been checked.
 */
export type Sheet = {
  /** The version of Koel in this file. */
  version: string;
  /** The level of the starter it needs, see `LEVEL`. */
  level: number;
  files: { path: string; size: number; hash: string }[];
  /** Of the compressed files, so that they can be checked before they are unpacked. */
  body: string;
};
export type Opened = { sheet: Sheet; /** The sheet as it was signed, to be checked again at every start. */ text: Buffer; signature: Buffer; files: Map<string, Buffer> };

/**
 * What the installed part of the app offers to the part that updates itself. Raise it when an update needs something
 * only a full install brings: a newer Electron, or a change in `loader.ts`. Older apps then ask people to install Koel again.
 */
export const LEVEL = 1;
export const VERSION_LIKE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const MAX = 200 * 1024 * 1024;
const PATH = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._@ -]+(\/[A-Za-z0-9._@ -]+)*$/;
/** So that a signature made for anything else can never be passed off as one of these. */
const ABOUT = Buffer.from("koel update 1\n");

export const hashOf = (data: Buffer): string => createHash("sha256").update(data).digest("hex");
export const publicKey = (text: string): KeyObject => createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });

export function pack(files: Map<string, Buffer>, version: string, key: KeyObject, level = LEVEL): Buffer {
  const list = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const all = Buffer.concat(list.map(([, data]) => data));
  const body = brotliCompressSync(all, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: all.length } });
  const sheet: Sheet = { version, level, files: list.map(([path, data]) => ({ path, size: data.length, hash: hashOf(data) })), body: hashOf(body) };
  const text = Buffer.from(JSON.stringify(sheet));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(text.length);
  return Buffer.concat([sign(null, Buffer.concat([ABOUT, text]), key), size, text, body]);
}

/** The sheet, if Koel signed it. */
export function readSheet(text: Buffer, signature: Buffer, key: KeyObject): Sheet {
  if (signature.length !== 64 || !verify(null, Buffer.concat([ABOUT, text]), key, signature)) throw new Error("This update was not signed by Koel.");
  const sheet = JSON.parse(text.toString("utf8")) as Sheet;
  if (!VERSION_LIKE.test(sheet.version) || !Number.isInteger(sheet.level) || !sheet.files.length || !sheet.files.every((f) => PATH.test(f.path) && Number.isInteger(f.size) && f.size >= 0)) throw new Error("This update is not put together properly.");
  return sheet;
}

export function unpack(data: Buffer, key: KeyObject): Opened {
  if (data.length < 68) throw new Error("This update is not complete.");
  const signature = data.subarray(0, 64);
  const end = 68 + data.readUInt32BE(64);
  const text = data.subarray(68, end);
  const sheet = readSheet(text, signature, key);
  const body = data.subarray(end);
  const total = sheet.files.reduce((n, f) => n + f.size, 0);
  if (hashOf(body) !== sheet.body || total > MAX) throw new Error("This update is not complete.");
  const all = brotliDecompressSync(body, { maxOutputLength: total || 1 });
  const files = new Map<string, Buffer>();
  let at = 0;
  for (const f of sheet.files) {
    const part = all.subarray(at, (at += f.size));
    if (hashOf(part) !== f.hash) throw new Error("This update is not complete.");
    files.set(f.path, part);
  }
  return { sheet, text, signature, files };
}
