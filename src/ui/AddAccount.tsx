import { type ReactNode, useEffect, useRef, useState } from "react";
import { providerById, providerForDomain, type Provider, settingsFor } from "../../shared/providers.ts";
import type { Account, Credentials, Endpoint } from "../../shared/types.ts";
import { MARKS } from "../brand/providers.ts";
import { findSetup, oauthSignIn, passwordFor, saveAccount, type Setup, setupFor, tryLogin } from "../lib/accounts.ts";
import { api, type ApiError } from "../lib/api.ts";
import { GUIDES } from "../lib/guides.ts";
import { leaveDemo, session, vault } from "../lib/session.ts";
import { firstTab } from "../lib/tabs.ts";
import { homeOf, toast, ui } from "../lib/ui.ts";
import { Button, Choice, cx, Dots, Field, PasswordField } from "./bits.tsx";
import { FindICloud, Walk } from "./Guide.tsx";
import { Icon } from "./icons.tsx";

const PICKS = ["gmail", "outlook", "icloud", "yahoo", "zoho", "fastmail", "proton"];
const NAMES: Record<string, string> = { gmail: "Google", outlook: "Outlook", icloud: "iCloud", yahoo: "Yahoo", zoho: "Zoho", fastmail: "Fastmail", proton: "Proton" };
const EXAMPLE: Record<string, string> = { gmail: "name@gmail.com", outlook: "name@outlook.com", icloud: "name@icloud.com", yahoo: "name@yahoo.com", zoho: "name@zohomail.com", fastmail: "name@fastmail.com", proton: "name@proton.me" };

export function Logo({ id, size = 18 }: { id: string; size?: number }) {
  // Zoho's mark is four small squares in a row. At the size of the others it is only a smudge.
  const wide = id === "zoho" ? Math.round(size * 1.5) : size;
  return MARKS[id] ? <svg className="logo-mark" width={wide} height={wide} style={{ margin: (size - wide) / 2 }} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={MARKS[id]} /></svg> : <Icon name="mail" size={size} />;
}

type Grant = Awaited<ReturnType<typeof oauthSignIn>>;
type Props = { profileId?: string; accountId?: string; onDone?: () => void; onAdded?: (a: Account) => void; bare?: boolean; extra?: (typing: boolean) => ReactNode; /** An address to start with, when it is already known. */ first?: string };

/** Pick a service or type an address, follow at most three steps, done. Server settings only appear when they are needed. */
export function AddAccount({ profileId, accountId, onDone, onAdded, bare, extra, first }: Props) {
  const fixing = vault().accounts.find((a) => a.id === accountId);
  const profiles = vault().profiles;
  const [pick, setPick] = useState<string | null>(fixing ? (providerById(fixing.provider)?.id ?? "other") : null);
  const [email, setEmail] = useState(fixing?.email ?? first ?? "");
  const [name, setName] = useState(fixing?.name ?? vault().accounts[0]?.name ?? "");
  const [pass, setPass] = useState("");
  const [login, setLogin] = useState("");
  const [into, setInto] = useState(fixing?.profileId ?? profileId ?? profiles[0]?.id ?? "");
  /** Set once the servers for this address are known. */
  const [setup, setSetup] = useState<Setup | null>(() => (fixing ? { ...setupFor(providerById(fixing.provider) ?? ({ id: "other", name: fixing.imap.host, domains: [], method: "password" } satisfies Provider), fixing.email), imap: fixing.imap, smtp: fixing.smtp, user: fixing.auth.user, alt: undefined } : null));
  const [manual, setManual] = useState(false);
  /** The person types the servers, so a changed address must not wipe them. */
  const [byHand, setByHand] = useState(false);
  /** Google has two ways in: its own sign-in window, or an app password. Until one is picked, it is the one without a warning. */
  const [way, setWay] = useState<"window" | "password" | null>(fixing ? (fixing.auth.type === "password" ? "password" : "window") : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ on: "email" | "pass" | "form"; text: string } | null>(null);
  /** A sign-in that went through at Microsoft, for a mailbox that did not open. Kept, so that trying again needs no second one. */
  const [held, setHeld] = useState<{ provider: Provider; got: Grant; sending: boolean; again: number; /** Times Koel tried by itself. */ tries: number; /** Signed in, but the mailbox stayed shut. Often a matter of minutes. */ shut: boolean; said: string; /** Opens, but cannot send. */ reads?: { setup: Setup; auth: Credentials } } | null>(null);
  const box = useRef<HTMLFormElement>(null);
  const signing = useRef<AbortController | null>(null);
  useEffect(() => () => signing.current?.abort(), []);

  const p = pick && pick !== "other" ? (setup?.provider?.id === pick ? setup.provider : providerById(pick)!) : null;
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  const oauthReady = !!p?.oauth && !!api.config?.oauth[p.oauth];
  const twoWays = oauthReady && p!.method !== "oauth";
  const warns = twoWays && !!api.config?.googleWarns;
  const useOauth = oauthReady && (!twoWays || (way ? way === "window" : !warns));
  const home = api.config?.syncServer;
  const stuck = p?.nearby && !api.config?.nearby ? "nearby" : p?.method === "oauth" && !oauthReady ? "oauth" : null;
  // iCloud lets in only the @icloud.com name, even for mail on a domain of one's own.
  const needsLogin = p?.id === "icloud" && domain.includes(".") && !p.domains.includes(domain);

  const focus = (selector: string) => setTimeout(() => box.current?.querySelector<HTMLInputElement>(selector)?.focus({ preventScroll: true }), 40);
  /** Leave a sign-in that is still waiting for its window. */
  const drop = () => {
    signing.current?.abort();
    signing.current = null;
    setBusy(false);
    setError(null);
    setHeld(null);
  };
  const reset = () => {
    drop();
    setPick(null);
    setSetup(null);
    setManual(false);
    setByHand(false);
    setPass("");
    setWay(null);
  };

  const finish = (s: Setup, auth: Credentials) => {
    const a = saveAccount({ ...s, name: name || s.name }, auth, into, accountId);
    if (onAdded) {
      reset();
      setEmail("");
      onAdded(a);
    } else {
      const home = homeOf(a.profileId);
      ui.set({ profileId: home, accountId: null, view: { kind: "inbox" }, split: firstTab(home), settings: null, open: null, focus: null });
      toast(fixing ? `${a.email} is connected again` : `${a.email} is added`);
      onDone?.();
    }
  };

  const oauth = async (provider: Provider, had?: Grant, quiet = false) => {
    setError(null);
    if (!quiet) setBusy(true);
    signing.current?.abort();
    const stop = (signing.current = new AbortController());
    let got = had;
    try {
      got ??= await oauthSignIn(provider.oauth!, email, stop.signal);
      const address = (had && email.trim()) || got.email || email;
      const auth: Credentials = { type: "oauth", provider: provider.oauth!, user: address, refresh: got.refresh, client: got.client };
      const at = got.personal ? provider : settingsFor(provider, address.split("@")[1] ?? "");
      const works = await tryLogin({ ...setupFor(at, address), name: got.name, picture: got.picture }, auth);
      if (stop.signal.aborted) return;
      if (works.mute) setHeld((h) => ({ provider, got: got!, sending: true, again: h ? h.again + 1 : 0, tries: 0, shut: false, said: works.mute!, reads: { setup: works, auth } }));
      else finish(works, auth);
    } catch (err) {
      if (stop.signal.aborted) return;
      const e = err as ApiError;
      if (got && provider.oauth === "microsoft" && (e.code === "auth" || e.code === "closed")) {
        if (!had) setEmail(got.email || email);
        const kept = got;
        setHeld((h) => ({ provider, got: kept, sending: /^smtp/i.test(e.message), again: h ? h.again + (quiet ? 0 : 1) : 0, tries: h && quiet ? h.tries + 1 : 0, shut: e.code === "closed", said: (e.data as { said?: string } | undefined)?.said ?? "" }));
      } else if (quiet) setHeld((h) => h && { ...h, tries: h.tries + 1 });
      else setError({ on: "form", text: e.message });
    } finally {
      if (signing.current === stop) setBusy(false);
    }
  };

  const choose = (id: string) => {
    setError(null);
    setPick(id);
    if (id === "other") return void focus("input[type=email]");
    const chosen = providerById(id)!;
    if (chosen.oauth && api.config?.oauth[chosen.oauth]) {
      // One press is enough, unless a warning waits on the other side.
      if (chosen.method === "oauth" || !api.config.googleWarns) return void oauth(chosen);
    }
    if (!email || id !== "gmail") focus("input[type=email]");
  };

  const wrong = (): string | null =>
    !FULL.test(email.trim()) ? "Type a full address, such as name@example.com."
      : !fixing && vault().accounts.some((a) => a.email.toLowerCase() === email.trim().toLowerCase()) ? "This account is already here." : null;
  /** Open the server fields right away, filled in as far as Koel can tell. */
  const typeServers = async () => {
    const start = guess(email);
    setError(null);
    setManual(true);
    setByHand(true);
    setSetup(start);
    focus(".servers input");
    const found = FULL.test(email.trim()) ? await findSetup(email).catch(() => null) : null;
    // Whatever was typed meanwhile stays.
    if (found) setSetup((now) => (now === start ? { ...found, provider: null } : now));
  };
  const typeAddress = (v: string) => {
    if (byHand && setup) setSetup(moved(setup, v));
    else {
      if (!fixing) setSetup(null);
      setManual(false);
    }
    setEmail(v);
    setError(null);
  };

  /** Work out the servers for the typed address. Its own domain knows better than the tile that was pressed. */
  const look = async (): Promise<Setup | null> => {
    const address = email.trim();
    const no = wrong();
    if (no) {
      setError({ on: "email", text: no });
      return null;
    }
    const found = await findSetup(address);
    if (!found.sure && p?.imap) return { ...setupFor(p, address), sure: true };
    return found;
  };

  const connect = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      let s = setup;
      if (byHand && s) {
        const no = wrong();
        if (no) return setError({ on: "email", text: no });
        if (!s.imap.host || !s.smtp.host) return setError({ on: "form", text: "Type both servers first. Your email provider lists them in its help pages." });
      }
      if (!s) {
        s = await look();
        if (!s) return;
        const at = s.provider?.id ?? "other";
        setSetup(s);
        if (!s.sure) setManual(true);
        if (at !== pick || !pass) {
          // First press, or the address turned out to live somewhere else: show what that place needs.
          setPick(at);
          if (pick && pick !== "other" && at !== pick) setError({ on: "email", text: `This address is with ${s.label}, so these are the steps for it.${pick === "icloud" ? " For iCloud, type the one that ends in @icloud.com." : ""}` });
          else if (pick) setError({ on: "pass", text: "Type the password first." });
          return void focus("input[type=password]");
        }
      }
      if (!pass) return setError({ on: "pass", text: "Type the password first." });
      if (needsLogin && !login.trim()) return setError({ on: "form", text: "iCloud also needs your @icloud.com address to let you in." });
      const secret = passwordFor(s, pass);
      const shape = s.provider?.shape;
      if (shape && !shape.pattern.test(secret)) return setError({ on: "pass", text: shape.hint });
      const auth: Credentials = { type: "password", user: needsLogin ? login.trim() : s.user, pass: secret };
      finish(await tryLogin(s, auth), auth);
    } catch (err) {
      const e = err as ApiError;
      const servers = e.code === "timeout" && !!setup;
      setError({ on: setup || pass ? "pass" : "email", text: servers ? `${e.message} Check the port and security below.` : e.message });
      if (e.code === "connect" || servers) setManual(true);
    } finally {
      setBusy(false);
    }
  };

  if (session.get().demo) {
    return (
      <div className="stack">
        <h2>This is the demo</h2>
        <p className="lead">Set up Koel to add your own accounts. It takes about two minutes.</p>
        <div className="sheet-foot"><Button kind="solid" onClick={() => { history.replaceState(null, "", location.pathname); ui.set({ overlay: null }); leaveDemo(); }}>Set up Koel</Button></div>
      </div>
    );
  }

  const size = bare ? "l" : "m";
  // Everyone else's page is a guess, so that guide waits until the normal password was turned down.
  const guide = p ? GUIDES[p.id] : error?.on === "pass" && setup ? GUIDES.other : undefined;
  const service = p?.oauth === "google" ? "Google" : "Microsoft";
  /** Microsoft lets people sign in with any address. Its mail may well be somewhere else. */
  const elsewhere = held?.got.personal && !held.sending && email.trim().toLowerCase() === held.got.email.toLowerCase() ? providerForDomain(held.got.email.toLowerCase().split("@")[1] ?? "") : undefined;
  const away = elsewhere && elsewhere.id !== "outlook" ? elsewhere : null;
  const waiting = !!held && held.shut && held.got.personal && !held.reads && !away && held.tries < AGAIN && FULL.test(email.trim());
  // Outlook often turns a new app away for a while and then lets it in, so nobody should have to keep pressing.
  useEffect(() => {
    if (!waiting || busy) return;
    const t = setTimeout(() => void oauth(held!.provider, held!.got, true), 8000);
    return () => clearTimeout(t);
  }, [held, waiting, busy, email]);
  /** The address changed: what is being tried right now is about the old one. */
  const retype = (v: string) => { signing.current?.abort(); signing.current = null; setBusy(false); setEmail(v); };
  /** Where Google warns, people read what is coming first and open its window themselves. */
  const withWindow = () => { setWay("window"); setError(null); if (!warns) void oauth(p!); };
  const withPassword = () => { drop(); setWay("password"); focus(email ? "input[type=password]" : "input[type=email]"); };
  const address = (
    <Field
      label={pick ? "Email address" : "Or type any address"} type="email" value={email} onChange={typeAddress}
      placeholder={EXAMPLE[pick ?? ""] ?? "name@example.com"} autoComplete="email" autoCapitalize="off" spellCheck={false} disabled={!!fixing && !held} error={error?.on === "email" ? error.text : null}
    />
  );

  if (!pick) {
    return (
      <form noValidate ref={box} className="stack add-account" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        {!bare && <div className="stack tight"><h2>Add an email account</h2><p className="lead">Where is this email from?</p></div>}
        <div className="services">
          {PICKS.map((id, i) => <button key={id} type="button" className="service" style={{ animationDelay: `${i * 22}ms` }} onClick={() => choose(id)}><Logo id={id} size={20} /><span>{NAMES[id]}</span></button>)}
          <button type="button" className="service" style={{ animationDelay: `${PICKS.length * 22}ms` }} onClick={() => choose("other")}><Logo id="other" size={20} /><span>Any other</span></button>
        </div>
        {address}
        <div className={cx("sheet-foot", bare && "start")}>
          {onDone && <Button kind="quiet" onClick={onDone}>Cancel</Button>}
          {(email || !bare) && <Button kind="solid" size={size} type="submit" busy={busy}>Continue</Button>}
          {extra?.(!!email)}
        </div>
      </form>
    );
  }

  return (
    <form noValidate ref={box} className="stack add-account" onSubmit={(e) => { e.preventDefault(); if (held) void oauth(held.provider, held.got); else if (useOauth) void oauth(p!); else void connect(); }}>
      {!bare && <h2>{fixing ? "Connect again" : "Add an email account"}</h2>}
      <div className="service-head">
        <Logo id={pick} size={20} />
        <b>{NAMES[pick] ?? p?.name ?? setup?.label ?? "Any other email"}</b>
        {!fixing && <button type="button" className="link" onClick={reset}>Choose another</button>}
      </div>
      {stuck === "nearby" && <div className="help"><p>{p!.name} only opens to a program called Bridge, which has to run on the same computer as Koel. This Koel runs on a server, so it cannot reach it. Add this account in <a className="link" href="https://koel.email/download" target="_blank" rel="noopener noreferrer">the Koel app for your computer</a>.</p></div>}
      {stuck === "oauth" && <div className="help"><p>{p!.name} only lets apps in through Microsoft's own sign-in page, {api.config?.mode !== "desktop" ? "and this Koel has not been registered with Microsoft yet. Whoever runs it can add that. The README lists the steps."
        : home ? <>which this app cannot use yet. Connect it on <a className="link" href={`${home}/app`} target="_blank" rel="noopener noreferrer">{new URL(home).host}</a> in your browser, with the same Koel login. It then shows up here too.</>
        : <>which this app cannot use yet. For now it needs a login on <a className="link" href="https://koel.email/app" target="_blank" rel="noopener noreferrer">koel.email</a>.</>}</p></div>}
      {held && (
        <>
          <p className="note error" role="alert" key={held.again}>{held.reads ? "Your mail opens, but Microsoft does not let other apps send from this mailbox." : held.sending ? "Your mail opens, but Outlook does not let Koel send from this address."
            : away ? `You sign in to Microsoft with ${held.got.email}, but the mail of that address is at ${NAMES[away.id] ?? away.name}.` : `Microsoft let you in, but the mailbox of ${email || "this address"} ${held.shut && held.got.personal ? (waiting ? "has not opened yet" : "still does not open") : held.again ? "still does not open" : "did not open"}.`}</p>
          {held.reads ? (
            <div className="help">
              <p>{held.got.personal ? "It is like that for many newer Outlook.com addresses, and there is no switch for it. You can add it to read and sort your mail, and write from another account." : "Whoever runs your mail can turn on authenticated SMTP for you. Until then you can add it to read and sort your mail."}</p>
              <div className="sheet-foot start"><Button onClick={() => finish(held.reads!.setup, held.reads!.auth)}>Add it for reading</Button></div>
            </div>
          ) : away ? (
            <div className="help">
              <p>Add it there instead. If this Microsoft account has an Outlook mailbox too, type its address below.</p>
              <div className="sheet-foot start"><Button onClick={() => { const to = held.got.email; drop(); setEmail(to); setSetup(null); choose(away.id); }}>Add it with {NAMES[away.id] ?? away.name}</Button></div>
            </div>
          ) : held.got.personal ? (
            <div className="help">
              {held.shut && (
                <>
                  <p>{waiting ? <>Outlook sometimes turns a new app away at first. Koel keeps trying and adds the account as soon as it opens. <Dots /></> : "Outlook can take a while to let a new app in. If IMAP is on, try again later today."}</p>
                  <p>It can help to sign in to <a className="link" href="https://outlook.live.com/mail/" target="_blank" rel="noreferrer">Outlook on the web</a> once and finish any check it asks for.</p>
                </>
              )}
              <b>{GUIDES.outlook.title}</b>
              <p>Outlook keeps it off until you turn it on. If it is on already, there is nothing to do here.</p>
              <Walk steps={GUIDES.outlook.steps} />
            </div>
          ) : <div className="help"><b>Your organization decides this</b><p>Work and school mailboxes only open to other apps when whoever runs them allows it. Ask them to turn on IMAP and authenticated SMTP for your mailbox.</p></div>}
          {held.said && !away && <p className="note">Microsoft's answer: "{held.said}"</p>}
          {!held.reads && <Field label="Your Outlook address" type="email" value={email} onChange={retype} placeholder="name@outlook.com" autoCapitalize="off" spellCheck={false} hint="If you sign in to Microsoft with another address, such as a Gmail one, type the address of the mailbox itself." />}
        </>
      )}
      {!stuck && useOauth && !held && (
        <>
          <p className="lead">{busy ? `Finish signing in to ${service} in the window that opened. This page carries on by itself.` : `You sign in on ${service}'s own page. Koel never sees your password.`}</p>
          {warns && (
            <div className="help">
              <b>Google will show a warning first</b>
              <p>It has not verified Koel yet, and it says so to everyone who connects Gmail this way. To go on, press <b>Advanced</b> there, then the link that starts with "Go to".</p>
              <p>An app password does the same job without the warning.</p>
            </div>
          )}
          {error && <p className="note error" role="alert">{error.text}</p>}
          {twoWays && <button type="button" className="link" onClick={withPassword}>Use an app password instead</button>}
        </>
      )}
      {!stuck && !useOauth && (
        <>
          {address}
          {pick === "other" && !setup && <p className="note">Koel finds the mail servers from your address. <button type="button" className="link" onClick={() => void typeServers()}>Enter IMAP and SMTP yourself</button></p>}
          {byHand && setup && <Servers setup={setup} onChange={setSetup} />}
          {pick === "icloud" && !needsLogin && <FindICloud />}
          {guide && <div className="help"><b>{guide.title}</b><Walk key={pick} steps={guide.steps} />{guide.note && <p className="note">{guide.note}</p>}</div>}
          {needsLogin && <Field label="Your @icloud.com address" type="email" value={login} onChange={setLogin} placeholder="name@icloud.com" autoCapitalize="off" spellCheck={false} hint="iCloud signs you in with this, even for a domain of your own." />}
          {needsLogin && <FindICloud open />}
          <PasswordField label={p?.method === "app-password" ? "App password" : p?.method === "bridge" ? "Bridge password" : "Password"} value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="off" autoFocus={!!fixing} error={error?.on === "pass" ? error.text : null} />
          {!fixing && p?.method !== "bridge" && <p className="note">Koel stores it encrypted, in a form we cannot open.{p?.method === "app-password" && ` Delete it at ${p.id === "icloud" ? "Apple" : (NAMES[p.id] ?? p.name)} and Koel is locked out.`} <a className="link" href="https://koel.email/security" target="_blank" rel="noopener noreferrer">How that works</a></p>}
          {error?.on === "form" && <p className="note error" role="alert">{error.text}</p>}
          <Field label="Your name" value={name} onChange={setName} placeholder="Shown on mail you send" autoComplete="name" />
          {profiles.length > 1 && !fixing && !bare && <div className="field"><label>Profile</label><Choice label="Profile" value={into} options={profiles.map((x) => ({ id: x.id, name: x.name }))} onChange={setInto} /></div>}
          {setup && !byHand && (manual ? <Servers setup={setup} onChange={setSetup} /> : <button type="button" className="link" onClick={() => setManual(true)}>Server settings</button>)}
          {twoWays && !busy && <p className="note"><button type="button" className="link" onClick={withWindow}>Sign in with Google instead</button>{warns && ". It is quicker, but Google shows a warning until it has verified Koel."}</p>}
        </>
      )}
      <div className={cx("sheet-foot", bare && "start")}>
        {onDone && <Button kind="quiet" onClick={onDone}>Cancel</Button>}
        {held && <Button kind="quiet" size={size} onClick={drop}>Sign in again</Button>}
        {!stuck && useOauth && <Button kind="solid" size={size} type="submit" busy={busy}>{held ? (busy ? "Checking" : "Try again") : busy ? "Waiting" : `Continue with ${service}`}</Button>}
        {!stuck && !useOauth && <Button kind="solid" size={size} type="submit" busy={busy}>{busy ? "Checking" : fixing ? "Connect" : "Add account"}</Button>}
        {extra?.(true)}
      </div>
    </form>
  );
}

/** How often Koel tries again by itself: about five minutes. */
const AGAIN = 20;
const FULL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const hostOf = (kind: "imap" | "smtp", email: string): string => { const d = email.trim().toLowerCase().split("@")[1] ?? ""; return d.includes(".") ? `${kind}.${d}` : ""; };
/** What most providers call their servers. */
const guess = (email: string): Setup => ({
  email: email.trim(), name: "", provider: null, label: "Any other email", user: email.trim(), sure: false,
  imap: { host: hostOf("imap", email), port: 993, security: "tls" }, smtp: { host: hostOf("smtp", email), port: 465, security: "tls" },
});
/** Another address, the same typed servers. Only what was a guess from the old address follows along. */
const moved = (s: Setup, email: string): Setup => ({
  ...s, email: email.trim(), user: s.user === s.email ? email.trim() : s.user,
  imap: { ...s.imap, host: s.imap.host === hostOf("imap", s.email) ? hostOf("imap", email) : s.imap.host }, smtp: { ...s.smtp, host: s.smtp.host === hostOf("smtp", s.email) ? hostOf("smtp", email) : s.smtp.host },
});

/** What the usual ports mean. Any other port keeps the choice already made. */
const PORTS: Record<number, Endpoint["security"]> = { 993: "tls", 465: "tls", 143: "starttls", 587: "starttls", 25: "starttls" };

function Servers({ setup, onChange }: { setup: Setup; onChange: (s: Setup) => void }) {
  const row = (label: string, key: "imap" | "smtp") => {
    const e = setup[key];
    const set = (next: Partial<Endpoint>) => onChange({ ...setup, provider: setup.provider, [key]: { ...e, ...next } });
    return (
      <div className="server">
        <Field label={label} value={e.host} placeholder={`${key}.example.com`} onChange={(host) => set({ host: host.trim() })} spellCheck={false} autoCapitalize="off" />
        <Field label="Port" value={String(e.port)} inputMode="numeric" onChange={(v) => { const port = Number(v.replace(/\D/g, "")); set({ port, security: PORTS[port] ?? e.security }); }} />
        <div className="field"><label>Security</label><Choice label={`${label} security`} value={e.security === "none" ? "starttls" : e.security} options={[{ id: "tls", name: "TLS" }, { id: "starttls", name: "STARTTLS" }]} onChange={(security) => set({ security })} /></div>
      </div>
    );
  };
  return (
    <div className="servers">
      {row("Incoming mail (IMAP)", "imap")}
      {row("Outgoing mail (SMTP)", "smtp")}
      <Field label="User name" value={setup.user} onChange={(user) => onChange({ ...setup, user })} spellCheck={false} autoCapitalize="off" />
    </div>
  );
}
