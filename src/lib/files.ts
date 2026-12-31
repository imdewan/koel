import type { AttachmentInfo } from "../../shared/types.ts";
import { api } from "./api.ts";
import type { Msg } from "./mailbox.ts";
import { vault } from "./session.ts";
import { createStore } from "./store.ts";
import { toast } from "./ui.ts";

/** Attachments being fetched right now, so every place that shows one can say so. */
export const fetching = createStore<{ busy: ReadonlySet<string> }>({ busy: new Set() });
export const fileKey = (m: Msg, f: AttachmentInfo): string => `${m.id}/${f.part}`;

const mark = (key: string, on: boolean) => {
  const busy = new Set(fetching.get().busy);
  if (on) busy.add(key);
  else busy.delete(key);
  fetching.set({ busy });
};

async function fetchFile(m: Msg, f: AttachmentInfo): Promise<Blob | null> {
  const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
  const account = vault().accounts.find((a) => a.id === m.acc);
  const key = fileKey(m, f);
  if (!path || !uid || !account || fetching.get().busy.has(key)) return null;
  mark(key, true);
  try {
    return await api.mail.part(account, path, uid, f.part);
  } catch (err) {
    toast((err as Error).message, { tone: "error" });
    return null;
  } finally {
    mark(key, false);
  }
}

export async function saveFile(m: Msg, f: AttachmentInfo): Promise<void> {
  const blob = await fetchFile(m, f);
  if (!blob) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Only kinds that cannot carry a script open in place. Everything else is saved. */
const SAFE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/;
export const canOpen = (f: AttachmentInfo): boolean => SAFE.test(f.type);

export async function openFile(m: Msg, f: AttachmentInfo): Promise<void> {
  if (!canOpen(f)) return saveFile(m, f);
  const tab = window.magpie ? null : window.open("", "_blank");
  const blob = await fetchFile(m, f);
  if (!blob) return tab?.close();
  if (window.magpie) return window.magpie.openFile(f.name, f.type, await blob.arrayBuffer());
  const url = URL.createObjectURL(new Blob([blob], { type: f.type }));
  if (tab) tab.location.href = url;
  else window.open(url, "_blank");
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}
