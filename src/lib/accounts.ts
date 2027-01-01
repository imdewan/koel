import { providerById, providerForDomain, type Provider } from "../../shared/providers.ts";
import { newId, type Account, type Credentials, type Endpoint, type MailAccess } from "../../shared/types.ts";
import { api, type ApiError, type Discovery } from "./api.ts";
import { forgetAccount } from "./mailbox.ts";
import { update, vault } from "./session.ts";
import { syncAccount } from "./sync.ts";
import { ui } from "./ui.ts";

/** Adding, repairing and removing mail accounts. */

export type Setup = { email: string; name: string; provider: Provider | null; label: string; imap: Endpoint; smtp: Endpoint; user: string; sure: boolean; alt?: Pick<MailAccess, "imap" | "smtp">[]; picture?: string; /** Why it can be read but not sent from, in the server's words. */ mute?: string };

/** Work out where an address keeps its mail: known providers at once, everyone else by asking the server. */
export async function findSetup(email: string): Promise<Setup> {
  const [local, domain] = email.trim().toLowerCase().split("@");
  const known = providerForDomain(domain);
  const base = { email: email.trim(), name: "" };
  if (known) return { ...base, provider: known, label: known.name, imap: known.imap!, smtp: known.smtp!, user: email.trim(), sure: true, alt: known.alt };
  const d: Discovery = await api.discover(email.trim());
  return { ...base, provider: providerById(d.provider) ?? null, label: d.name, imap: d.imap, smtp: d.smtp, user: d.user === "local" ? local : email.trim(), sure: d.sure, alt: d.alt };
}

export const passwordFor = (s: Setup, pass: string): string => (s.provider?.method === "app-password" ? pass.replace(/\s+/g, "") : pass);

/** What a provider's tile starts with, before an address is typed. */
export const setupFor = (p: Provider, email: string): Setup => ({ email, name: "", provider: p, label: p.name, imap: p.imap!, smtp: p.smtp!, user: email, sure: true, alt: p.alt });

/** Check that the mailbox really opens before anything is saved. Answers with the servers that let it in. */
export async function tryLogin(s: Setup, auth: Credentials): Promise<Setup> {
  let first: unknown;
  for (const servers of [{ imap: s.imap, smtp: s.smtp }, ...(s.alt ?? [])]) {
    try {
      const { mute } = await api.probe({ ...servers, auth });
      return { ...s, ...servers, ...(mute ? { mute } : {}) };
    } catch (err) {
      first ??= err;
      if ((err as ApiError).code !== "auth" && (err as ApiError).code !== "connect") throw err;
    }
  }
  throw first;
}

export function saveAccount(s: Setup, auth: Credentials, profileId: string, existing?: string): Account {
  const old = vault().accounts.find((a) => a.id === existing) ?? vault().accounts.find((a) => a.email.toLowerCase() === s.email.toLowerCase());
  const account: Account = {
    id: old?.id ?? newId("a"), profileId: old && existing ? old.profileId : profileId, email: s.email, name: s.name || old?.name || "", provider: s.provider?.id ?? "other", signature: old?.signature, ...(s.picture ?? old?.picture ? { picture: s.picture ?? old?.picture } : {}),
    order: old?.order ?? vault().accounts.length, imap: s.imap, smtp: s.smtp, auth, t: Date.now(),
  };
  update((v) => {
    const i = v.accounts.findIndex((a) => a.id === account.id);
    if (i >= 0) v.accounts[i] = account;
    else v.accounts.push(account);
    delete v.gone[account.id];
  });
  ui.set((x) => ({ syncing: { ...x.syncing, [account.id]: undefined } }));
  void syncAccount(account, "full");
  return account;
}

export function removeAccount(id: string): void {
  update((v) => {
    v.gone[id] = Date.now();
    v.accounts = v.accounts.filter((a) => a.id !== id);
    v.reminders = v.reminders.filter((r) => r.accountId !== id);
    v.scheduled = v.scheduled.filter((r) => r.accountId !== id);
  });
  forgetAccount(id);
  if (ui.get().accountId === id) ui.set({ accountId: null });
}

type OAuthResult = { ok?: boolean; state?: string; provider: "google" | "microsoft"; refresh: string; client?: string; email: string; name: string; picture?: string; /** Microsoft only: not an account of a company or a school. */ personal?: boolean; error?: string };

/** Sign in at Google or Microsoft in a small window, and wait for it to report back. */
export async function oauthSignIn(provider: "google" | "microsoft", email: string, signal?: AbortSignal): Promise<OAuthResult> {
  const popup = window.koel ? null : window.open("", "koel-signin", "popup,width=520,height=680");
  const { url } = await api.oauthStart(provider, email).catch((e) => {
    popup?.close();
    throw e;
  });
  if (signal?.aborted) {
    popup?.close();
    throw new DOMException("Cancelled", "AbortError");
  }
  const state = new URL(url).searchParams.get("state");
  if (popup) popup.location.href = url;
  else if (window.koel) window.koel.openExternal(url);
  else window.open(url, "_blank");
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel("koel-oauth");
    const end = (fn: () => void) => {
      channel.close();
      stop?.();
      clearInterval(watch);
      clearTimeout(limit);
      fn();
    };
    const hear = (r: OAuthResult) => {
      if (r.error) return end(() => reject(new Error(r.error)));
      if (r.ok && r.state === state) end(() => resolve(r));
    };
    channel.onmessage = (e) => hear(e.data as OAuthResult);
    // On the desktop the sign-in happens in the person's own browser, and the shell passes the answer on.
    const stop = window.koel?.onSignIn((r) => hear(r as OAuthResult));
    let closedAt = 0;
    const watch = setInterval(() => {
      if (!popup?.closed) return;
      closedAt ||= Date.now();
      if (Date.now() - closedAt > 1500) end(() => reject(new Error("The sign-in window was closed before it finished.")));
    }, 500);
    const limit = setTimeout(() => end(() => reject(new Error("Signing in took too long. Try again."))), 10 * 60_000);
    signal?.addEventListener("abort", () => {
      popup?.close();
      end(() => reject(new DOMException("Cancelled", "AbortError")));
    });
  });
}
