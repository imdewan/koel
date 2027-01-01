import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { markdownToHtml } from "../../shared/markdown.ts";
import { providerForDomain } from "../../shared/providers.ts";
import { newId, type Profile } from "../../shared/types.ts";
import { remind, waiting } from "../lib/actions.ts";
import { aiShown, withAi } from "../lib/ai.ts";
import { api } from "../lib/api.ts";
import { setTag, tagNamed } from "../lib/automate.ts";
import { openChat } from "../lib/chat.ts";
import { tagsOf } from "../lib/noted.ts";
import { act, type Command, commands, deleteProfile, editor, folderCommands, groupName, moveCommand, sortedAccounts, sortedProfiles, switchProfile, titleOf } from "../lib/commands.ts";
import { index, people, thread } from "../lib/mailbox.ts";
import { compose, newMessage, outboxCount, patchDraft, sendLater } from "../lib/outbox.ts";
import { lock, session, signOut, update, vault } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { nameTab, tabName, usualName } from "../lib/tabs.ts";
import { dismiss, go, toast, ui, type Toast } from "../lib/ui.ts";
import { parseWhen, presets, fullDate } from "../lib/when.ts";
import { AddAccount } from "./AddAccount.tsx";
import { Button, Choice, cx, Face, Field, Keys, Sheet, Toggle } from "./bits.tsx";
import { FilterSheet } from "./Filter.tsx";
import { Dot } from "./Tags.tsx";
import { type Look, LookPicker, newSeed, ProfileButton } from "./Look.tsx";
import { AiConsent, SortConsent } from "./Assist.tsx";
import { Icon } from "./icons.tsx";

const close = () => ui.set({ overlay: null });

const Preview = lazy(() => import("./Preview.tsx").then((m) => ({ default: m.Preview })));

export function Overlays() {
  const o = useStore(ui, (s) => s.overlay);
  if (!o) return null;
  switch (o.kind) {
    case "palette": return <Palette />;
    case "remind": return <WhenSheet title="Remind me" toggle="Only if nobody replies" pick={(d, only) => { close(); act((ids) => remind(ids, d, only), o.threads); }} />;
    case "send-later": return <WhenSheet title="Send later" note="Goes out while Koel is open on one of your devices, or as soon as it next is." pick={(d) => { const x = active(); close(); if (x) sendLater(x, d); }} />;
    case "remind-reply": return <WhenSheet title="Remind me if nobody replies by" pick={(d) => { const x = active(); close(); if (x) patchDraft(x.id, { remindAt: d.getTime() }); }} clear={active()?.remindAt ? () => { patchDraft(active()!.id, { remindAt: undefined }); close(); } : undefined} />;
    case "move": return <MoveSheet threads={o.threads} />;
    case "snippets": return <SnippetSheet />;
    case "shortcuts": return <Shortcuts />;
    case "add-account": return <Sheet label="Add an email account" className="account-sheet" onClose={close}><AddAccount profileId={o.profileId} accountId={o.accountId} onDone={close} /></Sheet>;
    case "profile": return <ProfileSheet id={o.id} />;
    case "files": return <Suspense><Preview files={o.files} at={o.at} /></Suspense>;
    case "separate": return <SeparateSheet />;
    case "delete-profile": return <DeleteProfile id={o.id} />;
    case "split": return <SplitSheet id={o.id} like={o} />;
    case "filter": return <FilterSheet onClose={close} />;
    case "sign-out": return <SignOut />;
    case "tag": return <TagSheet threads={o.threads} />;
    case "ai-sort": return <SortConsent run={o.run} />;
    case "ai-consent": return <AiConsent run={o.run} />;
    default: return null;
  }
}
const active = () => {
  const s = compose.get();
  return s.active ? s.drafts[s.active] : undefined;
};

/* A list you type into. The palette, snippets and folders all share it. */

type Item = { id: string; title: string; detail?: string; keys?: string; group?: string; icon?: React.ReactNode; run: () => void };

function Picker({ label, placeholder, find, foot, none }: { label: string; placeholder: string; find: (q: string) => Item[]; foot?: React.ReactNode; none?: string }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const items = useMemo(() => find(q), [q, find]);
  const list = useRef<HTMLDivElement>(null);
  const byMouse = useRef(false);
  useEffect(() => setAt(0), [q]);
  useLayoutEffect(() => {
    if (!byMouse.current) list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <Sheet label={label} className="picker" onClose={close} top>
      <div className="picker-in">
        <input
          autoFocus value={q} placeholder={placeholder} aria-label={label} role="combobox" aria-expanded="true" aria-controls="picker-list" aria-activedescendant={items[at] ? `p-${at}` : undefined} spellCheck={false} autoComplete="off" autoCapitalize="off"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n") ? 1 : e.key === "ArrowUp" || (e.ctrlKey && e.key === "p") ? -1 : 0;
            if (step) {
              e.preventDefault();
              byMouse.current = false;
              setAt((at + step + items.length) % Math.max(1, items.length));
            } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              items[at]?.run();
            }
          }}
        />
      </div>
      <div className="picker-list" id="picker-list" role="listbox" ref={list}>
        {items.map((x, i) => (
          <div key={x.id}>
            {x.group && x.group !== items[i - 1]?.group && <div className="picker-group" role="presentation">{x.group}</div>}
            <div id={`p-${i}`} role="option" aria-selected={i === at} className="picker-item" onMouseMove={() => { byMouse.current = true; if (at !== i) setAt(i); }} onClick={x.run}>
              {x.icon}
              <span className="picker-title">{x.title}</span>
              {x.detail && <span className="picker-detail">{x.detail}</span>}
              {x.keys && <Keys keys={x.keys} />}
            </div>
          </div>
        ))}
        {!items.length && <p className="picker-none">{q || !none ? `Nothing matches "${q}".` : none}</p>}
      </div>
      {foot}
    </Sheet>
  );
}

/** How well some words fit a title: whole words first, then starts of words, then letters in order. */
function score(q: string, title: string, extra = ""): number {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const t = title.toLowerCase();
  const all = `${t} ${extra.toLowerCase()}`;
  let total = t.startsWith(q.toLowerCase()) ? 6 : 0;
  for (const w of words) {
    const i = all.search(new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    if (i >= 0) total += i < t.length ? 4 : 2;
    else if (all.includes(w)) total += 1;
    else return 0;
  }
  return total;
}

const ORDER: Command["group"][] = ["Conversation", "Write", "Go to", "Profiles", "View", "App"];

function Palette() {
  const [list] = useState<Command[]>(() => [...commands(), ...folderCommands()].filter((c) => !c.hidden && (!c.when || c.when())));
  const find = useMemo(() => (q: string): Item[] => {
    const item = (c: Command): Item => ({ id: c.id, title: titleOf(c), keys: c.keys?.[0], group: q ? undefined : groupName(c.group), run: () => { close(); c.run(); } });
    if (!q.trim()) return ORDER.flatMap((g) => list.filter((c) => c.group === g && !c.id.startsWith("folder-"))).map(item);
    const hits = list.map((c) => ({ c, n: score(q, titleOf(c), c.words) })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 12).map((x) => item(x.c));
    const who = people().filter((p) => score(q, p.name || p.email, p.email)).slice(0, 3).map((p): Item => ({ id: `to-${p.email}`, title: `Write to ${p.name || p.email}`, detail: p.name ? p.email : undefined, icon: <Icon name="user" />, run: () => { close(); newMessage({ to: [{ name: p.name, email: p.email }] }); } }));
    const search: Item = { id: "search-for", title: `Search mail for "${q.trim()}"`, icon: <Icon name="search" />, run: () => go({ kind: "search", text: q.trim() }) };
    const ask: Item[] = aiShown() && q.trim().length > 5 ? [{ id: "ask-for", title: `Ask "${q.trim()}"`, detail: "AI", icon: <Icon name="ask" />, run: () => withAi(() => openChat(q.trim())) }] : [];
    // A question goes to the top of the list. Anything else is most likely a command or a search.
    return /\?\s*$|^(what|when|where|who|which|how|did|do|does|is|are|has|have|was)\s.+\s/i.test(q) ? [...ask, ...hits, ...who, search] : [...hits, ...who, search, ...ask];
  }, [list]);
  return <Picker label="Command palette" placeholder="What do you want to do?" find={find} />;
}

/* When */

function WhenSheet({ title, note, toggle, pick, clear }: { title: string; note?: string; toggle?: string; pick: (d: Date, only: boolean) => void; clear?: () => void }) {
  const [only, setOnly] = useState(false);
  const find = useMemo(() => (q: string): Item[] => {
    const make = (label: string, date: Date): Item => ({ id: label + date.getTime(), title: label, detail: fullDate(date.getTime()), icon: <Icon name="clock" />, run: () => pick(date, only) });
    const all = presets();
    if (!q.trim()) return [...all.map((p) => make(p.label, p.date)), ...(clear ? [{ id: "clear", title: "Remove the reminder", icon: <Icon name="close" />, run: clear }] : [])];
    const typed = parseWhen(q);
    const near = all.filter((p) => p.label.toLowerCase().includes(q.toLowerCase()));
    return [...(typed ? [make(q.trim()[0].toUpperCase() + q.trim().slice(1), typed)] : []), ...near.filter((p) => p.date.getTime() !== typed?.getTime()).map((p) => make(p.label, p.date))];
  }, [only, clear]);
  return (
    <Picker
      label={title} placeholder={`${title}: tomorrow 8am, fri, in 2 hours`} find={find}
      foot={(toggle || note) && <div className="picker-foot">{toggle ? <Toggle on={only} onChange={setOnly} label={toggle} /> : <p>{note}</p>}</div>}
    />
  );
}

/* Moving to a folder */

function MoveSheet({ threads }: { threads: string[] }) {
  const accs = [...new Set(threads.map((id) => thread(id)?.acc).filter((x): x is string => !!x))];
  const find = useMemo(() => {
    const move = (path: string, name: string) => () => { close(); moveCommand(threads, path, name); };
    const roles: Item[] = [["inbox", "Inbox", "inbox"], ["archive", "Done", "done"], ["junk", "Spam", "spam"], ["trash", "Trash", "trash"]].map(([role, name, icon]) => ({ id: role, title: name, icon: <Icon name={icon as "inbox"} />, run: move(role, name) }));
    const folders: Item[] = accs.length === 1 ? index(accs[0]).folders.filter((f) => !f.role).map((f) => ({ id: f.path, title: f.name, icon: <Icon name="folder" />, run: move(f.path, f.name) })) : [];
    return (q: string) => [...folders, ...roles].filter((x) => !q || score(q, x.title));
  }, [threads]);
  return <Picker label="Move to folder" placeholder="Move to" find={find} foot={accs.length > 1 ? <div className="picker-foot"><p>These are in different accounts, so only the shared folders are listed.</p></div> : undefined} />;
}

/* Tags */

function TagSheet({ threads }: { threads: string[] }) {
  const tags = useStore(session, (s) => s.vault.tags);
  const find = useMemo(() => {
    const on = threads.map((id) => thread(id)).filter((t) => !!t).map((t) => new Set(tagsOf(t!).map((x) => x.id)));
    const items = tags.map((t): Item => {
      const has = on.length > 0 && on.every((x) => x.has(t.id));
      return { id: t.id, title: t.name, detail: has ? "Remove" : undefined, icon: <Dot tag={t} on={has} />, run: () => { close(); setTag(threads, t.id, !has); } };
    });
    return (q: string) => {
      const name = q.trim();
      const fits = items.filter((x) => !name || score(name, x.title));
      const same = tags.some((t) => t.name.toLowerCase() === name.toLowerCase());
      const add: Item[] = name && !same ? [{ id: "new", title: `New tag "${name}"`, icon: <Icon name="plus" />, run: () => { close(); setTag(threads, tagNamed(name).id, true); } }] : [];
      return [...fits, ...add];
    };
  }, [tags, threads]);
  return <Picker label="Tag" placeholder={tags.length ? "Tag as" : "Name your first tag"} find={find} none={tags.length ? undefined : "Type a name, such as Receipts or Clients."} />;
}

/* Snippets */

function SnippetSheet() {
  const snippets = useStore(session, (s) => s.vault.snippets);
  const find = useMemo(() => {
    const fill = (text: string) => {
      const d = active();
      const to = d?.to[0];
      const me = vault().accounts.find((a) => a.id === d?.accountId)?.name ?? "";
      const first = to?.name.split(" ")[0] ?? "";
      return text.replace(/\{first\}/gi, first || "there").replace(/\{name\}/gi, to?.name || "there").replace(/\{my_name\}/gi, me).replace(/\{my_first\}/gi, me.split(" ")[0]);
    };
    const items = snippets.map((s): Item => ({
      id: s.id, title: s.name, detail: s.body.replace(/\s+/g, " ").slice(0, 60), icon: <Icon name="snippet" />,
      run: () => {
        close();
        const d = active() ?? newMessage();
        if (s.subject && !d.subject) patchDraft(d.id, { subject: fill(s.subject) });
        // The editor has to be back in the document's focus before text can go into it.
        setTimeout(() => editor.insert?.(markdownToHtml(fill(s.body))), 30);
      },
    }));
    const add: Item = { id: "new", title: "Write a new snippet", icon: <Icon name="plus" />, run: () => ui.set({ overlay: null, settings: "snippets" }) };
    return (q: string) => [...items.filter((x) => !q || score(q, x.title, x.detail)), add];
  }, [snippets]);
  return <Picker label="Snippets" placeholder="Find a snippet" find={find} />;
}

/* Shortcuts */

const COMPOSE_KEYS: [string, string][] = [
  ["Send", "mod+enter"], ["Send and mark done", "mod+shift+enter"], ["Send later", "mod+shift+l"], ["Remind me if nobody replies", "mod+shift+h"], ["Insert a snippet", "mod+;"], ["Write with AI", "mod+j"], ["Attach files", "mod+shift+a"], ["Move an introduction to Bcc", "mod+shift+i"], ["Edit To, Cc or Bcc", "mod+shift+o"], ["Discard the draft", "mod+shift+,"], ["Close and keep the draft", "escape"],
];
const AI_KEYS = new Set(["ask", "summarize", "write-ai"]);
function Shortcuts() {
  const groups = new Map<string, [string, string[]][]>();
  const seen = new Set<string>();
  for (const c of commands()) {
    if (!c.keys || seen.has(c.id) || (AI_KEYS.has(c.id) && !aiShown()) || (c.group === "Profiles" && c.when && !c.when())) continue;
    seen.add(c.id);
    const names: Record<string, string> = { star: "Star", read: "Mark read or unread", "filter-unread": "Unread only", "filter-starred": "Starred only", sidebar: "Show or hide the sidebar" };
    groups.set(c.group, [...(groups.get(c.group) ?? []), [names[c.id] ?? titleOf(c), c.keys.slice(0, 1)]]);
  }
  const sections = ["Conversation", "Go to", "View", "Write", "Profiles", "App"].map((g): [string, [string, string[]][]] => [g, groups.get(g) ?? []]);
  sections.splice(3, 0, ["While writing", COMPOSE_KEYS.filter(([a]) => a !== "Write with AI" || aiShown()).map(([a, b]) => [a, [b]])]);
  return (
    <Sheet label="Keyboard shortcuts" className="shortcuts" onClose={close}>
      <header className="sheet-top"><h2>Keyboard shortcuts</h2><button type="button" className="tool close" aria-label="Close" onClick={close}><Icon name="close" /></button></header>
      <div className="shortcut-groups">
        {sections.map(([name, rows]) => (
          <section key={name}>
            <h3>{groupName(name)}</h3>
            {rows.map(([title, keys]) => <div key={title} className="shortcut"><span>{title}</span><span className="alts">{keys.map((k) => <Keys key={k} keys={k} />)}</span></div>)}
          </section>
        ))}
      </div>
    </Sheet>
  );
}

/* Profiles */

function ProfileSheet({ id }: { id: string | null }) {
  const had = vault().profiles.find((p) => p.id === id);
  const [name, setName] = useState(had?.name ?? "");
  const [look, setLook] = useState<Omit<Look, "name">>({ seed: had?.seed ?? newSeed(), look: had?.look, icon: had?.icon, color: had?.color, photo: had?.photo });
  const accounts = useStore(session, (s) => s.vault.accounts);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!name.trim()) return setError("Give it a name.");
    const pid = had?.id ?? newId("p");
    update((v) => {
      const t = Date.now();
      const next: Profile = { ...(had ?? { order: Math.max(-1, ...v.profiles.map((p) => p.order)) + 1 }), id: pid, name: name.trim(), ...look, t };
      if (had) v.profiles[v.profiles.findIndex((p) => p.id === pid)] = next;
      else v.profiles.push(next);
    });
    close();
    if (!had) {
      switchProfile(pid);
      toast(`${name.trim()} is ready. Add an account to it.`);
    }
  };
  return (
    <Sheet label={had ? "Edit profile" : "New profile"} className="small" onClose={close}>
      <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <h2>{had ? "Edit profile" : "New profile"}</h2>
        <p className="lead">A profile keeps its accounts and tabs apart from the others.</p>
        <div className="profile-make">
          <ProfileButton value={{ name, ...look }} size={64} onSeed={(seed) => setLook((l) => ({ ...l, seed }))} />
          <Field label="Name" value={name} onChange={(v) => { setName(v); setError(null); }} placeholder="Work" maxLength={30} autoFocus error={error} />
        </div>
        <LookPicker value={{ name, ...look }} onChange={(change) => setLook((l) => ({ ...l, ...change }))} photos accounts={[...accounts].sort((a, b) => Number(b.profileId === id) - Number(a.profileId === id))} />
        <div className="sheet-foot">
          {had && vault().profiles.length > 1 && <span className="apart"><Button kind="quiet" onClick={() => ui.set({ overlay: { kind: "delete-profile", id: had.id } })}>Delete</Button></span>}
          <Button kind="quiet" onClick={close}>Cancel</Button><Button kind="solid" type="submit">{had ? "Save" : "Create profile"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

function DeleteProfile({ id }: { id: string }) {
  const others = sortedProfiles().filter((p) => p.id !== id);
  const gone = vault().profiles.find((p) => p.id === id);
  const [to, setTo] = useState(others[0]?.id ?? "");
  const n = vault().accounts.filter((a) => a.profileId === id).length;
  // Worth a line only for somebody who has one. Not knowing counts as having one.
  const [agents, setAgents] = useState(false);
  useEffect(() => void api.agents().then((x) => setAgents(x.agents.length > 0), () => setAgents(!session.get().demo)), []);
  if (!gone || !others.length) return null;
  const heir = others.find((p) => p.id === to)!.name;
  return (
    <Sheet label={`Delete ${gone.name}`} className="small" onClose={close}>
      <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); close(); deleteProfile(id, to); }}>
        <h2>Delete {gone.name}?</h2>
        <p className="lead">{n ? `${n === 1 ? "Its account moves" : `Its ${n} accounts move`} to ${heir}, with any tabs. No mail is deleted.${agents ? ` An agent that may see ${heir} sees ${n === 1 ? "it" : "them"} too.` : ""}` : "It has no accounts, so nothing else changes."}</p>
        {n > 0 && others.length > 1 && <div className="field"><label>Move {n === 1 ? "it" : "them"} to</label><Choice label="Move the accounts to" value={to} options={others.map((p) => ({ id: p.id, name: p.name }))} onChange={setTo} /></div>}
        {others.length === 1 && <p className="note">{heir} is the only one left then, so Koel goes by account and stops showing profiles.</p>}
        <div className="sheet-foot"><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="solid" type="submit">Delete</Button></div>
      </form>
    </Sheet>
  );
}

/** A login that lives on this device only is gone once it is cleared, so that is said in other words. */
function SignOut() {
  const { email, synced, saving } = useStore(session, (s) => s);
  const [busy, setBusy] = useState(false);
  const mails = outboxCount();
  const changes = waiting();
  const left = [mails && `${mails} unsent ${mails === 1 ? "email" : "emails"}`, changes ? `${changes} ${changes === 1 ? "change" : "changes"} to your mail` : synced && saving === "offline" && "your latest settings"].filter(Boolean).join(" and ");
  return (
    <Sheet label="Sign out" className="small" onClose={close}>
      <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); setBusy(true); void signOut().then(close); }}>
        <h2>{synced ? "Sign out of Koel?" : "Delete this login?"}</h2>
        <p className="lead">{synced
          ? `This device forgets your login and the mail saved here. Your accounts and settings stay with ${email}, for when you sign in again.`
          : "It exists on this device only, so signing out deletes it for good, with your accounts, tags and settings. Your mail stays with your email providers. To keep the login, lock Koel instead."}</p>
        {left && <p className="note error" role="alert">Still waiting for a connection: {left}. You lose {mails + changes === 1 ? "it" : "them"} if you sign out now.</p>}
        <div className="sheet-foot">
          <Button kind="quiet" onClick={close}>Cancel</Button>
          {!synced && <Button icon="lock" onClick={() => { close(); void lock(); }}>Lock instead</Button>}
          <Button kind="solid" type="submit" busy={busy}>{synced ? "Sign out" : "Delete and sign out"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

/** The way from one profile to two: name both sides, and say which account belongs where. */
function SeparateSheet() {
  const first = vault().profiles[0];
  const accounts = sortedAccounts();
  const [names, setNames] = useState<[string, string]>(["Personal", "Work"]);
  // An address at a mail service is most likely private, one at a domain of its own is most likely work.
  const [there, setThere] = useState(() => new Set(accounts.filter((a) => !providerForDomain(a.email.split("@")[1] ?? "")).map((a) => a.id)));
  const [asked, setAsked] = useState(false);
  const save = () => {
    if (names.some((n) => !n.trim())) return setAsked(true);
    const second = newId("p");
    update((v) => {
      const t = Date.now();
      const seed = newSeed();
      if (first) Object.assign(v.profiles.find((p) => p.id === first.id)!, { name: names[0].trim(), t });
      else v.profiles.push({ id: newId("p"), name: names[0].trim(), seed: newSeed(), order: 0, t });
      v.profiles.push({ id: second, name: names[1].trim(), seed, order: 1, t });
      for (const a of v.accounts) if (there.has(a.id)) Object.assign(a, { profileId: second, t });
    });
    close();
    switchProfile(vault().profiles[0].id);
    toast(`${names[0].trim()} and ${names[1].trim()} are apart now. Switch at the top of the sidebar.`);
  };
  const name = (i: 0 | 1, label: string, placeholder: string) => <Field label={label} value={names[i]} onChange={(x) => setNames((n) => (i ? [n[0], x] : [x, n[1]]))} placeholder={placeholder} maxLength={30} error={asked && !names[i].trim() ? "Give it a name." : null} />;
  return (
    <Sheet label="Separate your mail" className="small" onClose={close}>
      <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <h2>Separate your mail</h2>
        <p className="lead">Each side is a profile with its own inbox, tabs and quiet hours. You can still see both together.</p>
        <div className="sides">{name(0, "One side", "Personal")}{name(1, "The other side", "Work")}</div>
        {accounts.length > 0 && (
          <ul className="sorting">
            {accounts.map((a) => (
              <li key={a.id}>
                <Face email={a.email} size={20} /><span>{a.email}</span>
                <Choice label={`Where ${a.email} goes`} value={there.has(a.id) ? "1" : "0"} options={[{ id: "0", name: names[0].trim() || "One side" }, { id: "1", name: names[1].trim() || "The other" }]} onChange={(x) => setThere((s) => { const next = new Set(s); if (x === "1") next.add(a.id); else next.delete(a.id); return next; })} />
              </li>
            ))}
          </ul>
        )}
        <div className="sheet-foot"><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="solid" type="submit">Separate</Button></div>
      </form>
    </Sheet>
  );
}

/* Tabs */

const IDEAS: [string, string][] = [["GitHub", "from:github.com"], ["Calendar", "subject:invitation"], ["Files", "has:attachment"], ["Receipts", "subject:receipt"], ["My team", "from:@company.com"]];
function SplitSheet({ id, like }: { id?: string; like?: { query?: string; name?: string } }) {
  const own = vault().splits.find((x) => x.id === id);
  const named = !!id && !own;
  const [name, setName] = useState(id ? tabName(id) : (like?.name ?? ""));
  const [query, setQuery] = useState(own?.query ?? like?.query ?? "");
  const [error, setError] = useState<{ name?: string; query?: string }>({});
  const { profileId } = ui.get();
  const save = () => {
    if (named) { nameTab(id, name); return close(); }
    if (!name.trim() || !query.trim()) return setError(name.trim() ? { query: "Say which mail belongs here." } : { name: "Give the tab a name." });
    if (own) { update((v) => { const x = v.splits.find((y) => y.id === id); if (x) Object.assign(x, { name: name.trim(), query: query.trim(), t: Date.now() }); }); return close(); }
    const made = newId("sp");
    update((v) => v.splits.push({ id: made, profileId, name: name.trim(), query: query.trim(), order: v.splits.length, t: Date.now() }));
    go({ kind: "inbox" }, { split: made });
  };
  const title = named ? "Rename tab" : own ? "Edit tab" : "Add a tab";
  return (
    <Sheet label={title} className="small" onClose={close}>
      <form noValidate className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <h2>{title}</h2>
        {!named && <p className="lead">Mail that matches gets its own tab at the top of the inbox.</p>}
        <Field label="Name" value={name} onChange={(v) => { setName(v); setError({}); }} placeholder={named ? usualName(id) : "GitHub"} maxLength={24} autoFocus error={error.name} hint={named ? `Leave it empty to call it ${usualName(id)} again.` : undefined} />
        {!named && <Field label="Matches" value={query} onChange={(v) => { setQuery(v); setError({}); }} placeholder="from:github.com" spellCheck={false} autoCapitalize="off" error={error.query} hint="Uses the same words as search: from:, subject:, has:attachment, OR." />}
        {!id && !like?.query && <div className="ideas">{IDEAS.map(([n, q]) => <button key={n} type="button" className="chip" onClick={() => { setName(n); setQuery(q); setError({}); }}>{n}</button>)}</div>}
        <div className="sheet-foot"><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="solid" type="submit">{id ? "Save" : "Add tab"}</Button></div>
      </form>
    </Sheet>
  );
}

/* Notes in the corner */

export function Toasts() {
  const toasts = useStore(ui, (s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <Note key={t.id} t={t} />)}
    </div>
  );
}
function Note({ t }: { t: Toast }) {
  const [ms] = useState(() => Math.max(0, (t.until ?? 0) - Date.now()));
  return (
    <div className={cx("toast", t.tone)}>
      {t.undo && <i className="fuse" style={{ animationDuration: `${ms}ms` }} />}
      <span>{t.text}</span>
      {t.undo ? <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { t.undo!(); dismiss(t.id); }}>Undo<Keys keys="z" /></button> : <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="close" size={12} /></button>}
    </div>
  );
}

