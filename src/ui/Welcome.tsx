import { useEffect, useRef, useState } from "react";
import { emptyVault, newId } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { openDemo } from "../lib/boot.ts";
import { combo } from "../lib/commands.ts";
import { dissolve } from "../lib/dither.ts";
import { clearGoogle, forgetGoogle } from "../lib/google.ts";
import { mailbox, messageCount } from "../lib/mailbox.ts";
import { create, session, update } from "../lib/session.ts";
import { finishSetup, setup, type Step, to } from "../lib/setup.ts";
import { useStore } from "../lib/store.ts";
import { ui } from "../lib/ui.ts";
import { AddAccount } from "./AddAccount.tsx";
import { Button, Choice, cx, Field, Keys, PasswordField, Tile, useMedia } from "./bits.tsx";
import { Icon, Mark } from "./icons.tsx";
import { NewRecoveryKey, Recover, RecoveryKey, ServerChoice, SignIn, Strength, WithGoogle } from "./Login.tsx";
import { Bird } from "./scene.tsx";

/** How much of the bird has arrived at each step. It is whole when the setup is. */
const FILL: Record<Step, number> = { welcome: 1, "sign-in": 1, recover: 1, login: 0.18, recovery: 0.36, profiles: 0.52, accounts: 0.7, practice: 0.86, done: 1 };
const TRAIL: Step[] = ["login", "recovery", "profiles", "accounts", "practice", "done"];

export function Welcome({ step }: { step: Step }) {
  const at = TRAIL.indexOf(step);
  return (
    <main className={cx("welcome", step === "welcome" && "first")}>
      <div className="welcome-stage drag"><Bird progress={FILL[step]} from={at > 0 ? "right" : "around"} /></div>
      <div className="welcome-side">
        <header className="welcome-top drag">
          <Mark size={24} /><b>Magpie</b>
          {at >= 0 && <ol className="trail" aria-label={`Step ${at + 1} of ${TRAIL.length}`}>{TRAIL.map((s, i) => <li key={s} className={cx(i < at && "past", i === at && "now")} />)}</ol>}
        </header>
        <div className="welcome-step" key={step}>
          {step === "welcome" && <First />}
          {step === "sign-in" && <SignIn />}
          {step === "recover" && <Recover email={setup.get().google?.email} back={() => to("sign-in")} />}
          {step === "login" && <Login />}
          {step === "recovery" && <Recovery />}
          {step === "profiles" && <Profiles />}
          {step === "accounts" && <Accounts />}
          {step === "practice" && <Practice />}
          {step === "done" && <Done />}
        </div>
      </div>
    </main>
  );
}

function First() {
  return (
    <div className="stack first-step">
      <h1 className="hero">Every inbox.<br />One login.</h1>
      <p className="lead big">All your email accounts in one fast, quiet place. Work and personal stay apart, and your AI agents can help. Free, and encrypted so only you can read it.</p>
      <div className="sheet-foot start">
        <Button kind="solid" size="l" onClick={() => to("login")} autoFocus>Get started</Button>
        <Button size="l" onClick={() => to("sign-in")}>Sign in</Button>
      </div>
      <button type="button" className="link" onClick={() => void import("../lib/demo.ts").then(() => dissolve(() => void openDemo()))}>Look around with a demo inbox</button>
    </div>
  );
}

function Login() {
  const google = useStore(setup, (s) => s.google);
  const [email, setEmail] = useState(google?.email ?? "");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ email?: string; pass?: string } | null>(null);
  const synced = !!api.config?.sync;
  const go = async () => {
    const mail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return setError({ email: "Type a full address, such as name@example.com." });
    if (pass.length < 10) return setError({ pass: "Use at least 10 characters. Four random words work well." });
    setBusy(true);
    setError(null);
    try {
      setup.set({ active: true });
      const recoveryKey = await create({ email: mail, password: pass, vault: emptyVault(), synced, google: !!google });
      clearGoogle();
      setup.set({ recoveryKey });
      to("recovery");
    } catch (err) {
      setError({ email: (err as Error).message });
      setBusy(false);
    }
  };
  return (
    <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>{google ? "Choose a master password" : "Create your master login"}</h1>
      <p className="lead">{google ? `You are signed in as ${google.email}. Now pick the password that locks your mail. Google never sees it, and neither do we, so nobody can reset it for you.` : "This one password opens all your accounts. It never leaves this device, so nobody can reset it for you."}</p>
      {!google && <WithGoogle />}
      {google
        ? <>{error?.email && <p className="note error" role="alert">{error.email}</p>}<input type="text" autoComplete="username" value={google.email} readOnly hidden /></>
        : <Field label="Email" type="email" value={email} onChange={setEmail} placeholder="name@example.com" autoComplete="username" autoCapitalize="off" autoFocus={!api.config?.googleLogin} error={error?.email} hint="Only used as your login name." />}
      <div className="stack tight">
        <PasswordField label="Master password" value={pass} onChange={setPass} autoComplete="new-password" error={error?.pass} autoFocus={!!google} />
        <Strength value={pass} />
      </div>
      {!synced && <p className="note">This Magpie has no database, so your login stays in this browser and does not sync.</p>}
      {!google && <ServerChoice />}
      <div className="sheet-foot start"><Button kind="solid" size="l" type="submit" busy={busy} disabled={!email || !pass}>Create login</Button><Button kind="quiet" size="l" onClick={() => (google ? void forgetGoogle() : to("welcome"))}>{google ? "Use another account" : "Back"}</Button></div>
    </form>
  );
}

function Recovery() {
  const { recoveryKey } = useStore(setup, (s) => s);
  const email = useStore(session, (s) => s.email);
  const onDone = () => { setup.set({ recoveryKey: "" }); to("profiles"); };
  if (!recoveryKey) {
    return (
      <div className="stack">
        <h1>Make a new recovery key</h1>
        <p className="lead">You left before saving the first one. Magpie does not keep a copy, so make a new one now.</p>
        <NewRecoveryKey email={email} onDone={onDone} />
      </div>
    );
  }
  return (
    <div className="stack">
      <h1>Save your recovery key</h1>
      <p className="lead">If you forget your master password, this key is the only other way in. Magpie does not keep a copy.</p>
      <RecoveryKey value={recoveryKey} email={email} onDone={onDone} />
    </div>
  );
}

type Making = { id: string; name: string; seed: number; on: boolean };

function Profiles() {
  const had = session.get().vault.profiles;
  const [list, setList] = useState<Making[]>(() => had.length ? had.map((p) => ({ ...p, on: true })) : [{ id: newId("p"), name: "Work", seed: 7, on: true }, { id: newId("p"), name: "Personal", seed: 21, on: true }]);
  const set = (id: string, change: Partial<Making>) => setList((l) => l.map((p) => (p.id === id ? { ...p, ...change } : p)));
  const picked = list.filter((p) => p.on && p.name.trim());
  const save = () => {
    update((v) => {
      v.profiles = picked.map((p, order) => ({ ...v.profiles.find((x) => x.id === p.id), id: p.id, name: p.name.trim(), seed: p.seed, order, t: Date.now() }));
    });
    ui.set({ profileId: picked[0].id });
    to("accounts");
  };
  return (
    <div className="stack">
      <h1>Separate your mail into profiles</h1>
      <p className="lead">Each profile has its own accounts, inbox and quiet hours, so work stays out of your weekend. Switch with one key.</p>
      <div className="makings">
        {list.map((p, i) => (
          <div key={p.id} className={cx("making", p.on && "on")} style={{ animationDelay: `${i * 60}ms` }}>
            <button type="button" className="reroll" aria-label={`Another pattern for ${p.name}`} onClick={() => set(p.id, { seed: Math.floor(Math.random() * 9999) })}><Tile key={p.seed} seed={p.seed} size={44} /></button>
            <input value={p.name} aria-label="Profile name" placeholder="Name" maxLength={30} onChange={(e) => set(p.id, { name: e.target.value })} autoFocus={!p.name} />
            <label className="switch-only"><input type="checkbox" role="switch" aria-label={`Use ${p.name}`} checked={p.on} onChange={(e) => set(p.id, { on: e.target.checked })} /><i className="switch" aria-hidden="true" /></label>
          </div>
        ))}
        <Button icon="plus" kind="quiet" onClick={() => setList((l) => [...l, { id: newId("p"), name: "", seed: Math.floor(Math.random() * 9999), on: true }])}>Another profile</Button>
      </div>
      <div className="sheet-foot start"><Button kind="solid" size="l" disabled={!picked.length} onClick={save}>Continue</Button></div>
    </div>
  );
}

function Accounts() {
  const { profiles, accounts } = useStore(session, (s) => s.vault);
  const firstSync = useStore(ui, (s) => s.firstSync);
  const google = useStore(setup, (s) => s.google);
  const [into, setInto] = useState(profiles[0]?.id ?? "");
  useStore(mailbox, (s) => s.version);
  const next = () => to(matchMedia("(pointer: coarse)").matches ? "done" : "practice");
  return (
    <div className="stack">
      <h1>{accounts.length ? "Add another, or carry on" : "Connect your first account"}</h1>
      <p className="lead">Gmail, iCloud, Fastmail, Yahoo, your own domain: anything with IMAP. Your mail starts loading while you finish.</p>
      {accounts.length > 0 && (
        <ul className="added">
          {accounts.map((a) => (
            <li key={a.id}><Tile seed={profiles.find((p) => p.id === a.profileId)?.seed ?? 1} size={18} /><b>{a.email}</b><span>{profiles.find((p) => p.id === a.profileId)?.name}</span>{firstSync[a.id] ? <span className="n">Loading</span> : <Icon name="done" />}</li>
          ))}
        </ul>
      )}
      {profiles.length > 1 && <Choice label="Add to profile" value={into} options={profiles.map((p) => ({ id: p.id, name: p.name }))} onChange={setInto} />}
      <AddAccount
        key={`${into}-${accounts.length}`} profileId={into} bare first={accounts.length ? undefined : google?.email}
        onAdded={(a) => { const free = profiles.find((p) => p.id !== a.profileId && !session.get().vault.accounts.some((x) => x.profileId === p.id)); if (free) setInto(free.id); }}
        extra={(typing) => <Button kind={accounts.length && !typing ? "solid" : "quiet"} size="l" onClick={next}>{accounts.length ? "Continue" : "Skip for now"}</Button>}
      />
    </div>
  );
}

/* Four keys, tried for real */

const LESSONS = [
  { key: "j", title: "Move down the list", done: "And K goes back up." },
  { key: "e", title: "Finish the conversation", done: "It leaves your inbox, but nothing is deleted." },
  { key: "z", title: "Changed your mind? Undo", done: "Undo works for sending too." },
  { key: "mod+k", title: "Find any command", done: "If you remember one key, make it this one." },
];
const SAMPLE = [["Maya Okafor", "Launch checklist for Thursday"], ["Theo Lindqvist", "Export bug: found it"], ["Priya Raman", "Can you meet Jonas next week?"], ["Sam Park", "Contract, second draft"]];

function Practice() {
  const [n, setN] = useState(0);
  const [at, setAt] = useState(0);
  const [gone, setGone] = useState<number | null>(null);
  const [palette, setPalette] = useState(false);
  const wrong = useRef<HTMLDivElement>(null);
  const press = (key: string) => {
    const want = LESSONS[n]?.key;
    if (!want) return;
    if (key !== want) return void (key.length === 1 && wrong.current?.animate([{ transform: "none" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "none" }], 180));
    if (key === "j") setAt(1);
    if (key === "e") setGone(1);
    if (key === "z") setGone(null);
    if (key === "mod+k") setPalette(true);
    setN(n + 1);
  };
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const k = combo(e);
      if (LESSONS.some((l) => l.key === k)) e.preventDefault();
      if (n >= LESSONS.length && k === "enter") return;
      press(k);
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  });
  const lesson = LESSONS[n];
  let y = -1;
  return (
    <div className="stack">
      <h1>Learn four keys</h1>
      <p className="lead">They cover most of what you do in a day. Try them here.</p>
      <div className="lesson" ref={wrong} aria-live="polite">
        {lesson ? <><button type="button" className="big-key" onClick={() => press(lesson.key)} aria-label={`Press ${lesson.title}`}><Keys keys={lesson.key} /></button><b key={n}>{lesson.title}</b></> : <b key="end">That is all you need. Press ? any time for the rest.</b>}
      </div>
      <div className="practice" aria-hidden="true">
        {SAMPLE.map(([from, subject], i) => {
          if (gone !== i) y++;
          return <div key={from} className={cx("practice-row", (gone !== null && at === i ? gone + 1 : at) === i && "focus", gone === i && "gone")} style={{ transform: `translateY(${(gone === i ? i : y) * 40}px)` }}><b>{from}</b><span>{subject}</span></div>;
        })}
        <div className={cx("practice-palette", palette && "on")}><span>What do you want to do?</span><p>Mark done</p><p>Remind me</p><p>Switch to Work</p></div>
      </div>
      <p className="note lesson-note" key={`d${n}`}>{n > 0 ? LESSONS[n - 1].done : "Nothing here is real mail."}</p>
      <div className="sheet-foot start"><Button kind={lesson ? "quiet" : "solid"} size="l" onClick={() => to("done")} key={lesson ? "skip" : "go"} autoFocus={!lesson}>{lesson ? "Skip" : "Continue"}</Button></div>
    </div>
  );
}

function Done() {
  useStore(mailbox, (s) => s.version);
  const { accounts } = useStore(session, (s) => s.vault);
  const coarse = useMedia("(pointer: coarse)");
  const n = messageCount();
  const open = (settings: "agents" | null) => dissolve(() => {
    finishSetup();
    ui.set({ settings });
  });
  return (
    <div className="stack">
      <h1>You are ready</h1>
      <p className="lead">{accounts.length ? `${n ? `${n.toLocaleString()} messages are here already, and the rest are` : "Your mail is"} on the way. You can start reading now.` : "Add an email account whenever you like. Everything else is set up."}</p>
      {!coarse && <ul className="tips"><li><Keys keys="mod+k" />does anything</li><li><Keys keys="?" />shows every key</li><li><Keys keys="ctrl+1" />switches profile</li></ul>}
      <div className="sheet-foot start"><Button kind="solid" size="l" autoFocus onClick={() => open(null)}>Open inbox</Button><Button size="l" icon="agent" onClick={() => open("agents")}>Connect an AI agent</Button></div>
    </div>
  );
}
