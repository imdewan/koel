import type { AttachmentInfo } from "../../shared/types.ts";
import { api } from "./api.ts";
import type { Msg } from "./mailbox.ts";
import { vault } from "./session.ts";
import { toast, ui } from "./ui.ts";

/** A file that can be shown, wherever it comes from: a message, or a draft that is not sent yet. */
export type Shown = { key: string; name: string; type: string; size: number; load(): Promise<Blob> };

/* What was opened lately stays in memory, so that saving it after a look, or looking again without a connection, needs no second download. */
const KEEP = 80 * 1024 * 1024;
const recent = new Map<string, Blob>();
const loading = new Map<string, Promise<Blob>>();

function fetched(key: string, get: () => Promise<Blob>): Promise<Blob> {
  const had = recent.get(key);
  if (had) {
    recent.delete(key);
    recent.set(key, had);
    return Promise.resolve(had);
  }
  let job = loading.get(key);
  if (!job) {
    job = get().then((blob) => {
      recent.set(key, blob);
      let size = [...recent.values()].reduce((n, b) => n + b.size, 0);
      for (const [k, b] of recent) {
        if (size <= KEEP || recent.size === 1) break;
        recent.delete(k);
        size -= b.size;
      }
      return blob;
    }).finally(() => loading.delete(key));
    loading.set(key, job);
  }
  return job;
}
/** Nothing that was opened may outlast the lock. */
export const forgetFiles = (): void => recent.clear();

const attached = (m: Msg, f: AttachmentInfo): Shown => ({
  key: `${m.id}/${f.part}`, name: f.name, type: f.type, size: f.size,
  load: () => fetched(`${m.id}/${f.part}`, async () => {
    const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
    const account = vault().accounts.find((a) => a.id === m.acc);
    if (!path || !uid || !account) throw new Error("This message has moved. Open it again.");
    return api.mail.part(account, path, uid, f.part);
  }),
});

/** Look at a message's attachments, starting with this one. */
export const showFile = (m: Msg, f: AttachmentInfo, among: AttachmentInfo[] = [f]): void => showFiles(among.map((x) => attached(m, x)), among.indexOf(f));
export const showFiles = (files: Shown[], at: number): void => ui.set({ overlay: { kind: "files", files, at: Math.max(0, at) } });

export async function save(f: Shown): Promise<void> {
  try {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await f.load());
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  } catch (err) {
    toast((err as Error).message, { tone: "error" });
  }
}
export const saveFile = (m: Msg, f: AttachmentInfo): Promise<void> => save(attached(m, f));

/** Only kinds that cannot carry a script open outside Koel. Everything else is saved. */
const SAFE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/;
export const canOpen = (f: { type: string }): boolean => SAFE.test(f.type);

/** In the computer's own app for it, or in a tab. */
export async function openOutside(f: Shown): Promise<void> {
  const tab = window.koel ? null : window.open("", "_blank");
  try {
    const blob = await f.load();
    if (window.koel) return window.koel.openFile(f.name, f.type, await blob.arrayBuffer());
    const url = URL.createObjectURL(new Blob([blob], { type: f.type }));
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (err) {
    tab?.close();
    toast((err as Error).message, { tone: "error" });
  }
}

export type Kind = "image" | "pdf" | "text" | "table" | "word" | "sheet" | "slides" | "audio" | "video";
const ENDINGS: [Kind, RegExp][] = [
  ["image", /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/], ["pdf", /\.pdf$/], ["table", /\.(csv|tsv)$/], ["word", /\.(docx|docm|dotx)$/], ["sheet", /\.(xlsx|xlsm|xltx)$/], ["slides", /\.(pptx|pptm|ppsx|potx)$/],
  ["audio", /\.(mp3|m4a|wav|ogg|oga|opus|flac|aac)$/], ["video", /\.(mp4|m4v|webm|mov|ogv)$/],
  ["text", /\.(txt|text|md|markdown|log|json|xml|ya?ml|toml|ini|conf|ics|vcf|srt|vtt|sql|sh|py|js|ts|tsx|jsx|css|html?|java|kt|swift|go|rs|rb|php|c|h|cpp|cs|diff|patch|tex)$/],
];
const TYPES: [Kind, RegExp][] = [
  ["image", /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml|x-icon)/], ["pdf", /^application\/(x-)?pdf/], ["table", /^text\/(csv|tab-separated)/], ["word", /wordprocessingml\.document/], ["sheet", /spreadsheetml\.sheet/], ["slides", /presentationml\.(presentation|slideshow)/],
  ["audio", /^audio\//], ["video", /^video\//], ["text", /^(text\/|application\/(json|xml))/],
];
/** How to show a file. Its name says more than its type, which senders often get wrong. */
export function kindOf(f: { name: string; type: string }): Kind | null {
  const name = f.name.trim().toLowerCase();
  return ENDINGS.find(([, re]) => re.test(name))?.[0] ?? TYPES.find(([, re]) => re.test(f.type.toLowerCase()))?.[0] ?? null;
}
/** The type to hand to the browser, which goes by nothing else. */
export const typeOf = (f: { name: string; type: string }, kind: Kind | null): string => {
  const end = /\.([a-z0-9]+)$/.exec(f.name.trim().toLowerCase())?.[1] ?? "";
  if (kind === "image") return { jpg: "image/jpeg", svg: "image/svg+xml", ico: "image/x-icon" }[end] ?? (f.type.startsWith("image/") ? f.type : `image/${end}`);
  if (kind === "audio") return f.type.startsWith("audio/") ? f.type : ({ mp3: "audio/mpeg", m4a: "audio/mp4" }[end] ?? `audio/${end}`);
  if (kind === "video") return f.type.startsWith("video/") ? f.type : ({ mov: "video/mp4", m4v: "video/mp4" }[end] ?? `video/${end}`);
  return f.type;
};
