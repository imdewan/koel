import { useEffect, useRef, useState } from "react";
import { MIN_PASSWORD } from "../../shared/crypto.ts";
import { emptyVault, newId } from "../../shared/types.ts";
import { api, type ApiError } from "../lib/api.ts";
import { openDemo } from "../lib/boot.ts";
import { combo } from "../lib/commands.ts";
import { dissolve } from "../lib/dither.ts";
import { clearGoogle, forgetGoogle } from "../lib/google.ts";
import { mailbox, messageCount } from "../lib/mailbox.ts";
import { create, session, update } from "../lib/session.ts";
import { finishSetup, setup, type Step, to } from "../lib/setup.ts";
import { useStore } from "../lib/store.ts";
import { alone, ui } from "../lib/ui.ts";
import { AddAccount } from "./AddAccount.tsx";
import { Button, Choice, cx, Face, Field, Keys, PasswordField, useMedia } from "./bits.tsx";
import { type Look, LookPicker, newSeed, ProfileFace } from "./Look.tsx";
import { Icon, Mark } from "./icons.tsx";
import { CodeStep, NewRecoveryKey, Recover, RecoveryKey, ServerChoice, settleServer, SignIn, Strength, WithGoogle } from "./Login.tsx";
import { Bird } from "./scene.tsx";
import { FirstPasskey } from "./Passkeys.tsx";

/** How much of the bird has arrived at each step. It is whole when the setup is. */
const FILL: Record<Step, number> = { welcome: 1, "sign-in": 1, recover: 1, login: 0.18, recovery: 0.36, profiles: 0.52, accounts: 0.7, practice: 0.86, done: 1 };
const TRAIL: Step[] = ["login", "recovery", "profiles", "accounts", "practice", "done"];

/** One step back. Starting over began at the recovery key, or on the lock screen. */
function back(step: Step): void {
  const over = setup.get().over !== null;
  if (over) setup.set({ over: null });
  if (over && session.get().status === "locked") return setup.set({ active: false, step: "welcome" });
  to(over ? "recover" : step === "recover" ? "sign-in" : "welcome");
}

export function Welcome({ step }: { step: Step }) {
  const at = TRAIL.indexOf(step);
  return (
    <main className={cx("welcome", step === "welcome" && "first")}>
      <div className="welcome-stage drag"><Bird progress={FILL[step]} from={at > 0 ? "right" : "around"} /></div>
      <div className="welcome-side">
        <header className="welcome-top drag">
          {(step === "login" || step === "sign-in" || step === "recover") && <button type="button" className="tool" aria-label="Back" onClick={() => back(step)}><Icon name="back" /></button>}
          <Mark size={24} /><b>Koel</b>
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
  const { google, over } = useStore(setup, (s) => s);
  const [email, setEmail] = useState(google?.email ?? over ?? "");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ email?: string; pass?: string } | null>(null);
  const [asked, setAsked] = useState(false);
  const synced = !!api.config?.sync;
  const mail = email.trim().toLowerCase();
  const make = async (code?: string) => {
    setup.set({ active: true });
    const recoveryKey = await create({ email: mail, password: pass, vault: emptyVault(), synced: !!api.config?.sync, google: !!google, code, over: over !== null });
    clearGoogle();
    setup.set({ recoveryKey, over: null });
    to("recovery");
  };
  const ask = async () => {
    await api.sendCode(mail, over !== null);
    setBusy(false);
    setAsked(true);
  };
  const go = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return setError({ email: "Type a full address, such as name@example.com." });
    if (pass.length < MIN_PASSWORD) return setError({ pass: `Use at least ${MIN_PASSWORD} characters. Four random words work well.` });
    setBusy(true);
    setError(null);
    if (!(await settleServer())) return setBusy(false);
    try {
      // The desktop app may have met this server before it began to ask for codes. Then the server says so itself.
      await (api.config?.codes && !google ? ask() : make().catch((err: ApiError) => (err.code === "confirm" ? ask() : Promise.reject(err))));
    } catch (err) {
      setError({ email: (err as Error).message });
      setBusy(false);
    }
  };
  if (asked) return <CodeStep email={mail} over={over !== null} make={make} back={() => setAsked(false)} />;
  return (
    <form noValidate className="stack login" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h1>{over !== null ? "Start over" : google ? "Choose a master password" : "Create your master login"}</h1>
      <p className="lead">{over !== null ? "Nobody can open your old login without its password or recovery key. You can erase it and make a new one. Your accounts and settings in Koel will be gone. Your mail stays with your email providers." : google ? `You are signed in as ${google.email}. Now pick the password that locks your mail. Google never sees it, and neither do we, so nobody can reset it for you.` : "This one password opens all your accounts. It never leaves this device, so nobody can reset it for you."}</p>
      {google
        ? <>{error?.email && <p className="note error" role="alert">{error.email}</p>}<input type="text" autoComplete="username" value={google.email} readOnly hidden /></>
        : <Field label="Email" type="email" value={email} onChange={(v) => { setEmail(v); setError(null); }} placeholder="name@example.com" autoComplete="username" autoCapitalize="off" autoFocus error={error?.email} hint={api.config?.codes ? "Your login name. We send a code there." : "Only used as your login name."} />}
      <div className="stack tight">
        <PasswordField label={over !== null ? "New master password" : "Master password"} value={pass} onChange={(v) => { setPass(v); setError(null); }} autoComplete="new-password" error={error?.pass} autoFocus={!!google} />
        <Strength value={pass} />
      </div>
      {!synced && <p className="note">This Koel has no database, so your login stays in this browser and does not sync.</p>}
      {!google && <ServerChoice />}
      <Button kind="solid" size="l" type="submit" busy={busy}>{over !== null ? "Email me a code" : "Create login"}</Button>
      {over !== null ? null : google
        ? <p className="other"><button type="button" className="link" onClick={() => void forgetGoogle()}>Use another account</button></p>
        : <><WithGoogle /><p className="other">Have a login already? <button type="button" className="link" onClick={() => to("sign-in")}>Sign in</button></p></>}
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
        <p className="lead">You left before saving the first one. Koel does not keep a copy, so make a new one now.</p>
        <NewRecoveryKey email={email} onDone={onDone} />
      </div>
    );
  }
  return (
    <div className="stack">
      <h1>Save your recovery key</h1>
      <p className="lead">If you forget your master password, this key gets you back in. Koel does not keep a copy.</p>
      <RecoveryKey value={recoveryKey} email={email} onDone={onDone} />
      <FirstPasskey />
    </div>
  );
}

type Making = Look & { id: string; on: boolean };

function Profiles() {
  const had = session.get().vault.profiles;
  /** Most people start with one place for everything. Profiles are for those who want their mail apart. */
  const [apart, setApart] = useState(had.length > 1);
  const [list, setList] = useState<Making[]>(() => had.length > 1 ? had.map((p) => ({ ...p, on: true })) : [{ id: newId("p"), name: "Work", seed: 7, on: true }, { id: newId("p"), name: "Personal", seed: 21, on: true }]);
  const set = (id: string, change: Partial<Making>) => setList((l) => l.map((p) => (p.id === id ? { ...p, ...change } : p)));
  const picked = list.filter((p) => p.on && p.name.trim());
  const [asked, setAsked] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const save = () => {
    if (!apart) {
      update((v) => { v.profiles = [{ ...(v.profiles[0] ?? { id: newId("p"), name: "Personal", seed: 21 }), order: 0, t: Date.now() }]; });
      ui.set({ profileId: session.get().vault.profiles[0].id });
      return to("accounts");
    }
    if (!picked.length) return setAsked(true);
    update((v) => {
      v.profiles = picked.map((p, order) => ({ ...v.profiles.find((x) => x.id === p.id), id: p.id, name: p.name.trim(), seed: p.seed, look: p.look, icon: p.icon, color: p.color, photo: p.photo, order, t: Date.now() }));
    });
    ui.set({ profileId: picked[0].id });
    to("accounts");
  };
  return (
    <div className="stack">
      <h1>Together, or kept apart?</h1>
      <p className="lead">You can change this whenever you like.</p>
      <div className="ways" role="radiogroup" aria-label="How to keep your mail">
        {([[false, "inbox", "Everything together", "All your accounts in one inbox. Each one on its own is a key away."], [true, "work", "Work and private apart", "Profiles with their own accounts, inbox and quiet hours, so work stays out of your weekend."]] as const).map(([value, icon, name, text]) => (
          <button key={name} type="button" role="radio" aria-checked={apart === value} className={cx("way", apart === value && "on")} onClick={() => setApart(value)}><Icon name={icon} size={18} /><b>{name}</b><span>{text}</span></button>
        ))}
      </div>
      {apart && <div className="makings">
        {list.map((p, i) => (
          <div key={p.id} className={cx("making", p.on && "on")} style={{ animationDelay: `${i * 60}ms` }}>
            <button type="button" className="reroll" aria-label={`Change the picture of ${p.name || "this profile"}`} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}><ProfileFace of={p} size={44} /></button>
            <input value={p.name} aria-label="Profile name" placeholder="Name" maxLength={30} onChange={(e) => set(p.id, { name: e.target.value })} autoFocus={!p.name} />
            <label className="switch-only"><input type="checkbox" role="switch" aria-label={`Use ${p.name}`} checked={p.on} onChange={(e) => set(p.id, { on: e.target.checked })} /><i className="switch" aria-hidden="true" /></label>
            {open === p.id && <div className="making-look"><LookPicker value={p} onChange={(change) => set(p.id, change)} />{(p.look ?? "pixels") === "pixels" && <Button size="s" onClick={() => set(p.id, { seed: newSeed() })}>Another pattern</Button>}</div>}
          </div>
        ))}
        <Button icon="plus" kind="quiet" onClick={() => setList((l) => [...l, { id: newId("p"), name: "", seed: newSeed(), on: true }])}>Another profile</Button>
      </div>}
      {apart && asked && !picked.length && <p className="note error" role="alert">Keep at least one profile, and give it a name.</p>}
      <div className="sheet-foot start"><Button kind="solid" size="l" onClick={save}>Continue</Button></div>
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
            <li key={a.id}>{profiles.length > 1 ? <ProfileFace of={profiles.find((p) => p.id === a.profileId)} size={18} /> : <Face email={a.email} size={18} />}<b>{a.email}</b>{profiles.length > 1 && <span>{profiles.find((p) => p.id === a.profileId)?.name}</span>}{firstSync[a.id] ? <span className="n">Loading</span> : <Icon name="done" />}</li>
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
      {!coarse && <ul className="tips"><li><Keys keys="mod+k" />does anything</li><li><Keys keys="?" />shows every key</li>{(!alone() || accounts.length > 1) && <li><Keys keys="ctrl+1" />{alone() ? "switches account" : "switches profile"}</li>}</ul>}
      <div className="sheet-foot start"><Button kind="solid" size="l" autoFocus onClick={() => open(null)}>Open inbox</Button><Button size="l" icon="agent" onClick={() => open("agents")}>Connect an AI agent</Button></div>
    </div>
  );
}
