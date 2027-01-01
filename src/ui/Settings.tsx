import { useEffect, useRef, useState } from "react";
import { AI_PROVIDERS, AI_SOURCES, type AiProvider, isModel } from "../../shared/ai.ts";
import { MIN_PASSWORD, sha256 } from "../../shared/crypto.ts";
import { newId, type Agent, type AgentEvent, type AgentScope, type Profile, type Settings as Prefs, type Snippet } from "../../shared/types.ts";
import { removeAccount } from "../lib/accounts.ts";
import { everyTab, firstTab, isOn, moveTab, noteOf, setTabs, showTab, tabName } from "../lib/tabs.ts";
import { aiHasKey, aiWho, useAi } from "../lib/ai.ts";
import { api } from "../lib/api.ts";
import { ROW_STYLES, rowStyle } from "../lib/rows.ts";
import { HomeMark, Sender } from "./List.tsx";
import { HELP, getUpdate, lookForUpdate, mend, restart, sortedAccounts } from "../lib/commands.ts";
import { goToGoogle } from "../lib/google.ts";
import { dissolve, hashSeed } from "../lib/dither.ts";
import { messageCount } from "../lib/mailbox.ts";
import { changePassword, deleteLogin, lock, newSecret, session, update, vault, wrapForAgent } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { alone, homeOf, nameFrom, toast, troubleOf, ui, type Ui } from "../lib/ui.ts";
import { shortDate } from "../lib/when.ts";
import { Button, Choice, CopyButton, cx, Face, Field, Keys, PasswordField, Tile, Toggle, Tool } from "./bits.tsx";
import { Automations } from "./Automations.tsx";
import { ProfileFace } from "./Look.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { NewRecoveryKey, RecoveryKey, Strength } from "./Login.tsx";
import { Passkeys } from "./Passkeys.tsx";

type Page = NonNullable<Ui["settings"]>;
const PAGES: { id: Page; name: string; /** What it is called for someone without profiles. */ single?: string; icon: IconName }[] = [
  { id: "general", name: "General", icon: "settings" }, { id: "accounts", name: "Accounts", icon: "mail" }, { id: "profiles", name: "Profiles and tabs", icon: "user", single: "Tabs and quiet hours" }, { id: "agents", name: "Agents", icon: "agent" },
  { id: "snippets", name: "Snippets", icon: "snippet" }, { id: "automations", name: "Tags and automations", icon: "flow" }, { id: "ai", name: "AI help", icon: "assist" }, { id: "security", name: "Security", icon: "shield" },
];

export function Settings({ page }: { page: Page }) {
  const single = useStore(session, (s) => s.vault.profiles.length < 2);
  const off = useStore(session, (s) => s.vault.settings.ai === "off");
  const nav = useRef<HTMLElement>(null);
  // On a phone the pages are a row that scrolls sideways.
  useEffect(() => void nav.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" }), [page]);
  return (
    <section className="settings" aria-label="Settings">
      <header className="bar drag">
        <Tool icon="back" label="Back to mail" onClick={() => ui.set({ settings: null })} />
        <h1 className="view-title">Settings</h1>
      </header>
      <div className="settings-body">
        <nav className="settings-nav" aria-label="Settings pages" ref={nav}>
          {PAGES.filter((p) => !off || p.id === page || (p.id !== "ai" && p.id !== "agents")).map((p) => <button key={p.id} type="button" className={cx("nav", page === p.id && "on")} aria-current={page === p.id ? "page" : undefined} onClick={() => ui.set({ settings: p.id })}><Icon name={p.icon} /><span>{(single && p.single) || p.name}</span></button>)}
          {!session.get().demo && <button type="button" className="nav leave" onClick={() => ui.set({ overlay: { kind: "sign-out" } })}><Icon name="leave" /><span>Sign out</span></button>}
        </nav>
        <div className="settings-page" key={page}>
          {page === "general" && <General />}
          {page === "accounts" && <Accounts />}
          {page === "profiles" && <Profiles />}
          {page === "agents" && <Agents />}
          {page === "snippets" && <Snippets />}
          {page === "automations" && <Automations />}
          {page === "ai" && <AiHelp />}
          {page === "security" && <Security />}
        </div>
      </div>
    </section>
  );
}

const setPref = (change: Partial<Prefs>) => update((v) => Object.assign(v.settings, change, { t: Date.now() }));
const Group = ({ title, note, children }: { title: string; note?: React.ReactNode; children: React.ReactNode }) => (
  <section className="group"><h2>{title}</h2>{note && <p className="lead">{note}</p>}{children}</section>
);
const Row = ({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) => (
  <div className="row-setting"><span><b>{label}</b>{note && <small>{note}</small>}</span>{children}</div>
);

function General() {
  const { email, demo, vault: { settings: s, accounts } } = useStore(session, (x) => x);
  const version = useStore(ui, (x) => x.version);
  const [login, setLogin] = useState<boolean | null>(null);
  const [links, setLinks] = useState<boolean | null>(null);
  useEffect(() => void window.koel?.loginItem.get().then(setLogin), []);
  useEffect(() => void window.koel?.mailLinks.get().then(setLinks), []);
  const notify = async (on: boolean) => {
    if (on && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      if ((await Notification.requestPermission()) !== "granted") return void toast("Your browser is blocking notifications for Koel. Allow them in its site settings.", { tone: "error" });
    }
    setPref({ notifications: on });
  };
  const allowed = typeof Notification !== "undefined" && Notification.permission === "granted";
  return (
    <>
      {!demo && <Group title="You"><Field label="Your name" value={s.name ?? ""} onChange={(name) => setPref({ name })} placeholder={nameFrom(accounts, email)} autoComplete="name" hint="Koel shows it at the bottom of the sidebar, to you only." /></Group>}
      <Group title="Look">
        <Toggle on={s.light} onChange={(light) => dissolve(() => setPref({ light }))} label="Light mode" note="Koel is dark until you turn this on." />
        <RowLooks />
      </Group>
      <Group title="Reading">
        <Row label="After finishing a conversation"><Choice label="After finishing a conversation" value={s.autoAdvance} options={[{ id: "next", name: "Open the next" }, { id: "list", name: "Back to the list" }]} onChange={(autoAdvance) => setPref({ autoAdvance })} /></Row>
        <Row label="List spacing"><Choice label="List spacing" value={s.density} options={[{ id: "comfortable", name: "Comfortable" }, { id: "compact", name: "Compact" }]} onChange={(density) => setPref({ density })} /></Row>
        <Toggle on={s.images === "load"} onChange={(on) => setPref({ images: on ? "load" : "ask" })} label="Show images" note="Tracking pixels are always blocked, either way." />
        <Toggle on={s.pictures} onChange={(pictures) => setPref({ pictures })} label="Show pictures of people" note="People are looked up at Gravatar by a scrambled form of their address. Companies are looked up by their domain. Nobody can tell from this what you open." />
      </Group>
      <Group title="Sending">
        <Row label="Time to undo a send"><Choice label="Time to undo a send" value={String(s.undoSeconds)} options={["0", "5", "10", "20", "30"].map((n) => ({ id: n, name: n === "0" ? "Off" : `${n}s` }))} onChange={(n) => setPref({ undoSeconds: Number(n) })} /></Row>
      </Group>
      {!demo && <Ai />}
      <Group title="Notifications">
        <Toggle on={s.notifications && allowed} onChange={(on) => void notify(on)} label="Tell me about new mail" note="Only for the Important tab, and only when Koel is not in front." />
      </Group>
      <Group title="On this device">
        <Row label="Mail kept for offline reading and search" note={`${messageCount().toLocaleString()} messages here now, encrypted.`}><Choice label="Mail kept" value={String(s.historyDays)} options={[{ id: "30", name: "1 month" }, { id: "90", name: "3 months" }, { id: "365", name: "1 year" }, { id: "3650", name: "All" }]} onChange={(n) => setPref({ historyDays: Number(n) })} /></Row>
        {!window.koel && matchMedia("(pointer: fine)").matches && <Row label="Koel for your computer" note="An app for Mac, Windows and Linux. New mail shows up at once, and Proton Mail works too."><a className="btn line s" href="https://koel.email/download" target="_blank" rel="noopener noreferrer"><span className="btn-text">Get the app</span></a></Row>}
        {version && <Row label={`Version ${version.current}`} note={version.ready ? `${version.next} is ready. It starts the next time Koel does.` : version.next ? `${version.next} is out. Install it over this one. Your mail and settings stay.` : "Koel keeps itself up to date. Now and then a bigger version has to be installed, and the sidebar tells you."}><Button size="s" onClick={() => (version.ready ? void restart() : version.next ? getUpdate() : void lookForUpdate())}>{version.ready ? "Restart" : version.next ? "Get it" : "Check now"}</Button></Row>}
        {login !== null && <Toggle on={login} onChange={(on) => { setLogin(on); void window.koel!.loginItem.set(on); }} label="Open Koel when you log in" note="Scheduled mail and reminders need Koel to be open somewhere." />}
        {links === false && <Row label="Open email links in Koel" note="When you click an email address on a website or in another app."><Button size="s" onClick={() => void window.koel!.mailLinks.set().then(setLinks)}>Set as default</Button></Row>}
        {!window.koel && "registerProtocolHandler" in navigator && <Row label="Open email links in Koel" note="Your browser will ask you to confirm."><Button size="s" onClick={() => navigator.registerProtocolHandler("mailto", `${location.origin}/app?mailto=%s`)}>Set as default</Button></Row>}
      </Group>
      <Group title="Help">
        <Row label="Help and contact" note="Ask a question, report a problem, or see who makes Koel."><a className="btn line s" href={HELP} target="_blank" rel="noopener noreferrer"><span className="btn-text">Get help</span></a></Row>
      </Group>
    </>
  );
}

/** Six ways to draw a line in the list, each shown with the person's own accounts. */
function RowLooks() {
  const { rows, byAccount } = useStore(session, (s) => s.vault.settings);
  const { accounts, profiles } = useStore(session, (s) => s.vault);
  const on = rowStyle(rows).id;
  const own = alone() ? sortedAccounts().map((a) => a.email) : [...profiles].sort((a, b) => a.order - b.order);
  const [one, two] = [own[0] ?? "you@example.com", own[1] ?? own[0] ?? "work@example.com"];
  const step = (by: number) => setPref({ rows: ROW_STYLES[(ROW_STYLES.findIndex((r) => r.id === on) + by + ROW_STYLES.length) % ROW_STYLES.length].id });
  return (
    <div className="row-looks">
      <div><b id="row-looks">Mail in the list</b><small>{accounts.length > 1 ? `The round picture is the ${alone() || byAccount ? "account" : "profile"} a mail came to.` : "With a second account you also see which one a mail came to."}</small></div>
      <div role="radiogroup" aria-labelledby="row-looks" onKeyDown={(e) => {
        const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        step(by);
        const box = e.currentTarget;
        requestAnimationFrame(() => box.querySelector<HTMLElement>("[aria-checked=true]")?.focus());
      }}>
        {ROW_STYLES.map((r) => (
          <button key={r.id} type="button" role="radio" aria-checked={on === r.id} tabIndex={on === r.id ? 0 : -1} onClick={() => setPref({ rows: r.id })}>
            <span className="sample" aria-hidden="true">
              <span><Sender email="care@koel.email" name="Koel" mark={one} look={r.id} /><HomeMark mark={one} look={r.id} /><time>9:41</time></span>
              <span><Sender email="maya@example.com" name="Maya Okafor" mark={two} look={r.id} /><HomeMark mark={two} look={r.id} /><time>Fri</time></span>
            </span>
            <span className="name">{alone() ? r.name : r.name.replace("Account", "Profile")}{on === r.id && <Icon name="done" size={13} />}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** For people who want none of it. An agent that was let in stays in until it is taken off, so that is said. */
function Ai() {
  const off = useStore(session, (s) => s.vault.settings.ai === "off");
  const synced = useStore(session, (s) => s.synced);
  const [agents, setAgents] = useState(0);
  useEffect(() => { if (off && (synced || api.config?.mode === "desktop")) void api.agents().then((x) => setAgents(x.agents.length)).catch(() => {}); }, [off, synced]);
  return (
    <Group title="AI">
      <Toggle on={!off} onChange={useAi} label="Show AI features" note="Ask Koel, summaries, writing help, AI sorting and AI agents. When this is off, every trace of them is gone. Tabs, tags and your other automations keep working." />
      {off && agents > 0 && <Row label={agents === 1 ? "1 agent can still reach your mail" : `${agents} agents can still reach your mail`} note="Hiding AI does not take away access you gave before."><Button size="s" onClick={() => ui.set({ settings: "agents" })}>Look at {agents === 1 ? "it" : "them"}</Button></Row>}
    </Group>
  );
}

const OTHER = "other";
function AiHelp() {
  const s = useStore(session, (x) => x.vault.settings);
  const demo = useStore(session, (x) => x.demo);
  const [by, setBy] = useState<AiProvider>(() => s.aiProvider ?? aiWho().by);
  const [key, setKey] = useState(s.aiKey ?? "");
  const [list, setList] = useState<string[] | null>(null);
  const [model, setModel] = useState(s.aiModel ?? "");
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [use, setUse] = useState<Awaited<ReturnType<typeof api.aiUsage>> | null>(null);
  const shared = api.config?.ai;
  const on = s.ai === "on";
  useEffect(() => { if (on && shared && !s.aiKey && !demo) void api.aiUsage().then(setUse).catch(() => {}); }, [on, s.aiKey]);
  if (demo) return <Group title="AI help" note="Set up Koel with your own mail to use this."><span /></Group>;
  const src = AI_SOURCES[by];
  const who = aiWho();
  const models = [...new Set([src.model, ...(model ? [model] : []), ...(list ?? [])])];
  /** Saved only once the company has accepted it, so that nobody finds out in the middle of a question. */
  const save = async () => {
    const clean = key.trim();
    if (!clean) return setError("Paste the key first.");
    const name = model.trim() || src.model;
    if (!isModel(name)) return setError("That is not the name of a model.");
    setBusy(true);
    setError("");
    try {
      const found = await api.aiModels(by, clean);
      setList(found);
      if (found.length && !found.includes(name) && !typed) setError(`${src.name} does not list ${name} for this key. It is saved, but pick another model if it does not answer.`);
      setPref({ aiKey: clean, aiProvider: by, aiModel: name, ai: "on" });
      setModel(name);
      toast(`Your ${src.name} key works and is saved`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const drop = () => { setPref({ aiKey: "", aiProvider: undefined, aiModel: undefined }); setKey(""); setModel(""); setList(null); toast("Your key is removed"); };
  const part = use ? Math.min(100, Math.round((use.used / use.most) * 100)) : 0;
  return (
    <>
      <Group title="AI help" note="Goes through your unread mail with you, sums up conversations, drafts replies the way you write, and answers questions about your mail.">
        <Toggle on={on} onChange={(x) => setPref({ ai: x ? "on" : "ask", ...(x ? { aiOk: who.by } : {}) })} label="Use AI help" note={aiHasKey() ? `Only when you ask for something, the messages it needs are sent to ${AI_SOURCES[who.by].name}, by ${AI_SOURCES[who.by].who}. Koel's own server passes them on and keeps nothing.` : "Needs a key of your own, below."} />
        {on && <Row label="Ask me before" note="Bigger changes are moving mail to Trash or spam, unsubscribing, anything AI picked by reading, and more than 20 conversations at once."><Choice label="Ask me before" value={s.aiAsk ?? "big"} options={[{ id: "big", name: "Bigger changes" }, { id: "all", name: "Every change" }]} onChange={(aiAsk) => setPref({ aiAsk })} /></Row>}
        {on && [["Ask Koel", "q"], ["Sum up a conversation", "m"], ["Reply with AI", "w"], ["Write or change text while writing", "mod+j"]].map(([label, keys]) => <Row key={keys} label={label}><Keys keys={keys} /></Row>)}
      </Group>
      {on && use && !s.aiKey && use.model && (
        <Group title="Koel's shared AI" note={`Runs on ${AI_SOURCES[who.by].name}. Everybody gets the same amount each day. With a key of your own there is no limit from Koel.`}>
          <div className="usage"><div className="usage-bar" role="meter" aria-valuenow={part} aria-valuemin={0} aria-valuemax={100} aria-label="Used today"><i style={{ width: `${part}%` }} /></div><small>{part}% used{use.resetAt ? `. Starts over at ${new Date(use.resetAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : " today"}</small></div>
          {who.trains && <p className="note">This key is free of charge, so {AI_SOURCES[who.by].who.split(",")[0]} may use what is sent to improve its products. Use your own key for anything private.</p>}
        </Group>
      )}
      <Group title="Your own key" note={shared ? "Not needed. With your own you choose the company and the model, and pay them for what you use." : "Needed here, because this copy of Koel has no key to share. You choose the company and the model."}>
        <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="field"><label>Company</label><div className="ideas" role="radiogroup" aria-label="Company">{AI_PROVIDERS.map((id) => <button key={id} type="button" role="radio" aria-checked={by === id} className={cx("chip", by === id && "on")} onClick={() => { setBy(id); setList(null); setError(""); setTyped(false); setModel(id === s.aiProvider ? (s.aiModel ?? "") : ""); setKey(id === (s.aiProvider ?? "google") ? (s.aiKey ?? "") : ""); }}>{AI_SOURCES[id].name}</button>)}</div></div>
          <p className="note">Your mail goes to {src.who}. {src.note}</p>
          <PasswordField label={`${src.name} key`} value={key} onChange={(v) => { setKey(v); setError(""); }} autoComplete="off" hint="Kept in your encrypted vault, and only sent along with a question." aside={<a className="link" href={src.keys} target="_blank" rel="noopener noreferrer">Get a key</a>} />
          {typed ? <Field label="Model" value={model} onChange={setModel} placeholder={src.model} spellCheck={false} autoCapitalize="off" hint="Exactly as the company writes it." /> : (
            <div className="field"><label htmlFor="ai-model">Model</label>
              <span className="select wide"><select id="ai-model" value={model || src.model} onChange={(e) => { if (e.target.value === OTHER) { setTyped(true); setModel(""); } else setModel(e.target.value); }}>
                {models.map((m) => <option key={m} value={m}>{m === src.model ? `${m} (small and cheap)` : m}</option>)}
                <option value={OTHER}>Another one</option>
              </select><Icon name="down" size={10} /></span>
              {!list && <p className="note">Save the key to see every model it can use.</p>}
            </div>
          )}
          {error && <p className="note error" role="alert">{error}</p>}
          <div className="sheet-foot start"><Button kind="solid" type="submit" busy={busy}>Check and save</Button>{s.aiKey && <Button kind="quiet" onClick={drop}>Remove my key</Button>}</div>
        </form>
      </Group>
    </>
  );
}

function Accounts() {
  const v = useStore(session, (x) => x.vault);
  const syncing = useStore(ui, (x) => x.syncing);
  const [open, setOpen] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const patch = (id: string, change: object) => update((x) => { const a = x.accounts.find((y) => y.id === id); if (a) Object.assign(a, change, { t: Date.now() }); });
  return (
    <Group title="Accounts" note="Passwords are encrypted with your master password before they are saved anywhere.">
      <div className="cards">
        {v.accounts.map((a) => {
          const state = syncing[a.id];
          const trouble = troubleOf(state);
          return (
            <article key={a.id} data-menu="account" data-id={a.id} className={cx("card", open === a.id && "open")}>
              <div className="card-top">
              <button type="button" className="card-head" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
                <Face email={a.email} size={28} />
                <span><b>{a.email}</b><small className={trouble ? "error" : undefined}>{trouble ? (trouble.fix ? trouble.why : `${trouble.why} Koel keeps trying.`) : (alone(v) ? (state === "busy" ? "Syncing" : "Connected") : `${v.profiles.find((p) => p.id === a.profileId)?.name ?? ""}, ${state === "busy" ? "syncing" : "connected"}`)}</small></span>
                <Icon name="down" size={12} />
              </button>
              {trouble && <Button size="s" kind="solid" onClick={() => mend(a.id)}>{trouble.fix ? "Connect again" : "Try again"}</Button>}
              </div>
              <div className={cx("unfold", open === a.id && "open")}>
                <div>
                  <div className="stack card-body">
                    <Field label="Your name" value={a.name} onChange={(name) => patch(a.id, { name })} placeholder="Shown on mail you send" />
                    <div className="field"><label htmlFor={`sig-${a.id}`}>Signature</label><textarea id={`sig-${a.id}`} rows={3} value={a.signature ?? ""} onChange={(e) => patch(a.id, { signature: e.target.value })} /></div>
                    {v.profiles.length > 1 && <div className="field"><label>Profile</label><Choice label="Profile" value={a.profileId} options={v.profiles.map((p) => ({ id: p.id, name: p.name }))} onChange={(profileId) => patch(a.id, { profileId })} /></div>}
                    <div className="sheet-foot start">
                      <Button size="s" onClick={() => ui.set({ overlay: { kind: "add-account", accountId: a.id } })}>Change password</Button>
                      {sure === a.id ? <Button size="s" kind="solid" onClick={() => { removeAccount(a.id); toast(`${a.email} is removed. Nothing was deleted from your email provider.`); }}>Remove from Koel</Button> : <Button size="s" kind="quiet" onClick={() => setSure(a.id)}>Remove</Button>}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <Button icon="plus" onClick={() => ui.set({ overlay: { kind: "add-account", profileId: ui.get().profileId ?? undefined } })}>Add an account</Button>
    </Group>
  );
}

const minutes = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const fromTime = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function Profiles() {
  const v = useStore(session, (x) => x.vault);
  const edit = (id: string, change: object) => update((x) => { const p = x.profiles.find((y) => y.id === id); if (p) Object.assign(p, change, { t: Date.now() }); });
  const single = v.profiles.length < 2;
  const first = firstTab(null, v);
  const byAccount = (on: boolean) => {
    setPref({ byAccount: on });
    const profileId = homeOf(vault().profiles[0]?.id);
    ui.set({ profileId, accountId: null, split: firstTab(profileId), open: null, focus: null, selected: new Set() });
  };
  const quiet = (p: Profile) => (
    <div className="quiet-hours">
      <Toggle on={!!p.quiet} onChange={(on) => edit(p.id, { quiet: on ? { from: 18 * 60, to: 9 * 60, weekends: true } : undefined })} label="Quiet hours" note={single ? "No notifications between these times." : "No notifications from this profile."} />
      {p.quiet && (
        <div className="quiet-times">
          <input type="time" aria-label="Quiet from" value={minutes(p.quiet.from)} onChange={(e) => e.target.value && edit(p.id, { quiet: { ...p.quiet!, from: fromTime(e.target.value) } })} />
          <span>until</span>
          <input type="time" aria-label="Quiet until" value={minutes(p.quiet.to)} onChange={(e) => e.target.value && edit(p.id, { quiet: { ...p.quiet!, to: fromTime(e.target.value) } })} />
          <label className="check"><input type="checkbox" checked={p.quiet.weekends} onChange={(e) => edit(p.id, { quiet: { ...p.quiet!, weekends: e.target.checked } })} />And weekends</label>
        </div>
      )}
    </div>
  );
  return (
    <>
      {single ? v.profiles[0] && <Group title="Quiet hours">{quiet(v.profiles[0])}</Group> : <Group title="Profiles" note="Each profile has its own accounts, tabs and quiet hours. Switch with Control and a number.">
        <div className="cards">
          {v.profiles.map((p) => {
            const count = v.accounts.filter((a) => a.profileId === p.id).length;
            return (
              <article key={p.id} data-menu="profile" data-id={p.id} className="card">
                <div className="card-head">
                  <ProfileFace of={p} size={36} />
                  <span><b>{p.name}</b><small>{count === 1 ? "1 account" : `${count} accounts`}</small></span>
                  <Button size="s" onClick={() => ui.set({ overlay: { kind: "profile", id: p.id } })}>Edit</Button>
                  <Tool icon="trash" label="Delete profile" onClick={() => ui.set({ overlay: { kind: "delete-profile", id: p.id } })} />
                </div>
                {quiet(p)}
              </article>
            );
          })}
        </div>
        <Toggle on={!!v.settings.byAccount} onChange={byAccount} label="Go by account instead" note="The sidebar lists your accounts, as if there were no profiles. Your profiles keep their tabs and quiet hours." />
        <Button icon="plus" onClick={() => ui.set({ overlay: { kind: "profile", id: null } })}>New profile</Button>
      </Group>}
      <Group title="Tabs" note="Koel sorts your inbox into tabs by itself. Keep the ones you like, in the order you like. A tab you hide loses no mail.">
        <Row label="Open first" note="The tab you see when you open the inbox."><span className="select"><select aria-label="Open first" value={first} onChange={(e) => setTabs({ first: e.target.value })}>{everyTab(v).filter((t) => t.on).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select><Icon name="down" size={10} /></span></Row>
        {everyTab(v).map((t, i, all) => {
          const fixed = t.id === "important" && !isOn(v, "all");
          const place = t.own && !single ? `, in ${v.profiles.find((p) => p.id === t.own!.profileId)?.name ?? "every profile"}` : "";
          return (
            <div key={t.id} className={cx("row-setting tab-row", !t.on && "hidden")}>
              <span><b>{t.name}</b><small>{t.own ? t.own.query + place : fixed ? "Always here while All is hidden." : noteOf(t.id)}</small></span>
              <span className="tools">
                <Tool icon="up" label={`Move ${t.name} up`} disabled={!i} onClick={() => moveTab(t.id, -1)} />
                <Tool icon="down" label={`Move ${t.name} down`} disabled={i === all.length - 1} onClick={() => moveTab(t.id, 1)} />
                <Tool icon="draft" label={t.own ? "Edit" : "Rename"} onClick={() => ui.set({ overlay: { kind: "split", id: t.id } })} />
                {t.own && <Tool icon="trash" label="Remove tab" onClick={() => update((x) => { x.gone[t.id] = Date.now(); x.splits = x.splits.filter((y) => y.id !== t.id); })} />}
                <label className="switch-only"><input type="checkbox" role="switch" aria-label={`Show ${t.name}`} checked={t.on} disabled={fixed} onChange={(e) => showTab(t.id, e.target.checked)} /><i className="switch" aria-hidden="true" /></label>
              </span>
            </div>
          );
        })}
        <Button icon="plus" onClick={() => ui.set({ overlay: { kind: "split" } })}>Add a tab</Button>
      </Group>
      {single && (
        <Group title="Work and private">
          <Row label="Keep them apart" note="Gives each side its own inbox, tabs and quiet hours."><Button size="s" onClick={() => ui.set({ overlay: { kind: "separate" } })}>Separate</Button></Row>
        </Group>
      )}
      {v.rules.length > 0 && (
        <Group title="Sorted senders" note="Mail from these addresses always goes where you said.">
          {v.rules.map((r) => <Row key={r.id} label={r.id} note={`Always ${tabName(r.tab ?? (r.promo ? "promo" : r.cat))}`}><Tool icon="close" label="Forget this" onClick={() => update((x) => { x.gone[r.id] = Date.now(); x.rules = x.rules.filter((y) => y.id !== r.id); })} /></Row>)}
        </Group>
      )}
    </>
  );
}

/* Agents */

export const SCOPE_TEXT: Record<AgentScope, [string, string]> = {
  read: ["Read and search mail", "Always on. An agent cannot do anything useful without it."],
  organize: ["Organise mail", "Mark done, star, move, set reminders. Nothing is deleted for good."],
  draft: ["Write drafts", "You review and send them yourself."],
  send: ["Send mail", "The agent can send in your name without asking you first."],
};
export function ScopePicker({ scopes, onChange }: { scopes: AgentScope[]; onChange: (s: AgentScope[]) => void }) {
  return (
    <div className="scopes">
      {(Object.keys(SCOPE_TEXT) as AgentScope[]).map((s) => (
        <label key={s} className="check big">
          <input type="checkbox" checked={scopes.includes(s)} disabled={s === "read"} onChange={(e) => onChange(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />
          <span><b>{SCOPE_TEXT[s][0]}</b><small>{SCOPE_TEXT[s][1]}</small></span>
        </label>
      ))}
    </div>
  );
}
export function ProfilePicker({ picked, onChange }: { picked: string[]; onChange: (ids: string[]) => void }) {
  const profiles = useStore(session, (s) => s.vault.profiles);
  // One that was limited to a profile that is gone still needs a way back to the mail.
  if (profiles.length < 2 && picked.every((id) => profiles.some((p) => p.id === id))) return null;
  const all = !picked.length;
  // An empty list means every profile, so taking the last one away must not quietly open all of them.
  const pick = (id: string, on: boolean) => {
    if (on && picked.length === 1) return toast("Choose another profile first, or Everything");
    onChange(on ? picked.filter((x) => x !== id) : [...picked, id]);
  };
  return (
    <div className="field">
      <label>Which mail it can see</label>
      <div className="ideas">
        <button type="button" className={cx("chip", all && "on")} aria-pressed={all} onClick={() => onChange([])}>Everything</button>
        {profiles.length > 1 && profiles.map((p) => {
          const on = picked.includes(p.id);
          return <button key={p.id} type="button" className={cx("chip", on && "on")} aria-pressed={on} onClick={() => pick(p.id, on)}><ProfileFace of={p} size={12} />{p.name}</button>;
        })}
      </div>
    </div>
  );
}

type Guide = { id: string; name: string; steps: string[]; code?: (url: string) => string; key?: boolean; /** Words for the agent, not code. */ say?: boolean };
const GUIDES: Guide[] = [
  { id: "claude", name: "Claude", steps: ["In Claude, open Settings, then Connectors.", "Choose Add custom connector and paste the address above.", "Press Connect. Koel opens and asks what Claude may do."] },
  { id: "chatgpt", name: "ChatGPT", steps: ["In ChatGPT, open Settings, then Connectors. Custom connectors need developer mode, under Advanced.", "Create a connector and paste the address above.", "Koel opens and asks what ChatGPT may do."] },
  { id: "muse", name: "Muse", say: true, steps: ["Create a key below and copy it.", "Say this to Muse, Meta's agent.", "When it asks for the key, paste it into the secure box it opens, never into the chat."], code: (u) => `Create a custom connector to Koel, my email. It is a hosted MCP server over streamable HTTP at ${u} and it requires an Authorization header with a bearer token.` },
  { id: "claude-code", name: "Claude Code", steps: ["Run this, then type /mcp in Claude Code to sign in."], code: (u) => `claude mcp add --transport http koel ${u}` },
  { id: "codex", name: "Codex", steps: ["Run these two commands. The second opens Koel to approve it."], code: (u) => `codex mcp add koel --url ${u}\ncodex mcp login koel` },
  { id: "cursor", name: "Cursor", steps: ["Add this to ~/.cursor/mcp.json, then press Connect in Cursor's MCP settings."], code: (u) => JSON.stringify({ mcpServers: { koel: { url: u } } }, null, 2) },
  { id: "vscode", name: "VS Code", steps: ["Add this to .vscode/mcp.json, then start the server from that file."], code: (u) => JSON.stringify({ servers: { koel: { type: "http", url: u } } }, null, 2) },
  { id: "gemini", name: "Gemini CLI", steps: ["Run this, then /mcp auth koel inside Gemini CLI."], code: (u) => `gemini mcp add --transport http koel ${u}` },
  { id: "muse-code", name: "Muse Code", steps: ["Add this to ~/.config/muse/settings.json, then run: muse mcp login koel"], code: (u) => JSON.stringify({ schema_version: 1, mcp_servers: { koel: { transport: "streamable_http", url: u } } }, null, 2) },
  { id: "other", name: "Anything else", key: true, steps: ["Create a key below. Any MCP client can use it as a bearer token.", "Agents without MCP can call the same tools over plain HTTP. The description is at /openapi.json."], code: (u) => `curl ${u.replace(/\/mcp$/, "")}/api/tools/list_mail \\\n  -H "Authorization: Bearer YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"unread": true}'` },
];

function Agents() {
  const { synced, demo } = useStore(session, (s) => s);
  const [data, setData] = useState<{ agents: Agent[]; events: AgentEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guide, setGuide] = useState("claude");
  const [making, setMaking] = useState(false);
  const available = (synced || api.config?.mode === "desktop") && !demo;
  const load = () => api.agents().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => {
    if (!available) return;
    void load();
    const timer = setInterval(() => !document.hidden && void load(), 10_000);
    return () => clearInterval(timer);
  }, [available]);
  const url = api.config?.mcp ?? `${location.origin}/mcp`;
  const g = GUIDES.find((x) => x.id === guide)!;
  const local = api.config?.mode === "desktop" && !api.config.syncServer;
  const bridge = local && guide === "claude" ? api.config?.bridge : undefined;
  const steps = bridge ? ["Create a key below and copy it.", "In the Claude app, open Settings, then Developer, then Edit Config.", "Add this with your key in it, then restart Claude."] : g.steps;
  const code = bridge ? JSON.stringify({ mcpServers: { koel: { command: bridge.command, args: bridge.args, env: { ...bridge.env, KOEL_KEY: "YOUR_KEY" } } } }, null, 2) : g.code?.(url);
  return (
    <>
      <Group title="Connect an agent" note="Any AI agent that speaks MCP can use your inbox: ask it to find a message, tidy up, or draft replies. You choose what each one may do.">
        {!available && <div className="help"><p>{demo ? "Agents work with a real Koel login. This demo only shows how it looks." : "This Koel keeps your vault in this browser only, so there is nothing for an agent to reach. Use the desktop app, or a Koel server with a database."}</p></div>}
        <div className="copy-line"><code>{url}</code><CopyButton text={url} size="s">Copy address</CopyButton></div>
        <div className="guide">
          <div className="guide-tabs" role="tablist" aria-label="Agent">{GUIDES.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x.id === guide} onClick={() => setGuide(x.id)}>{x.name}</button>)}</div>
          <div className="guide-body" key={guide}>
            {local && ["claude", "chatgpt", "muse"].includes(guide) && <p className="lead">{bridge ? "These steps are for the Claude app on this computer. The Claude website cannot reach it, so use a Koel server for that." : `This app's address only works for agents on this computer. ${g.name} runs on the web and cannot reach it, so use a Koel server for that.`}</p>}
            <ol>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
            {code && <div className={cx("code", g.say && "say")}><pre>{code}</pre><CopyButton text={code} size="s" kind="quiet" /></div>}
          </div>
        </div>
      </Group>
      <Group title="Connected agents">
        {error && <p className="note error">{error}</p>}
        {data?.agents.length === 0 && <p className="lead">None yet.</p>}
        <div className="cards">{data?.agents.map((a) => <AgentCard key={a.id} a={a} changed={load} />)}</div>
        <Button icon="key" disabled={!available} onClick={() => setMaking(true)}>Create a key</Button>
        {making && <NewKey onDone={() => { setMaking(false); void load(); }} />}
      </Group>
      {!!data?.events.length && (
        <Group title="What they did" note="The last 50 actions. The contents of your mail are never recorded.">
          <ul className="events">{data.events.map((e) => <li key={e.id}><time>{shortDate(e.at)}</time><b>{e.agentName}</b><span className={e.ok ? undefined : "error"}>{e.summary}</span></li>)}</ul>
        </Group>
      )}
    </>
  );
}

function AgentCard({ a, changed }: { a: Agent; changed: () => void }) {
  const profiles = useStore(session, (s) => s.vault.profiles);
  const [open, setOpen] = useState(false);
  const names = a.profiles.map((id) => profiles.find((p) => p.id === id)?.name).filter(Boolean);
  // Without profiles there is only one place, and it goes without saying. One that was limited to a deleted profile sees nothing.
  const where = a.profiles.length ? (names.length ? (profiles.length > 1 ? `in ${names.join(", ")}` : "") : "but the profile it was limited to is gone, so it sees no mail") : profiles.length > 1 ? "in every profile" : "";
  const save = (scopes: AgentScope[], ids: string[]) => void api.updateAgent(a.id, { scopes, profiles: ids }).then(changed).catch((e: Error) => toast(e.message, { tone: "error" }));
  return (
    <article className={cx("card", open && "open")}>
      <button type="button" className="card-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Tile seed={hashSeed(a.name)} size={28} />
        <span><b>{a.name}</b><small>{a.scopes.map((s) => SCOPE_TEXT[s][0].toLowerCase()).join(", ")} {where}. {a.lastUsed ? `Used ${shortDate(a.lastUsed)}` : "Not used yet"}</small></span>
        <Icon name="down" size={12} />
      </button>
      <div className={cx("unfold", open && "open")}><div><div className="stack card-body">
        <ScopePicker scopes={a.scopes} onChange={(s) => save(s, a.profiles)} />
        <ProfilePicker picked={a.profiles} onChange={(p) => save(a.scopes, p)} />
        <div className="sheet-foot start"><Button size="s" onClick={() => void api.removeAgent(a.id).then(() => { changed(); toast(`${a.name} is disconnected`); })}>Disconnect</Button></div>
      </div></div></div>
    </article>
  );
}

function NewKey({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<AgentScope[]>(["read", "organize", "draft"]);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const make = async () => {
    if (!name.trim()) return setError("Give the key a name, so you know what uses it.");
    setBusy(true);
    setError(null);
    try {
      const secret = newSecret("koel_");
      await api.addAgent({ name: name.trim(), scopes, profiles, hash: await sha256(secret), wrap: await wrapForAgent(pass, secret) });
      setKey(secret);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (key) {
    return (
      <div className="help stack">
        <b>Copy this key now. It is not shown again.</b>
        <div className="copy-line"><code>{key}</code><CopyButton text={key} size="s" /></div>
        <div className="sheet-foot start"><Button kind="solid" size="s" onClick={onDone}>I have it</Button></div>
      </div>
    );
  }
  return (
    <form noValidate className="help stack" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <Field label="Name" value={name} onChange={setName} placeholder="My script" autoFocus />
      <ScopePicker scopes={scopes} onChange={setScopes} />
      <ProfilePicker picked={profiles} onChange={setProfiles} />
      <PasswordField label="Master password" value={pass} onChange={setPass} autoComplete="current-password" error={error} hint="Needed so the key can open your encrypted accounts." />
      <div className="sheet-foot start"><Button kind="solid" type="submit" busy={busy}>Create key</Button><Button kind="quiet" onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function Snippets() {
  const list = useStore(session, (s) => s.vault.snippets);
  const [edit, setChange] = useState<Snippet | null>(null);
  const [error, setError] = useState("");
  const setEdit = (next: Snippet | null) => { setChange(next); setError(""); };
  const save = () => {
    if (!edit) return;
    if (!edit.name.trim() || !edit.body.trim()) return setError(edit.name.trim() ? "Write the text it should add." : "Give it a name.");
    update((v) => {
      const i = v.snippets.findIndex((s) => s.id === edit.id);
      const next = { ...edit, name: edit.name.trim(), t: Date.now() };
      if (i >= 0) v.snippets[i] = next;
      else v.snippets.push(next);
    });
    setEdit(null);
  };
  return (
    <Group title="Snippets" note={<>Text you send often. While writing, press the snippet key and pick one. <code>{"{first}"}</code> becomes the person's first name and <code>{"{my_first}"}</code> yours.</>}>
      {!edit && list.map((s) => (
        <Row key={s.id} label={s.name} note={s.body.replace(/\s+/g, " ").slice(0, 90)}>
          <span className="tools"><Tool icon="draft" label="Edit" onClick={() => setEdit(s)} /><Tool icon="trash" label="Delete" onClick={() => update((v) => { v.gone[s.id] = Date.now(); v.snippets = v.snippets.filter((x) => x.id !== s.id); })} /></span>
        </Row>
      ))}
      {edit ? (
        <form noValidate className="help stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label="Name" value={edit.name} onChange={(name) => setEdit({ ...edit, name })} placeholder="Book a call" autoFocus />
          <Field label="Subject, if it starts a message" value={edit.subject ?? ""} onChange={(subject) => setEdit({ ...edit, subject: subject || undefined })} />
          <div className="field"><label htmlFor="snippet-body">Text</label><textarea id="snippet-body" rows={7} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder={"Hi {first},\n\nWould Tuesday work?"} /></div>
          {error && <p className="note error" role="alert">{error}</p>}
          <div className="sheet-foot start"><Button kind="solid" type="submit">Save</Button><Button kind="quiet" onClick={() => setEdit(null)}>Cancel</Button></div>
        </form>
      ) : <Button icon="plus" onClick={() => setEdit({ id: newId("s"), name: "", body: "", t: 0 })}>New snippet</Button>}
    </Group>
  );
}

function Security() {
  const { email, synced, demo, vault } = useStore(session, (s) => s);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [renew, setRenew] = useState(false);
  const [hasKeys, setHasKeys] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closePass, setClosePass] = useState("");
  const [closeError, setCloseError] = useState<string | null>(null);
  const [touch, setTouch] = useState<{ can: boolean; on: boolean }>({ can: false, on: false });
  const [touchPass, setTouchPass] = useState<string | null>(null);
  const [touchError, setTouchError] = useState<string | null>(null);
  useEffect(() => {
    const t = window.koel?.touchId;
    if (t) void Promise.all([t.available(), t.enabled()]).then(([can, on]) => setTouch({ can, on }));
  }, []);
  /** Null until the server has answered. */
  const [google, setGoogle] = useState<boolean | null>(null);
  const canGoogle = synced && !demo && !!api.config?.googleLogin;
  useEffect(() => {
    if (canGoogle) void api.me().then((me) => setGoogle(me.google), () => {});
  }, [canGoogle]);
  const flipGoogle = async (on: boolean) => {
    try {
      if (on) return await goToGoogle(true);
      await api.leaveGoogle();
      setGoogle(false);
    } catch (err) {
      toast((err as Error).message);
    }
  };
  if (demo) return <Group title="Security"><p className="lead">The demo has no login. Everything in it disappears when you close it.</p></Group>;
  const change = async (byPasskey = false) => {
    if (!current && !byPasskey) return setError("Type your current password too.");
    if (next.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    setBusy(true);
    setError(null);
    try {
      setRecovery(await changePassword(byPasskey ? null : current, next));
      setCurrent("");
      setNext("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Group title="Master login" note={<>{email}. {synced ? "Your vault is encrypted on this device before it is synced, so the server cannot read it." : "Your vault is kept on this device only."}</>}>
        <Row label="Lock after no activity"><Choice label="Lock after" value={String(vault.settings.autoLockMinutes)} options={[{ id: "0", name: "Never" }, { id: "5", name: "5 min" }, { id: "30", name: "30 min" }, { id: "240", name: "4 hours" }]} onChange={(n) => setPref({ autoLockMinutes: Number(n) })} /></Row>
        {google !== null && <Toggle on={google} label="Sign in with Google" note="Instead of typing your email. You still type your master password on a new device." onChange={(on) => void flipGoogle(on)} />}
        {touch.can && <Toggle on={touch.on} label="Unlock with Touch ID" note="Your master password is kept in this Mac's keychain." onChange={(on) => { setTouchError(null); if (on) setTouchPass(""); else void window.koel!.touchId.disable().then(() => setTouch({ can: true, on: false })); }} />}
        {touchPass !== null && (
          <form noValidate className="help stack" onSubmit={async (e) => {
            e.preventDefault();
            if (!touchPass) return setTouchError("Type your master password.");
            try {
              await wrapForAgent(touchPass, "check");
              const ok = await window.koel!.touchId.enable(touchPass);
              setTouch({ can: true, on: ok });
              setTouchPass(null);
            } catch (err) { setTouchError((err as Error).message); }
          }}>
            <PasswordField label="Master password" value={touchPass} onChange={(v) => { setTouchPass(v); setTouchError(null); }} error={touchError} autoFocus />
            <div className="sheet-foot start"><Button kind="solid" type="submit">Turn on Touch ID</Button><Button kind="quiet" onClick={() => setTouchPass(null)}>Cancel</Button></div>
          </form>
        )}
        <div className="sheet-foot start"><Button icon="lock" onClick={() => void lock()}>Lock now</Button><Button icon="leave" onClick={() => ui.set({ overlay: { kind: "sign-out" } })}>Sign out</Button></div>
      </Group>
      <Group title="Passkeys" note="Sign in and unlock with a fingerprint, face, phone or security key. Each one also gets you back in if you forget your master password. Add as many as you like.">
        <Passkeys onList={(n) => setHasKeys(n > 0)} />
      </Group>
      <Group title="Change master password" note="You also get a new recovery key. The old one stops working.">
        {recovery ? <RecoveryKey value={recovery} email={email} onDone={() => { setRecovery(null); toast("Your master password is changed"); }} /> : (
          <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); void change(); }}>
            <PasswordField label="Current password" value={current} onChange={(v) => { setCurrent(v); setError(null); }} autoComplete="current-password" />
            <PasswordField label="New password" value={next} onChange={(v) => { setNext(v); setError(null); }} autoComplete="new-password" error={error} />
            <Strength value={next} />
            <div className="sheet-foot start"><Button type="submit" busy={busy}>Change password</Button>{hasKeys && <Button kind="quiet" disabled={busy} onClick={() => void change(true)}>I forgot it, use a passkey</Button>}</div>
          </form>
        )}
      </Group>
      <Group title="Recovery key" note="Lost it? Make a new one. The old one stops working.">
        {renew ? <NewRecoveryKey email={email} onDone={() => { setRenew(false); toast("Your new recovery key is in place"); }} /> : <Button onClick={() => setRenew(true)}>Make a new key</Button>}
      </Group>
      <Group title="Delete this login" note="Removes your vault, agents and everything saved here. Your email accounts themselves are not touched.">
        {closing ? (
          <form noValidate className="help stack" onSubmit={(e) => { e.preventDefault(); if (!closePass) return setCloseError("Type your master password."); void deleteLogin(closePass).catch((err: Error) => setCloseError(err.message)); }}>
            <PasswordField label="Master password" value={closePass} onChange={(v) => { setClosePass(v); setCloseError(null); }} error={closeError} hint="This cannot be undone." autoFocus />
            <div className="sheet-foot start"><Button kind="solid" type="submit">Delete everything</Button><Button kind="quiet" onClick={() => setClosing(false)}>Cancel</Button></div>
          </form>
        ) : <Button onClick={() => setClosing(true)}>Delete login</Button>}
      </Group>
    </>
  );
}
