import { useEffect, useRef, useState } from "react";
import { MIN_PASSWORD, passwordStrength } from "../../shared/crypto.ts";
import { api } from "../lib/api.ts";
import { dissolve } from "../lib/dither.ts";
import { clearGoogle, forgetGoogle, goToGoogle } from "../lib/google.ts";
import { changePassword, openAfterGoogle, recover, session, signIn, signOut, unlock } from "../lib/session.ts";
import { canPasskey } from "../lib/passkeys.ts";
import { finishSetup, setup, to } from "../lib/setup.ts";
import { useStore } from "../lib/store.ts";
import { Button, CopyButton, Field, PasswordField } from "./bits.tsx";
import { WithPasskey } from "./Passkeys.tsx";
import { Bird } from "./scene.tsx";

const WORDS = ["", "Easy to guess", "Could be longer", "Good", "Strong"];

/** A strip of small cells that fills as the password gets better. */
export function Strength({ value }: { value: string }) {
  const n = passwordStrength(value);
  const full = n ? Math.min(4, n + Math.min(0.9, value.length / 40)) / 4 : 0;
  return (
    <div className="strength">
      <span className="strength-cells" aria-hidden="true"><i style={{ width: `${full * 100}%` }} /></span>
      <span className="note" aria-live="polite">{WORDS[n] || `At least ${MIN_PASSWORD} characters. Four random words work well.`}</span>
    </div>
  );
}

export function RecoveryKey({ value, email, onDone, label = "Continue" }: { value: string; email: string; onDone: () => void; label?: string }) {
  const [kept, setKept] = useState(false);
  const [asked, setAsked] = useState(false);
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`Koel recovery key\n\nLogin: ${email}\nKey:   ${value}\n\nThis key opens your Koel login if you forget your master password.\nKeep it somewhere safe and private. Anyone who has it can read your mail.\n`], { type: "text/plain" }));
    a.download = "koel-recovery-key.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <div className="stack">
      <div className="recovery" aria-label="Recovery key">{value.split("-").map((g, i) => <code key={i}>{g}</code>)}</div>
      <div className="sheet-foot start"><CopyButton text={value} /><Button icon="download" onClick={download}>Download</Button></div>
      <label className="check"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />I have saved it somewhere safe</label>
      {asked && !kept && <p className="note error" role="alert">Save the key first, then tick the box. Nobody can show it to you again.</p>}
      <div className="sheet-foot start"><Button kind="solid" size="l" onClick={() => (kept ? onDone() : setAsked(true))}>{label}</Button></div>
    </div>
  );
}

/** The password is asked again: a key that opens everything should not be one click away on an unlocked screen. */
export function NewRecoveryKey({ email, onDone }: { email: string; onDone: () => void }) {
  const [pass, setPass] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (key) return <RecoveryKey value={key} email={email} onDone={onDone} />;
  const make = async () => {
    if (!pass) return setError("Type your master password.");
    setBusy(true);
    setError(null);
    try {
      setKey(await changePassword(pass, pass));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" error={error} autoFocus />
      <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy}>Make a new key</Button></div>
    </form>
  );
}

/** Google's own mark, in its own colours: its rules for this button ask for exactly that. */
const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
  </svg>
);

/** The other ways in, where this server has them. Passkeys only help somebody who has a login already. */
export function WithGoogle({ passkey }: { passkey?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const google = !!api.config?.googleLogin;
  const key = !!passkey && !!api.config?.sync && canPasskey();
  if (!google && !key) return null;
  const go = () => {
    setBusy(true);
    setError("");
    goToGoogle().catch((err: Error) => { setError(err.message); setBusy(false); });
  };
  return (
    <div className="with-google">
      <span className="or">or</span>
      <div className="ways-in">
        {google && <Button size="l" className="google" busy={busy} onClick={go}><GoogleMark />Continue with Google</Button>}
        {key && <WithPasskey onIn={passkey} />}
      </div>
      {error && <p className="note error" role="alert">{error}</p>}
    </div>
  );
}

type Answer = { ok: boolean; text: string };
/** The server somebody typed, until it has answered. */
let typed: string | null = null;
let tell: (answer: Answer) => void = () => {};

/** Enter in the server's field sends the form at once, so the form asks here first. False when there is no such server. */
export async function settleServer(): Promise<boolean> {
  if (typed === null) return true;
  const url = typed.trim();
  const r = await window.koel!.setSyncServer(url);
  tell({ ok: r.ok, text: r.ok ? (url ? "Connected. Your encrypted login will sync there." : "Your login stays on this computer.") : (r.error ?? "That server did not answer.") });
  if (!r.ok) return false;
  typed = null;
  await api.loadConfig();
  return true;
}

/** Desktop only: which server, if any, keeps this login in sync with other devices. */
export function ServerChoice() {
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<Answer | null>(null);
  useEffect(() => {
    tell = setNote;
    void window.koel?.getSyncServer().then((u) => { setUrl(u.replace(/^https:\/\//, "")); setOpen(!!u); });
    return () => { typed = null; };
  }, []);
  if (!window.koel) return null;
  if (!open) return <p className="other">Kept on this computer only. <button type="button" className="link" onClick={() => setOpen(true)}>Sync it instead</button></p>;
  return (
    <Field
      label="Koel server" value={url} onChange={(v) => { setUrl(v); typed = v; setNote(null); }} onBlur={() => void settleServer()} placeholder="koel.email" spellCheck={false} autoCapitalize="off" autoFocus={!url}
      error={note && !note.ok ? note.text : null} hint={note?.ok ? note.text : "The same login on every device, encrypted before it leaves this one. Leave it empty to stay on this computer."}
    />
  );
}

const Forgot = () => <button type="button" className="link" onClick={() => to("recover")}>Forgot it?</button>;

export function SignIn() {
  const { google, notice } = useStore(setup, (s) => s);
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!google && !email.trim()) return setError("Type the email of your login.");
    if (!pass) return setError("Type your master password.");
    setBusy(true);
    setError(null);
    if (!(await settleServer())) return setBusy(false);
    try {
      if (google) await openAfterGoogle(google, pass);
      else await signIn(email.trim().toLowerCase(), pass);
      clearGoogle();
      dissolve(finishSetup);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  if (google) {
    return (
      <form noValidate className="stack login" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <h1>One more step</h1>
        <p className="lead">You are signed in as {google.email}. Google cannot open your mail, so type your master password to unlock it here.</p>
        <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" error={error} autoFocus aside={<Forgot />} />
        <input type="text" autoComplete="username" value={google.email} readOnly hidden />
        <Button kind="solid" size="l" type="submit" busy={busy}>Unlock</Button>
        <WithPasskey onIn={() => { clearGoogle(); dissolve(finishSetup); }} />
        <p className="other"><button type="button" className="link" onClick={() => void forgetGoogle()}>Use another account</button></p>
      </form>
    );
  }
  return (
    <form noValidate className="stack login" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>Sign in</h1>
      <p className="lead">Your accounts and settings come with you.</p>
      {notice && <p className="note error" role="alert">{notice}</p>}
      <Field label="Email" type="email" value={email} onChange={(v) => { setEmail(v); setError(null); }} autoComplete="username" autoCapitalize="off" autoFocus />
      <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" error={error} aside={<Forgot />} />
      <ServerChoice />
      <Button kind="solid" size="l" type="submit" busy={busy}>Sign in</Button>
      <WithGoogle passkey={() => { clearGoogle(); dissolve(finishSetup); }} />
      <p className="other">New to Koel? <button type="button" className="link" onClick={() => to("login")}>Create your login</button></p>
    </form>
  );
}

/** Shows that somebody reads mail at the address they typed. `make` finishes the login with the code. */
export function CodeStep({ email, over, make, back }: { email: string; over: boolean; make: (code: string) => Promise<void>; back: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState("");
  const go = async (value = code) => {
    if (busy) return;
    if (value.length < 6) return setError("Type all 6 digits.");
    setBusy(true);
    setError(null);
    try {
      await make(value);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const type = (text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    setError(null);
    // Erasing a login should take a press of the button that says so.
    if (digits.length === 6 && digits !== code && !over) void go(digits);
  };
  const again = async () => {
    setSent("Sending…");
    setSent(await api.sendCode(email, over).then(() => "Sent again. Only the newest code works.", (err: Error) => err.message));
  };
  return (
    <form noValidate className="stack login" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>Check your email</h1>
      <p className="lead">We sent a 6-digit code to <b>{email}</b>. {over ? "With it, your old login is erased for good and the new one takes its place." : "It shows that the address is yours."}</p>
      <Field label="Code" value={code} onChange={type} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" className="six" autoFocus error={error} hint="It works for 10 minutes." />
      <Button kind="solid" size="l" type="submit" busy={busy}>{over ? "Erase and start over" : "Create login"}</Button>
      <p className="other" aria-live="polite">{sent || <>Nothing there? Look in spam, or <button type="button" className="link" onClick={() => void again()}>send it again</button></>}</p>
      <p className="other"><button type="button" className="link" onClick={back}>Use another address</button></p>
    </form>
  );
}

export function Recover({ email: known, back }: { email?: string; back: () => void }) {
  const [email, setEmail] = useState(known ?? "");
  const [key, setKey] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const go = async () => {
    if (!email.trim()) return setError("Type the email of your login.");
    if (!key.trim()) return setError("Paste your recovery key.");
    if (pass.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    setBusy(true);
    setError(null);
    // Stay on this screen after the vault opens: the new recovery key still has to be shown.
    setup.set({ active: true, step: "recover" });
    try {
      setFresh(await recover(email.trim().toLowerCase(), key.trim(), pass));
    } catch (err) {
      setError((err as Error).message);
      if (known) setup.set({ active: false });
    } finally {
      setBusy(false);
    }
  };
  if (fresh) return <div className="stack"><h1>You are back in</h1><p className="lead">This is your new recovery key. The old one no longer works.</p><RecoveryKey value={fresh} email={email} onDone={() => dissolve(finishSetup)} label="Open inbox" /></div>;
  return (
    <form noValidate className="stack login" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>Use your recovery key</h1>
      <p className="lead">It is the 32-character key you saved when you set up Koel.{canPasskey() && " Have a passkey? Go back and use that instead: no password needed."}</p>
      {!known && <Field label="Email" type="email" value={email} onChange={(v) => { setEmail(v); setError(null); }} autoComplete="username" autoCapitalize="off" autoFocus />}
      <Field label="Recovery key" value={key} onChange={(v) => { setKey(v); setError(null); }} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" className="mono" spellCheck={false} autoComplete="off" />
      <div className="stack tight">
        <PasswordField label="New master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="new-password" error={error} />
        <Strength value={pass} />
      </div>
      <Button kind="solid" size="l" type="submit" busy={busy}>Set new password</Button>
      {api.config?.codes && <p className="other">Lost the key too? <button type="button" className="link" onClick={() => { clearGoogle(); setup.set({ google: null, over: email.trim() }); to("login"); }}>Start over</button></p>}
      <p className="other"><button type="button" className="link" onClick={back}>Back to sign in</button></p>
    </form>
  );
}

export function Locked() {
  const { email, synced } = useStore(session, (s) => s);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [sure, setSure] = useState(false);
  const [touch, setTouch] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const open = async (password: string) => {
    if (!password) return setError("Type your master password.");
    setBusy(true);
    setError(null);
    try {
      await unlock(password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      // Typing again replaces the wrong password.
      form.current?.querySelector("input")?.select();
      form.current?.animate([{ transform: "none" }, { transform: "translateX(-6px)" }, { transform: "translateX(5px)" }, { transform: "translateX(-3px)" }, { transform: "none" }], { duration: 260 });
    }
  };
  const byTouch = async () => {
    const secret = await window.koel!.touchId.unlock();
    if (secret) await open(secret);
  };
  useEffect(() => {
    void window.koel?.touchId.enabled().then((on) => {
      setTouch(on);
      if (on && document.hasFocus()) void byTouch();
    });
  }, []);
  return (
    <main className="lock-screen drag">
      <div className="lock-bird"><Bird horizon={false} cell={2} /></div>
      {lost ? <div className="lock-form"><Recover email={email} back={() => setLost(false)} /></div> : (
        <form ref={form} className="stack login lock-form" onSubmit={(e) => { e.preventDefault(); void open(pass); }}>
          <h1>Koel is locked</h1>
          <p className="lead">{email}</p>
          <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" autoFocus error={error} />
          <input type="text" autoComplete="username" value={email} readOnly hidden />
          <Button kind="solid" size="l" type="submit" busy={busy}>Unlock</Button>
          {touch && <Button size="l" onClick={() => void byTouch()}>Use Touch ID</Button>}
          <WithPasskey />
          <div className="lock-links">
            <button type="button" className="link" onClick={() => setLost(true)}>Forgot your password?</button>
            {sure ? <button type="button" className="link" onClick={() => void signOut()}>{synced ? "Yes, clear this device" : "Yes, delete it for good"}</button> : <button type="button" className="link" onClick={() => setSure(true)}>Sign out</button>}
          </div>
        </form>
      )}
    </main>
  );
}
