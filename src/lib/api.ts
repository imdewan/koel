import type { Account, Agent, AgentEvent, AiJob, Body, Config, Folder, Header, MailAccess, MailOp, MailOpResult, Outgoing, SyncRequest, SyncResult } from "../../shared/types.ts";
import { b64, random } from "../../shared/crypto.ts";
import type { Kdf } from "../../shared/crypto.ts";
import type { AddOptions, AskOptions } from "./passkeys.ts";

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;
  constructor(message: string, status: number, code?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
  /** True when trying again later could work, so the change should stay queued. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500 || this.code === "session";
  }
  /** Nobody can say yet whether it worked: the answer was lost on the way, or it is still being worked on. */
  get lost(): boolean {
    return this.status === 0 || this.status === 429 || this.code === "sending" || (this.status >= 500 && !this.code);
  }
}

let onRenewed: (accountId: string, refresh: string) => void = () => {};
let onExpired: () => void = () => {};
export const whenExpired = (fn: () => void): void => void (onExpired = fn);
export const whenRenewed = (fn: typeof onRenewed): void => void (onRenewed = fn);

async function request(method: string, path: string, data?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { "x-koel": "1", ...(data === undefined ? {} : { "content-type": "application/json" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal,
      credentials: "same-origin",
    });
  } catch (err) {
    if (signal?.aborted) throw signal.reason;
    throw new ApiError("You seem to be offline.", 0);
  }
  if (!res.ok && res.status !== 204) {
    const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    // The desktop app has its own server inside, which answers even when nothing else does.
    if (json.code === "offline") throw new ApiError("You seem to be offline.", 0);
    if (json.code === "session" || (res.status === 401 && /^\/api\/(vault|agents)/.test(path))) onExpired();
    throw new ApiError(json.error ?? "The server did not answer properly. Try again.", res.status, json.code, json);
  }
  return res;
}

const post = async <T>(path: string, data: unknown, signal?: AbortSignal): Promise<T> => (await request("POST", path, data, signal)).json();

/** Only what the mail server needs. Names, signatures and profiles stay here. */
const accessOf = (a: MailAccess): MailAccess => ({ imap: a.imap, smtp: a.smtp, auth: a.auth });

async function mail<T>(a: Account, path: string, data: object, signal?: AbortSignal): Promise<T> {
  const res = await request("POST", `/api/mail/${path}`, { access: accessOf(a), ...data }, signal);
  const next = res.headers.get("x-renewed-auth");
  if (next) onRenewed(a.id, next);
  return res.json();
}

/* All accounts are looked at on the same beat, so they share one request. Each gets its answer as soon as its own mail server has given it. */

type Look = { a: Account; folders: SyncRequest[]; done: (r: SyncResult[]) => void; fail: (e: unknown) => void };
type Line = { i: number; results?: SyncResult[]; renewed?: string; error?: string; code?: string; status?: number; said?: string };
let looks: Look[] = [];
function together(a: Account, folders: SyncRequest[]): Promise<SyncResult[]> {
  return new Promise((done, fail) => {
    if (looks.push({ a, folders, done, fail }) === 1) setTimeout(() => { const all = looks; looks = []; for (let i = 0; i < all.length; i += 20) void lookAt(all.slice(i, i + 20)); }, 10);
  });
}
async function lookAt(jobs: Look[]): Promise<void> {
  const open = new Set(jobs);
  const take = (text: string) => {
    if (!text.trim()) return;
    const line = JSON.parse(text) as Line;
    const job = jobs[line.i];
    open.delete(job);
    if (line.renewed) onRenewed(job.a.id, line.renewed);
    if (line.results) job.done(line.results);
    else job.fail(new ApiError(line.error ?? "The server did not answer properly. Try again.", line.status ?? 502, line.code, line));
  };
  try {
    const res = await request("POST", "/api/mail/syncs", { jobs: jobs.map(({ a, folders }) => ({ access: accessOf(a), folders })) });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new ApiError("You seem to be offline.", 0); });
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      lines.forEach(take);
    }
    take(rest);
    for (const job of open) job.fail(new ApiError("The server did not answer properly. Try again.", 502));
  } catch (err) {
    for (const job of open) job.fail(err);
  }
}

export type Discovery = { provider: string; name: string; imap: MailAccess["imap"]; smtp: MailAccess["smtp"]; user: "email" | "local"; method: string; sure: boolean; alt?: Pick<MailAccess, "imap" | "smtp">[] };
export type Picture = { src: string; logo?: true; mark?: { owner: string; by: string; trademark: boolean } };
export type RemoteTerms = { text?: string; from?: string; to?: string; subject?: string; after?: number; before?: number; unread?: boolean; starred?: boolean; attachment?: boolean };

/** Everything the app asks of a mailbox. The demo swaps in its own version of this. */
export type MailApi = {
  folders(a: Account): Promise<Folder[]>;
  sync(a: Account, folders: SyncRequest[]): Promise<SyncResult[]>;
  older(a: Account, path: string, before: number, limit: number, uids?: number[]): Promise<{ headers: Header[]; done: boolean }>;
  bodies(a: Account, path: string, uids: number[], ahead?: boolean): Promise<Body[]>;
  part(a: Account, path: string, uid: number, part: string): Promise<Blob>;
  ops(a: Account, ops: MailOp[]): Promise<MailOpResult[]>;
  search(a: Account, terms: RemoteTerms, limit: number): Promise<{ path: string; headers: Header[] }[]>;
  send(a: Account, message: Outgoing, fileSent: boolean): Promise<{ messageId: string; filed: boolean }>;
  draft(a: Account, message: Outgoing, replace?: { path: string; uid: number }): Promise<{ path: string; uid?: number; messageId: string }>;
  unsubscribe(url: string): Promise<{ ok: boolean }>;
  pictures(people: { h: string; d?: string }[]): Promise<Record<string, Picture | null>>;
};

const CHUNK = 2_400_000;
const INLINE_LIMIT = 2_500_000;

/** Hosted servers cap a request at a few megabytes, so big files go up in encrypted pieces first. */
async function uploadLarge(message: Outgoing): Promise<Outgoing> {
  const total = message.attachments.reduce((n, a) => n + a.data.length, 0);
  if (total <= INLINE_LIMIT || api.config?.mode === "desktop") return message;
  const attachments = await Promise.all(
    message.attachments.map(async (a) => {
      const bytes = Uint8Array.from(atob(a.data), (ch) => ch.charCodeAt(0));
      const raw = random(32);
      const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
      const id = b64(random(15));
      const parts = Math.max(1, Math.ceil(bytes.length / CHUNK));
      for (let idx = 0; idx < parts; idx++) {
        const iv = random(12);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes.subarray(idx * CHUNK, (idx + 1) * CHUNK)));
        const box = new Uint8Array(12 + ct.length);
        box.set(iv);
        box.set(ct, 12);
        let s = "";
        for (let i = 0; i < box.length; i += 0x8000) s += String.fromCharCode(...box.subarray(i, i + 0x8000));
        await post("/api/mail/upload", { id, idx, data: btoa(s) });
      }
      return { ...a, data: "", upload: { id, key: b64(raw), parts } };
    }),
  );
  return { ...message, attachments };
}

const live: MailApi = {
  folders: async (a) => (await mail<{ folders: Folder[] }>(a, "folders", {})).folders,
  sync: (a, folders) => together(a, folders),
  older: (a, path, before, limit, uids) => mail(a, "older", { path, before, limit, uids }),
  bodies: async (a, path, uids, ahead) => (await mail<{ bodies: Body[] }>(a, "bodies", { path, uids, ahead })).bodies,
  part: async (a, path, uid, part) => (await request("POST", "/api/mail/part", { access: accessOf(a), path, uid, part })).blob(),
  ops: async (a, ops) => (await mail<{ results: MailOpResult[] }>(a, "ops", { ops })).results,
  search: async (a, terms, limit) => (await mail<{ results: { path: string; headers: Header[] }[] }>(a, "search", { terms, limit })).results,
  send: async (a, message, fileSent) => mail(a, "send", { message: await uploadLarge(message), fileSent }),
  draft: async (a, message, replace) => mail(a, "draft", { message: await uploadLarge(message), replace }),
  unsubscribe: (url) => post("/api/mail/unsubscribe", { url }),
  pictures: async (people) => (await post<{ pictures: Record<string, Picture | null> }>("/api/mail/pictures", { people })).pictures,
};

type Opened = { wrapped: string; vault: string; version: number };
/** Who this browser is signed in as. `login` is missing until a master password has been chosen. */
export type Passkey = { id: string; name: string; wrapped: string; createdAt: number; lastUsed: number | null };
export type Me = { email: string; google: boolean; login?: Opened & { kdf: Kdf } };

export const api = {
  config: null as Config | null,
  mail: live,
  useMail(next: MailApi | null): void {
    api.mail = next ?? live;
  },
  async loadConfig(): Promise<Config> {
    const res = await fetch("/api/config");
    api.config = (await res.json()) as Config;
    return api.config;
  },
  discover: (email: string) => post<Discovery>("/api/mail/discover", { email }),
  probe: (access: MailAccess) => post<{ folders: Folder[]; /** Why this mailbox can be read but not sent from. */ mute?: string }>("/api/mail/probe", { access: accessOf(access) }),
  params: async (email: string) => (await post<{ kdf: Kdf }>("/api/auth/params", { email })).kdf,
  /** Emails a code to this address. `over` is for erasing the login that is there. */
  sendCode: (email: string, over: boolean) => post("/api/auth/code", { email, over }),
  register: (data: object) => post<{ version: number }>("/api/auth/register", data),
  me: async () => (await request("GET", "/api/auth/me")).json() as Promise<Me>,
  google: (join: boolean) => post<{ url: string }>("/api/auth/google", { join }),
  leaveGoogle: () => request("DELETE", "/api/auth/google"),
  setup: (data: object) => post<{ version: number }>("/api/auth/setup", data),
  login: (email: string, authKey: string) => post<Opened>("/api/auth/login", { email, authKey }),
  recover: (email: string, recoveryAuth: string) => post<{ recoveryWrapped: string; vault: string; version: number }>("/api/auth/recover", { email, recoveryAuth }),
  changePassword: (data: object) => post("/api/auth/password", data),
  passkeys: async () => ((await (await request("GET", "/api/auth/passkeys")).json()) as { passkeys: Passkey[] }).passkeys,
  passkeyToAdd: () => post<AddOptions>("/api/auth/passkeys/options", {}),
  addPasskey: (data: object) => post<Passkey>("/api/auth/passkeys", data),
  renamePasskey: (id: string, name: string) => request("PUT", `/api/auth/passkeys/${encodeURIComponent(id)}`, { name }),
  removePasskey: (id: string) => request("DELETE", `/api/auth/passkeys/${encodeURIComponent(id)}`),
  /** The question a passkey answers. With `prove` it is about the person who is signed in. */
  passkeyToAsk: (prove: boolean) => post<AskOptions>("/api/auth/passkey/options", { prove }),
  passkeyLogin: (response: object) => post<Opened & { email: string; kdf: Kdf; key: string }>("/api/auth/passkey", { response }),
  logout: () => post("/api/auth/logout", {}),
  deleteLogin: (authKey: string) => post("/api/auth/delete", { authKey }),
  async getVault(since: number): Promise<{ version: number; data: string } | null> {
    const res = await request("GET", `/api/vault?since=${since}`);
    return res.status === 204 ? null : res.json();
  },
  async putVault(base: number, data: string): Promise<{ version: number; clash?: string }> {
    try {
      return await (await request("PUT", "/api/vault", { base, data })).json();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const now = err.data as { version: number; data: string };
        return { version: now.version, clash: now.data };
      }
      throw err;
    }
  },
  /** Answers arrive line by line. With a key of the person's own, the desktop app asks the company behind it directly. */
  ai: (job: AiJob, data: object, own: boolean, signal: AbortSignal) => request("POST", `/api/ai/${own ? "own/" : ""}${job}`, data, signal),
  aiModels: async (provider: string, key: string) => (await post<{ models: string[] }>("/api/ai/own/models", { provider, key })).models,
  aiUsage: async () => (await request("GET", "/api/ai/usage")).json() as Promise<{ used: number; most: number; resetAt: number | null; model: string | null }>,
  oauthStart: (provider: string, email: string) => post<{ url: string }>("/api/oauth/start", { provider, email }),
  agents: async () => (await request("GET", "/api/agents")).json() as Promise<{ agents: Agent[]; events: AgentEvent[] }>,
  addAgent: (data: object) => post<{ id: string }>("/api/agents", data),
  updateAgent: (id: string, data: object) => request("PATCH", `/api/agents/${id}`, data),
  removeAgent: (id: string) => request("DELETE", `/api/agents/${id}`),
  agentClient: async (id: string, redirect: string) =>
    (await request("GET", `/api/agents/client?${new URLSearchParams({ id, redirect_uri: redirect })}`)).json() as Promise<{ name: string; verified?: string; returnsTo: string }>,
  approveAgent: (data: object) => post<{ iss: string }>("/api/agents/approve", data),
};
