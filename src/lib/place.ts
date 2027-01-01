import { openJson, sealJson } from "../../shared/crypto.ts";
import { compose } from "./outbox.ts";
import { cacheKey, session } from "./session.ts";
import { type Ui, ui } from "./ui.ts";

/**
 * Where somebody is in Koel, so that a reload comes back to it. Kept for this browser tab only, and
 * sealed like everything else on this device: it can hold what they searched for.
 */
type Place = Pick<Ui, "view" | "split" | "filter" | "open" | "settings" | "chat" | "chatWide"> & { writing: string | null };

const KEY = "koel:place";
let last = "";
let timer: ReturnType<typeof setTimeout> | undefined;
let ready = false;

function keep(): void {
  if (!ready || session.get().status !== "open" || session.get().demo) return;
  const { view, split, filter, open, settings, chat, chatWide } = ui.get();
  const place: Place = { view, split, filter, open, settings, chat, chatWide, writing: compose.get().active };
  const now = JSON.stringify(place);
  if (now === last) return;
  last = now;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      sessionStorage.setItem(KEY, await sealJson(cacheKey(), place));
    } catch {
      // Locked meanwhile, or storage is off. Koel then starts at the inbox.
    }
  }, 60);
}
ui.subscribe(keep);
compose.subscribe(keep);

/** The place this tab was in before it was reloaded, if its key still fits. */
export async function lastPlace(): Promise<Place | null> {
  ready = false;
  try {
    const kept = sessionStorage.getItem(KEY);
    return kept ? await openJson<Place>(cacheKey(), kept) : null;
  } catch {
    return null;
  }
}
/** From here on, moving around is remembered. */
export const followPlace = (): void => {
  ready = true;
  keep();
};
export const forgetPlace = (): void => {
  ready = false;
  last = "";
  clearTimeout(timer);
};
