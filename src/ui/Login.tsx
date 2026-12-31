import { useEffect, useRef, useState } from "react";
import { passwordStrength } from "../../shared/crypto.ts";
import { api } from "../lib/api.ts";
import { dissolve } from "../lib/dither.ts";
import { changePassword, recover, session, signIn, signOut, unlock } from "../lib/session.ts";
import { finishSetup, setup, to } from "../lib/setup.ts";
import { useStore } from "../lib/store.ts";
import { Button, CopyButton, cx, Field, PasswordField } from "./bits.tsx";
import { Bird } from "./scene.tsx";

const WORDS = ["", "Easy to guess", "Could be longer", "Good", "Strong"];

/** A strip of small cells that fills as the password gets better. */
export function Strength({ value }: { value: string }) {
  const n = passwordStrength(value);
  const cells = 48;
  const lit = Math.round((Math.min(4, n + Math.min(0.9, value.length / 40)) / 4) * cells * (n ? 1 : 0));
  return (
    <div className="strength" aria-live="polite">
      <span className="strength-cells" aria-hidden="true">{Array.from({ length: cells * 2 }, (_, i) => <i key={i} className={cx((i % cells) < lit && ((i % cells) < lit - 4 || (i + Math.floor(i / cells)) % 2 === 0) && "on")} />)}</span>
      <span>{WORDS[n]}</span>
    </div>
  );
}

export function RecoveryKey({ value, email, onDone, label = "Continue" }: { value: string; email: string; onDone: () => void; label?: string }) {
  const [kept, setKept] = useState(false);
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`Magpie recovery key\n\nLogin: ${email}\nKey:   ${value}\n\nThis key opens your Magpie login if you forget your master password.\nKeep it somewhere safe and private. Anyone who has it can read your mail.\n`], { type: "text/plain" }));
    a.download = "magpie-recovery-key.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <div className="stack">
      <div className="recovery" aria-label="Recovery key">{value.split("-").map((g, i) => <code key={i}>{g}</code>)}</div>
      <div className="sheet-foot start"><CopyButton text={value} /><Button icon="download" onClick={download}>Download</Button></div>
      <label className="check"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />I have saved it somewhere safe</label>
      <div className="sheet-foot start"><Button kind="solid" size="l" disabled={!kept} onClick={onDone}>{label}</Button></div>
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
      <PasswordField label="Master password" value={pass} onChange={setPass} autoComplete="current-password" error={error} autoFocus />
      <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy} disabled={!pass}>Make a new key</Button></div>
    </form>
  );
}

/** Desktop only: which server, if any, keeps this login in sync with other devices. */
export function ServerChoice() {
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => void window.magpie?.getSyncServer().then((u) => { setUrl(u); setOpen(!!u); }), []);
  if (!window.magpie) return null;
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>Sync with a Magpie server</button>;
  return (
    <Field
      label="Magpie server" value={url} onChange={(v) => { setUrl(v); setNote(null); }} placeholder="https://magpie.example.com" spellCheck={false} autoCapitalize="off" error={note && !note.ok ? note.text : null} hint={note?.ok ? note.text : "Leave empty to keep your login on this computer only."}
      onBlur={() => void window.magpie!.setSyncServer(url.trim()).then((r) => { setNote({ ok: r.ok, text: r.ok ? (url.trim() ? "Connected. Your encrypted login will sync there." : "Your login stays on this computer.") : (r.error ?? "That server did not answer.") }); void api.loadConfig(); })}
    />
  );
}

export function SignIn() {
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim().toLowerCase(), pass);
      dissolve(finishSetup);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>Sign in</h1>
      <p className="lead">Your profiles and accounts come with you.</p>
      <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" autoCapitalize="off" autoFocus />
      <PasswordField label="Master password" value={pass} onChange={setPass} autoComplete="current-password" error={error} />
      <ServerChoice />
      <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy} disabled={!email || !pass}>Sign in</Button><Button kind="quiet" size="l" onClick={() => to("welcome")}>Back</Button></div>
      <button type="button" className="link" onClick={() => to("recover")}>Forgot your password?</button>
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
    if (pass.length < 10) return setError("Use at least 10 characters.");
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
    <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>Use your recovery key</h1>
      <p className="lead">It is the 32-character key you saved when you set up Magpie.</p>
      {!known && <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" autoCapitalize="off" autoFocus />}
      <Field label="Recovery key" value={key} onChange={setKey} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" className="mono" spellCheck={false} autoComplete="off" />
      <PasswordField label="New master password" value={pass} onChange={setPass} autoComplete="new-password" error={error} />
      <Strength value={pass} />
      <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy} disabled={!email || !key || !pass}>Set new password</Button><Button kind="quiet" size="l" onClick={back}>Back</Button></div>
    </form>
  );
}

export function Locked() {
  const email = useStore(session, (s) => s.email);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [sure, setSure] = useState(false);
  const [touch, setTouch] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const open = async (password: string) => {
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
    const secret = await window.magpie!.touchId.unlock();
    if (secret) await open(secret);
  };
  useEffect(() => {
    void window.magpie?.touchId.enabled().then((on) => {
      setTouch(on);
      if (on && document.hasFocus()) void byTouch();
    });
  }, []);
  return (
    <main className="lock-screen drag">
      <div className="lock-bird"><Bird horizon={false} cell={2} /></div>
      {lost ? <div className="lock-form"><Recover email={email} back={() => setLost(false)} /></div> : (
        <form ref={form} className="stack lock-form" onSubmit={(e) => { e.preventDefault(); void open(pass); }}>
          <h1>Magpie is locked</h1>
          <p className="lead">{email}</p>
          <PasswordField label="Master password" value={pass} onChange={setPass} autoComplete="current-password" autoFocus error={error} />
          <input type="text" autoComplete="username" value={email} readOnly hidden />
          <Button kind="solid" size="l" type="submit" busy={busy} disabled={!pass}>Unlock</Button>
          {touch && <Button size="l" onClick={() => void byTouch()}>Use Touch ID</Button>}
          <div className="lock-links">
            <button type="button" className="link" onClick={() => setLost(true)}>Forgot your password?</button>
            {sure ? <button type="button" className="link" onClick={() => void signOut()}>Yes, clear this device</button> : <button type="button" className="link" onClick={() => setSure(true)}>Sign out</button>}
          </div>
        </form>
      )}
    </main>
  );
}
