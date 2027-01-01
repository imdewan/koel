import { useEffect, useRef, useState } from "react";
import { api, type Passkey } from "../lib/api.ts";
import { canPasskey } from "../lib/passkeys.ts";
import { addPasskey, justTyped, listPasskeys, removePasskey, session, signInWithPasskey } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { toast } from "../lib/ui.ts";
import { Button, cx, PasswordField } from "./bits.tsx";
import { Icon } from "./icons.tsx";

const day = (t: number): string => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(t);
const used = (k: Passkey): string => (!k.createdAt ? "Works on this device" : k.lastUsed ? `Last used ${day(k.lastUsed)}` : `Added ${day(k.createdAt)}, not used yet`);

/** In by passkey alone. `onIn` runs once the vault is open. */
export function WithPasskey({ onIn, label = "Use a passkey", before }: { onIn?: () => void; label?: string; before?: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!canPasskey()) return null;
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      if (before && !(await before())) return setBusy(false);
      await signInWithPasskey();
      onIn?.();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="l" icon="passkey" busy={busy} onClick={() => void go()}>{label}</Button>
      {error && <p className="note error" role="alert">{error}</p>}
    </>
  );
}

/** Adds one. Asks for the master password, or a passkey that is there already, unless the password was typed just now. */
function Adding({ others, onDone, onCancel }: { others: boolean; onDone: () => void; onCancel: () => void }) {
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async (proof?: string | null) => {
    if (proof === "") return setError("Type your master password.");
    setBusy(true);
    setError(null);
    try {
      await addPasskey(proof);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form noValidate className="help stack" onSubmit={(e) => { e.preventDefault(); void add(pass); }}>
      <p className="note">A passkey opens your mail from then on, so Koel checks that it is you first. Then your browser asks where to keep it.</p>
      <PasswordField label="Master password" value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="current-password" error={error} autoFocus />
      <div className="sheet-foot start">
        <Button kind="solid" type="submit" busy={busy}>Add passkey</Button>
        {others && <Button disabled={busy} onClick={() => void add(null)}>Use a passkey I have</Button>}
        <Button kind="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Right after the master password was made: one press, no typing. */
export function FirstPasskey() {
  const [state, setState] = useState<"" | "busy" | "done">("");
  const [error, setError] = useState("");
  if (!canPasskey() || (!justTyped() && state !== "done")) return null;
  const add = async () => {
    setState("busy");
    setError("");
    await addPasskey().then(() => setState("done"), (err: Error) => { setError(err.message); setState(""); });
  };
  return (
    <div className="first-passkey">
      <span className="passkey-mark"><Icon name={state === "done" ? "done" : "passkey"} size={16} /></span>
      <span className="passkey-text"><b>{state === "done" ? "Passkey added" : "Add a passkey too"}</b><small>{state === "done" ? "It signs you in and opens your mail, even if you forget the password." : "Your fingerprint, face or phone opens Koel, even if you forget the password."}</small></span>
      {state !== "done" && <Button size="s" busy={state === "busy"} onClick={() => void add()}>Add</Button>}
      {error && <p className="note error" role="alert">{error}</p>}
    </div>
  );
}

/** Every passkey of this login, in Settings. */
export function Passkeys({ onList }: { onList?: (count: number) => void }) {
  const synced = useStore(session, (s) => s.synced);
  const [list, setList] = useState<Passkey[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const alive = useRef(true);
  const load = () => listPasskeys().then((l) => { if (alive.current) { setList(l); setError(""); onList?.(l.length); } }, (err: Error) => { if (alive.current) setError(err.message); });
  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, []);
  const can = canPasskey();
  const added = () => { setAdding(false); toast("Passkey added. It can sign you in from now on."); void load(); };
  const start = async () => {
    if (!justTyped()) return setAdding(true);
    setBusy(true);
    await addPasskey().then(added, (err: Error) => toast(err.message));
    setBusy(false);
  };
  const rename = async (k: Passkey, name: string) => {
    if (!name.trim() || name.trim() === k.name) return;
    await api.renamePasskey(k.id, name.trim()).then(load, (err: Error) => toast(err.message));
  };
  const remove = async (k: Passkey) => {
    setLeaving(null);
    await removePasskey(k.id).then(() => toast(`${k.name} no longer opens Koel`), (err: Error) => toast(err.message));
    void load();
  };
  return (
    <div className="stack tight">
      {error && <p className="note error" role="alert">{error}</p>}
      {!!list?.length && (
        <ul className="passkeys">
          {list.map((k) => (
            <li key={k.id}>
              <span className="passkey-mark"><Icon name="passkey" size={16} /></span>
              <span className="passkey-text">
                {synced ? <input key={k.name} defaultValue={k.name} aria-label={`Name of ${k.name}`} maxLength={60} onBlur={(e) => void rename(k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /> : <b>{k.name}</b>}
                <small>{used(k)}</small>
              </span>
              <Button size="s" kind={leaving === k.id ? "solid" : "quiet"} className={cx(leaving === k.id && "sure")} onClick={() => (leaving === k.id ? void remove(k) : setLeaving(k.id))} onBlur={() => setLeaving(null)}>{leaving === k.id ? "Remove it" : "Remove"}</Button>
            </li>
          ))}
        </ul>
      )}
      {adding ? <Adding others={!!list?.length} onDone={added} onCancel={() => setAdding(false)} />
        : can ? <div className="sheet-foot start"><Button icon="plus" busy={busy} onClick={() => void start()}>{list?.length ? "Add another" : "Add a passkey"}</Button></div>
        : <p className="note">{window.koel ? "Passkeys belong to a web address, so you add and use them at koel.email in your browser. This app opens with your master password or Touch ID." : "This browser cannot make passkeys here."}</p>}
      {list?.length === 1 && can && !adding && <p className="note">Add one on a second device too. Then losing a phone or laptop never locks you out.</p>}
    </div>
  );
}
