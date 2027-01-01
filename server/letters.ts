import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import type { AgentScope } from "../shared/types.ts";
import type { Db } from "./db/index.ts";

/**
 * Koel's own emails: a welcome, codes, and a word whenever something happens to somebody's login that they should
 * know about. Never news or ads, so there is nothing to unsubscribe from. None of them can hold a link that lets
 * somebody in, because nobody but the owner can open a vault.
 */
export type Letter = { to: string; subject: string; text: string; html: string };
export type Postman = (letter: Letter) => Promise<void>;

/** Any mail service with SMTP will do. Without one, Koel sends no emails and asks for no codes. */
export function envPostman(env: Record<string, string | undefined> = process.env): Postman | undefined {
  const { KOEL_SMTP_URL: url, KOEL_MAIL_FROM: from } = env;
  if (!url || !from) return undefined;
  const here = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);
  const transport = nodemailer.createTransport({ url, requireTLS: !here && !url.startsWith("smtps:"), connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, disableFileAccess: true, disableUrlAccess: true });
  return async ({ to, ...letter }) => {
    await transport.sendMail({ ...letter, from, to: { name: "", address: to }, headers: { "Auto-Submitted": "auto-generated" } });
  };
}

/* How they look */

type Picture = "moon" | "key" | "lock" | "gone";
type Content = {
  /** Shown in the list of mail, next to the subject. */
  hint: string;
  picture?: Picture;
  title: string;
  code?: string;
  lines: string[];
  steps?: [title: string, text: string][];
  facts?: [name: string, value: string][];
  button?: { text: string; path: string };
  /** What to do if somebody else was behind it. */
  ifNot?: string;
};

const OURS = "https://koel.email";
const safe = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** A name that somebody else chose: one line, and nothing a mail program would turn into a link. */
const tame = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/[:/@<>]+/g, " ").replace(/\.(?=\S)/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);

const STYLE = `@media (prefers-color-scheme:dark){.bg{background:#0a0a0a!important}.ink{color:#ededed!important}.soft{color:#a6a6a6!important}.box{background:#1a1a1a!important}.btn{background:#fafafa!important;color:#0a0a0a!important}.line{border-color:#2a2a2a!important}}@media (max-width:480px){.code{font-size:34px!important}.pad{padding:24px 18px 32px!important}}`;
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function html(c: Content, home: string): string {
  const p = (text: string, more = "") => `<p class="ink" style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#1a1a1a;${more}">${text}</p>`;
  const image = (name: string) => (home ? `${home}/${name}` : "");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${safe(c.title)}</title><style>:root{color-scheme:light dark}${STYLE}</style></head>
<body class="bg" style="margin:0;padding:0;background:#ffffff;${FONT}">
<div style="display:none;max-height:0;overflow:hidden">${safe(c.hint)}${"&#8199;&#847; ".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background:#ffffff"><tr><td align="center" class="pad" style="padding:36px 20px 44px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left"><tr><td style="${FONT}">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr>${home ? `<td style="padding-right:10px"><img src="${image("icon-192.png")}" width="30" height="30" alt="" style="display:block;border-radius:7px"></td>` : ""}<td class="ink" style="${FONT};font-size:17px;font-weight:600;color:#1a1a1a">Koel</td></tr></table>
${c.picture && home ? `<img src="${image(`mail/${c.picture}.png`)}" width="560" alt="" style="display:block;width:100%;max-width:560px;height:auto;border-radius:16px;margin:0 0 32px;background:#0a0a0a">` : ""}
<h1 class="ink" style="margin:0 0 14px;font-size:28px;line-height:1.15;font-weight:600;letter-spacing:-.025em;color:#0a0a0a">${safe(c.title)}</h1>
${c.code ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 24px"><tr><td class="box code ink" align="center" style="padding:24px 10px;background:#f3f3f3;border-radius:14px;font:600 42px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.16em;text-indent:.16em;color:#0a0a0a">${c.code}</td></tr></table>` : ""}
${c.lines.map((l) => p(safe(l))).join("\n")}
${c.facts ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px">${c.facts.map(([k, v]) => `<tr><td class="soft" style="${FONT};padding:4px 22px 4px 0;font-size:15px;color:#666666;vertical-align:top">${safe(k)}</td><td class="ink" style="${FONT};padding:4px 0;font-size:15px;color:#1a1a1a">${safe(v)}</td></tr>`).join("")}</table>` : ""}
${c.steps ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px">${c.steps.map(([t, x]) => `<tr><td class="line" style="${FONT};padding:16px 0;border-top:1px solid #e6e6e6"><p class="ink" style="margin:0 0 3px;font-size:16px;line-height:1.4;font-weight:600;color:#0a0a0a">${safe(t)}</p><p class="soft" style="margin:0;font-size:15px;line-height:1.5;color:#555555">${safe(x)}</p></td></tr>`).join("")}</table>` : ""}
${c.button && home ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 28px"><tr><td class="btn" bgcolor="#0a0a0a" style="background:#0a0a0a;border-radius:11px"><a href="${home}${c.button.path}" class="btn" style="display:inline-block;padding:14px 24px;${FONT};font-size:16px;font-weight:500;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:11px">${safe(c.button.text)}</a></td></tr></table>` : ""}
${c.ifNot ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px"><tr><td class="box" style="padding:18px 20px;background:#f3f3f3;border-radius:14px"><p class="ink" style="margin:0 0 4px;${FONT};font-size:15px;font-weight:600;line-height:1.5;color:#0a0a0a">If this was not you</p><p class="ink" style="margin:0;${FONT};font-size:15px;line-height:1.5;color:#1a1a1a">${safe(c.ifNot)}</p></td></tr></table>` : ""}
<p class="soft line" style="margin:20px 0 0;padding:18px 0 0;border-top:1px solid #e6e6e6;font-size:13px;line-height:1.55;color:#666666">${safe(FOOT)}${home === OURS ? `<br><a href="${home}" class="soft" style="color:#666666">koel.email</a> &nbsp; <a href="${home}/privacy" class="soft" style="color:#666666">Privacy</a> &nbsp; <a href="${home}/security" class="soft" style="color:#666666">Security</a>` : ""}</p>
</td></tr></table></td></tr></table></body></html>`;
}

const FOOT = "Koel only writes to you about your login. No ads, no newsletter.";

function text(c: Content, home: string): string {
  return [
    c.title, c.code, ...c.lines, c.facts?.map(([k, v]) => `${k}: ${v}`).join("\n"), c.steps?.map(([t, x], i) => `${i + 1}. ${t}\n   ${x}`).join("\n\n"),
    c.button && home && `${c.button.text}: ${home}${c.button.path}`, c.ifNot && `If this was not you: ${c.ifNot}`, `-- \n${FOOT}${home === OURS ? `\n${home}` : ""}`,
  ].filter(Boolean).join("\n\n") + "\n";
}

/* What they say */

const MAY: Record<AgentScope, string> = { read: "Read and search mail", draft: "Write drafts", organize: "Organise mail", send: "Send mail" };
const SAFE_NOW = "Change the passwords of your email accounts with their providers now, because whoever did this could open them in Koel.";

/** Every email, by what it is about. `home` is where this Koel can be reached, without a slash at the end. */
export function letters(home: string) {
  const write = (to: string, subject: string, c: Content): Letter => ({ to, subject, text: text(c, home), html: html(c, home) });
  const open = { text: "Open Koel", path: "/app" };
  return {
    welcome: (to: string, again = false) => write(to, again ? "Your new Koel login is ready" : "Welcome to Koel", {
      hint: "Four things worth doing first.", picture: "moon", title: again ? "A fresh start" : "Welcome to Koel",
      lines: [
        again ? "Your old login and its vault are erased, and the new one is ready. Your mail is where it always was, with your email providers." : "Your login is ready. These four things are worth doing first.",
      ],
      steps: [
        ["Add your accounts", "Gmail, Outlook, iCloud or any other address with IMAP. Their mail arrives in one place."],
        ["Keep work and private apart", "Put each account in a profile. You see one at a time, or everything together."],
        ["Press ⌘K, or Ctrl K on Windows and Linux", "It finds mail and does nearly everything else, without the mouse."],
        ["Check that your recovery key is safe", "It gets you back in if you forget your master password, and so does a passkey, which you can add in Settings, under Security. We have no copy of either."],
      ],
      button: open,
    }),
    code: (to: string, code: string) => write(to, `${code} is your Koel code`, {
      hint: "It works for 10 minutes.", title: "Your code", code,
      lines: ["Type this code in Koel to finish making your login. It works for 10 minutes.", "If you did not ask for it, you can ignore this email."],
    }),
    erase: (to: string, code: string) => write(to, `${code} is your code to start over`, {
      hint: "It erases your Koel login. It works for 10 minutes.", title: "Your code to start over", code,
      lines: [
        "This code erases your Koel login and makes a new one. Your list of accounts, profiles, snippets, reminders and settings will be gone for good. Your mail stays with your email providers.",
        "It works for 10 minutes. If you did not ask for it, do not give it to anybody. Nothing happens without it.",
      ],
    }),
    taken: (to: string) => write(to, "You already have a Koel login", {
      hint: "Nothing was changed.", title: "You already have a login",
      lines: [
        "Somebody, probably you, tried to make a Koel login with this address. There is one already, so nothing was changed.",
        'If you lost your password, choose "Forgot it?" where you sign in. If this was not you, you can ignore this email.',
      ],
      button: { text: "Sign in", path: "/app" },
    }),
    password: (to: string) => write(to, "Your Koel master password was changed", {
      hint: "Your other devices are signed out.", picture: "lock", title: "Your master password was changed",
      lines: ["From now on only the new one opens Koel. Your other devices are signed out, and your old recovery key no longer works. Keep the new one somewhere safe."],
      ifNot: `${SAFE_NOW} Then choose "Forgot it?" where you sign in and start over, with a code sent to this address.`,
    }),
    newKey: (to: string) => write(to, "You have a new Koel recovery key", {
      hint: "The old one no longer works.", picture: "key", title: "You have a new recovery key",
      lines: ["The old one no longer works, so you can throw it away. Keep the new one somewhere safe: we have no copy of it. Your other devices are signed out."],
      ifNot: `${SAFE_NOW} Then sign in to Koel and change your master password in Settings, under Security. If it no longer works, choose "Forgot it?" and start over.`,
    }),
    reset: (to: string) => write(to, "Your Koel password was reset with your recovery key", {
      hint: "Somebody used your recovery key to get back in.", picture: "key", title: "Your recovery key was used",
      lines: ["Somebody opened your Koel login with its recovery key, to choose a new master password.", "If this was you, keep the new recovery key that Koel showed you. The old one stops working as soon as the new password is set."],
      ifNot: `${SAFE_NOW} Then choose "Forgot it?" where you sign in and start over, with a code sent to this address.`,
    }),
    device: (to: string, device: string, when: string) => write(to, "New sign-in to your Koel login", {
      hint: `${device}, ${when}`, picture: "lock", title: "New sign-in to Koel",
      lines: ["Your login was used on a device or browser that Koel has not seen before. If this was you, there is nothing to do."],
      facts: [["With", device], ["When", when]],
      ifNot: "Change your master password in Settings, under Security. That signs out every other device. Then change the passwords of your email accounts with their providers.",
    }),
    agent: (to: string, name: string, scopes: AgentScope[]) => write(to, `${tame(name) || "An agent"} can now use your mail in Koel`, {
      hint: scopes.map((s) => MAY[s]).join(", "), picture: "key", title: `${tame(name) || "An agent"} has a key`,
      lines: ["A new agent is connected to your Koel. This is what it may do:"],
      facts: (Object.keys(MAY) as AgentScope[]).map((s) => [MAY[s], scopes.includes(s) ? "Yes" : "No"]),
      ifNot: "Open Koel, go to Settings, then Agents, and disconnect it. Then change your master password under Security.",
      button: open,
    }),
    google: (to: string, on: boolean) => write(to, on ? "You can now sign in to Koel with Google" : "Google sign-in was removed from your Koel login", {
      hint: on ? "Your master password is still needed to open your mail." : "Your email and master password still work.", picture: "lock", title: on ? "Google sign-in is on" : "Google sign-in is off",
      lines: [on ? "A Google account was added to your Koel login. It shows who you are, but cannot open your mail: that still takes your master password." : "The Google account that was joined to your Koel login can no longer be used to sign in. Your email and master password still work."],
      ifNot: "Change your master password in Settings, under Security. That signs out every other device.",
    }),
    passkey: (to: string, on: boolean, name: string) => write(to, on ? "A passkey was added to your Koel login" : "A passkey was removed from your Koel login", {
      hint: on ? "It can sign you in and open your mail." : "It can no longer sign you in.", picture: "key", title: on ? "You have a new passkey" : "A passkey was removed",
      lines: [on ? `The passkey “${name}” can now sign you in to Koel and open your mail, without your master password.` : `The passkey “${name}” no longer opens Koel. You may still see it in the app that keeps your passkeys, where you can delete it too.`],
      ifNot: on ? "Open Koel, go to Settings, then Security, and remove it. Then change your master password, which signs out every other device." : "Change your master password in Settings, under Security. That signs out every other device.",
    }),
    gone: (to: string) => write(to, "Your Koel login is deleted", {
      hint: "Your vault, agents and settings are gone.", picture: "gone", title: "Your login is deleted",
      lines: ["Your vault, your agents and your settings are removed from our server. Your email accounts themselves were not touched, and your mail is still with your providers.", "Should you ever come back, you start with an empty Koel."],
      ifNot: SAFE_NOW,
    }),
  };
}

/* Sending them */

/** "Firefox on Windows", as far as a browser says so itself. */
export function deviceOf(agent = ""): string {
  const app = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\/|FxiOS\//.test(agent) ? "Firefox" : /Chrome\/|CriOS\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "";
  const on = /iPhone/.test(agent) ? "an iPhone" : /iPad/.test(agent) ? "an iPad" : /Android/.test(agent) ? "Android" : /Macintosh/.test(agent) ? "a Mac" : /Windows/.test(agent) ? "Windows" : /CrOS/.test(agent) ? "a Chromebook" : /Linux/.test(agent) ? "Linux" : "";
  if (!app) return "An app that is not a browser, such as Koel for your computer";
  return on ? `${app} on ${on}` : app;
}

export type Notices = {
  welcome(email: string, again: boolean): Promise<void>;
  password(userId: string, keyOnly: boolean): Promise<void>;
  reset(email: string): Promise<void>;
  device(email: string, agent: string | undefined): Promise<void>;
  agent(userId: string, name: string, scopes: AgentScope[]): Promise<void>;
  google(userId: string, on: boolean): Promise<void>;
  passkey(userId: string, on: boolean, name: string): Promise<void>;
  gone(email: string): Promise<void>;
};
/** Lets an email go out after the answer has been given. Resolves at once if the server can do that. */
export type Later = (work: Promise<void>) => Promise<void> | void;

/** An email that does not arrive must never stop what it is about, so none of these can fail. */
export function createNotices({ q, t }: Db, post: Postman, home = "", later: Later = () => {}): Notices {
  const say = letters(home);
  const send = async (make: () => Promise<Letter | null> | Letter | null): Promise<void> => {
    const work = (async () => {
      const letter = await make();
      if (letter) await post(letter);
    })().catch((err: unknown) => console.error("an email could not be sent:", (err as { code?: string }).code ?? (err as Error).name));
    await later(work);
  };
  const emailOf = async (userId: string): Promise<string | undefined> => (await q.select({ email: t.users.email }).from(t.users).where(eq(t.users.id, userId)))[0]?.email;
  const to = (userId: string, write: (email: string) => Letter) => send(async () => {
    const email = await emailOf(userId);
    return email ? write(email) : null;
  });
  return {
    welcome: (email, again) => send(() => say.welcome(email, again)),
    password: (userId, keyOnly) => to(userId, keyOnly ? say.newKey : say.password),
    reset: (email) => send(() => say.reset(email)),
    device: (email, agent) => {
      const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(new Date());
      return send(() => say.device(email, deviceOf(agent), `${when} UTC`));
    },
    agent: (userId, name, scopes) => to(userId, (email) => say.agent(email, name, scopes)),
    google: (userId, on) => send(async () => {
      // Somebody who starts with Google has no vault yet. Their first email is the welcome.
      const [vault] = await q.select({ userId: t.vaults.userId }).from(t.vaults).where(eq(t.vaults.userId, userId));
      const email = vault && (await emailOf(userId));
      return email ? say.google(email, on) : null;
    }),
    passkey: (userId, on, name) => to(userId, (email) => say.passkey(email, on, name)),
    gone: (email) => send(() => say.gone(email)),
  };
}
