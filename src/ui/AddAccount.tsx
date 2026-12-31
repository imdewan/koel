import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Account, Credentials, Endpoint } from "../../shared/types.ts";
import { findSetup, oauthSignIn, passwordFor, saveAccount, type Setup, tryLogin } from "../lib/accounts.ts";
import { api, ApiError } from "../lib/api.ts";
import { leaveDemo, session, vault } from "../lib/session.ts";
import { toast, ui } from "../lib/ui.ts";
import { Button, Choice, cx, Field, PasswordField } from "./bits.tsx";
import { Icon } from "./icons.tsx";

/** Type an address, follow at most three steps, done. The server settings only appear when they are needed. */
export function AddAccount({ profileId, accountId, onDone, onAdded, bare, extra }: { profileId?: string; accountId?: string; onDone?: () => void; onAdded?: (a: Account) => void; bare?: boolean; extra?: (typing: boolean) => ReactNode }) {
  const fixing = vault().accounts.find((a) => a.id === accountId);
  const profiles = vault().profiles;
  const [email, setEmail] = useState(fixing?.email ?? "");
  const [name, setName] = useState(fixing?.name ?? vault().accounts[0]?.name ?? "");
  const [pass, setPass] = useState("");
  const [into, setInto] = useState(fixing?.profileId ?? profileId ?? profiles[0]?.id ?? "");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (fixing) void look(fixing.email);
  }, []);
  useEffect(() => {
    if (!setup) return;
    // The fields unfold first; something hidden cannot take the cursor.
    const t = setTimeout(() => passBox.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [setup?.email]);

  const look = async (address = email) => {
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim())) return setError("Type a full address, such as name@example.com.");
    if (!fixing && vault().accounts.some((a) => a.email.toLowerCase() === address.trim().toLowerCase())) return setError("This account is already here.");
    setBusy(true);
    try {
      const found = await findSetup(address);
      setSetup(fixing ? { ...found, imap: fixing.imap, smtp: fixing.smtp, user: fixing.auth.user } : found);
      if (!found.sure && !fixing) setManual(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const finish = (auth: Credentials, given?: Partial<Setup>) => {
    const a = saveAccount({ ...setup!, name, ...given }, auth, into, accountId);
    if (onAdded) {
      onAdded(a);
      setEmail("");
      setPass("");
      setSetup(null);
      setManual(false);
    } else {
      ui.set({ profileId: a.profileId, accountId: null, view: { kind: "inbox" }, split: "important", settings: null, open: null, focus: null });
      toast(fixing ? `${a.email} is connected again` : `${a.email} is added`);
      onDone?.();
    }
  };

  const connect = async () => {
    if (!setup) return look();
    if (!pass) return setError("Type the password first.");
    const shape = setup.provider?.shape;
    const secret = passwordFor(setup, pass);
    if (shape && !shape.pattern.test(secret)) return setError(shape.hint);
    setError(null);
    setBusy(true);
    try {
      const auth: Credentials = { type: "password", user: setup.user, pass: secret };
      await tryLogin(setup, auth);
      finish(auth);
    } catch (err) {
      setError((err as ApiError).message);
      if ((err as ApiError).code === "connect") setManual(true);
    } finally {
      setBusy(false);
    }
  };

  const oauth = async (provider: "google" | "microsoft") => {
    setError(null);
    setBusy(true);
    try {
      const got = await oauthSignIn(provider, email);
      const address = got.email || email;
      const auth: Credentials = { type: "oauth", provider, user: address, refresh: got.refresh };
      await tryLogin(setup!, auth);
      finish(auth, { email: address, name: name || got.name });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (session.get().demo) {
    return (
      <div className="stack">
        <h2>This is the demo</h2>
        <p className="lead">Set up Magpie to add your own accounts. It takes about two minutes.</p>
        <div className="sheet-foot"><Button kind="solid" onClick={() => { history.replaceState(null, "", "/"); ui.set({ overlay: null }); leaveDemo(); }}>Set up Magpie</Button></div>
      </div>
    );
  }

  const p = setup?.provider;
  const size = bare ? "l" : "m";
  // With one account in, the empty form should not compete with carrying on.
  const waiting = bare && vault().accounts.length > 0 && !email;
  const canOauth = p?.oauth && api.config?.oauth[p.oauth];
  const needsOauth = p?.method === "oauth" && !canOauth;
  const needsDesktop = p?.desktopOnly && api.config?.mode !== "desktop";
  return (
    <form className="stack add-account" onSubmit={(e) => { e.preventDefault(); if (!busy) void connect(); }}>
      {!bare && <h2>{fixing ? "Connect again" : "Add an email account"}</h2>}
      <Field
        label="Email address" type="email" value={email} onChange={(v) => { setEmail(v); setSetup(null); setManual(false); setError(null); }} placeholder="name@example.com" autoComplete="email" autoCapitalize="off" spellCheck={false} autoFocus={!fixing} disabled={!!fixing}
        after={setup && <span className="found"><Icon name="done" size={13} />{setup.label}</span>} error={!setup ? error : null}
      />
      <div className={cx("unfold", !!setup && "open")}>
        <div>
          {setup && needsDesktop && (
            <div className="help"><p>{p!.name} keeps mail encrypted on its own servers, so it needs a small program called Bridge running on your computer. Add this account in the Magpie desktop app.</p></div>
          )}
          {setup && needsOauth && (
            <div className="help"><p>{p!.name} only allows sign-in through Microsoft, and this Magpie server has not been set up for that yet. Whoever runs it can add a Microsoft client ID. The steps are in the README.</p></div>
          )}
          {setup && !needsDesktop && !needsOauth && (
            <div className="stack" ref={passBox}>
              {canOauth && <Button kind="solid" size="l" busy={busy} onClick={() => void oauth(p!.oauth!)}>Sign in with {p!.oauth === "google" ? "Google" : "Microsoft"}</Button>}
              {p?.method !== "oauth" && (
                <>
                  {p?.steps && !canOauth && (
                    <div className="help">
                      <b>{p.method === "app-password" ? `${p.name} needs a password made just for Magpie` : `Before you sign in to ${p.name}`}</b>
                      <ol>{p.steps.map((x) => <li key={x}>{x}</li>)}</ol>
                      {p.link && <a className="btn line s" href={p.link} target="_blank" rel="noopener noreferrer"><span className="btn-text">{p.method === "bridge" ? "Get Bridge" : "Open that page"}</span></a>}
                    </div>
                  )}
                  <PasswordField label={p?.method === "app-password" ? "App password" : p?.method === "bridge" ? "Bridge password" : "Password"} value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="off" error={error} />
                </>
              )}
              {p?.method === "oauth" && error && <p className="note error" role="alert">{error}</p>}
              <Field label="Your name" value={name} onChange={setName} placeholder="Shown on mail you send" autoComplete="name" />
              {profiles.length > 1 && !fixing && !bare && <div className="field"><label>Profile</label><Choice label="Profile" value={into} options={profiles.map((x) => ({ id: x.id, name: x.name }))} onChange={setInto} /></div>}
              {manual ? <Servers setup={setup} onChange={setSetup} /> : <button type="button" className="link" onClick={() => setManual(true)}>Server settings</button>}
            </div>
          )}
        </div>
      </div>
      <div className={cx("sheet-foot", bare && "start")}>
        {onDone && <Button kind="quiet" onClick={onDone}>Cancel</Button>}
        {!setup ? !waiting && <Button kind="solid" size={size} type="submit" busy={busy}>{bare ? "Next" : "Continue"}</Button> : !needsDesktop && !needsOauth && p?.method !== "oauth" && <Button kind="solid" size={size} type="submit" busy={busy}>{busy ? "Checking" : fixing ? "Connect" : "Add account"}</Button>}
        {extra?.(!!email)}
      </div>
    </form>
  );
}

function Servers({ setup, onChange }: { setup: Setup; onChange: (s: Setup) => void }) {
  const row = (label: string, key: "imap" | "smtp") => {
    const e = setup[key];
    const set = (next: Partial<Endpoint>) => onChange({ ...setup, provider: setup.provider, [key]: { ...e, ...next } });
    return (
      <div className="server">
        <Field label={label} value={e.host} onChange={(host) => set({ host: host.trim() })} spellCheck={false} autoCapitalize="off" />
        <Field label="Port" value={String(e.port)} inputMode="numeric" onChange={(v) => { const port = Number(v.replace(/\D/g, "")); set({ port, security: port === 993 || port === 465 ? "tls" : "starttls" }); }} />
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
