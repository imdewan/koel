import { useState } from "react";
import { command, getUpdate, lookNow, mend, restart, runCommand, sortedAccounts, switchProfile } from "../lib/commands.ts";
import { index, mailbox } from "../lib/mailbox.ts";
import { waiting } from "../lib/actions.ts";
import { aiOff, aiShown } from "../lib/ai.ts";
import { tagCounts } from "../lib/noted.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { alone, go, myName, narrow, scope, type Trouble, troubleOf, ui, type View } from "../lib/ui.ts";
import { listing, unreadByProfile } from "../lib/view.ts";
import { Button, cx, Dots, Face, Faces, Keys, Tool } from "./bits.tsx";
import { Edge } from "./Edge.tsx";
import { ProfileFace } from "./Look.tsx";
import { openAccounts, openLogin } from "./menus.ts";
import { Dot } from "./Tags.tsx";
import { Icon, type IconName, Mark } from "./icons.tsx";

export function Sidebar() {
  const version = useStore(mailbox, (x) => x.version);
  const s = useStore(ui, (x) => x);
  const { vault, saving, email } = useStore(session, (x) => x);
  const [folders, setFolders] = useState(false);
  const single = alone(vault);
  const accounts = scope({ ...s, accountId: null }, vault);
  const { counts } = listing(s);
  const inboxCount = s.view.kind === "inbox" ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined;
  const ids = new Set(accounts.map((a) => a.id));
  const reminders = vault.reminders.filter((r) => ids.has(r.accountId)).length;
  const scheduled = vault.scheduled.filter((r) => ids.has(r.accountId)).length;
  const custom = accounts.flatMap((a) => index(a.id).folders.filter((f) => !f.role).map((f) => ({ ...f, acc: a.id, email: a.email })));
  const tags = tagCounts();
  const at = (v: View) => !s.settings && JSON.stringify(v) === JSON.stringify(s.view);
  const item = (view: View, icon: IconName, name: string, cmd: string, n?: number) => (
    <button key={name} type="button" data-menu="place" data-id={view.kind === "role" ? view.role : view.kind} className={cx("nav", at(view) && "on")} aria-current={at(view) ? "page" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => { runCommand(cmd); closeOnPhone(); }}>
      <Icon name={icon} />
      <span>{name}</span>
      {n ? <span className="n">{n}</span> : <Keys keys={command(cmd).keys![0]} />}
    </button>
  );
  return (
    <>
      <nav className={cx("sidebar", !s.sidebar && "shut")} aria-label="Mail" inert={!s.sidebar} data-version={version}>
        <div className="sidebar-in">
          <div className="brand drag">
            <Mark size={24} />
            <b>Koel</b>
            <Tool id="sidebar" icon="sidebar" />
          </div>
          {single ? <Inboxes /> : <Profiles />}
          <div className="navs">
            {aiShown() && (
              <button type="button" className="nav" aria-pressed={s.chat} onMouseDown={(e) => e.preventDefault()} onClick={() => { runCommand("ask"); closeOnPhone(); }}>
                <Icon name="ask" />
                <span>Ask Koel</span>
                <Keys keys="q" />
              </button>
            )}
            {item({ kind: "inbox" }, "inbox", "Inbox", "go-inbox", inboxCount)}
            {item({ kind: "starred" }, "star", "Starred", "go-starred")}
            {item({ kind: "reminders" }, "clock", "Reminders", "go-reminders", reminders)}
            {item({ kind: "scheduled" }, "later", "Scheduled", "go-scheduled", scheduled)}
            {item({ kind: "role", role: "drafts" }, "draft", "Drafts", "go-drafts")}
            {item({ kind: "role", role: "sent" }, "send", "Sent", "go-sent")}
            {item({ kind: "role", role: "archive" }, "done", "Done", "go-done")}
            {item({ kind: "role", role: "junk" }, "spam", "Spam", "go-spam")}
            {item({ kind: "role", role: "trash" }, "trash", "Trash", "go-trash")}
          </div>
          <div className="navs">
            <div className="nav-head">Tags<Tool icon={vault.tags.length ? "settings" : "plus"} label="Tags and automations" onClick={() => { ui.set({ settings: "automations", overlay: null }); closeOnPhone(); }} /></div>
            {vault.tags.map((t) => {
              const v: View = { kind: "tag", id: t.id };
              return <button key={t.id} type="button" data-menu="tag" data-id={t.id} className={cx("nav", at(v) && "on")} aria-current={at(v) ? "page" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => { go(v); closeOnPhone(); }}><Dot tag={t} /><span>{t.name}</span>{tags.unread[t.id] ? <span className="n">{tags.unread[t.id]}</span> : null}</button>;
            })}
          </div>
          {custom.length > 0 && (
            <div className="navs">
              <button type="button" className="nav-head" aria-expanded={folders} onClick={() => setFolders(!folders)}>
                Folders
                <Icon name="next" size={12} />
              </button>
              {folders && custom.map((f) => {
                const v: View = { kind: "folder", acc: f.acc, path: f.path, name: f.name };
                return (
                  <button key={f.acc + f.path} type="button" data-menu="folder" data-id={f.acc} data-path={f.path} data-name={f.name} className={cx("nav", at(v) && "on")} title={f.email} onClick={() => { go(v); closeOnPhone(); }}>
                    <Icon name="folder" />
                    <span>{f.name}</span>
                  </button>
                );
              })}
            </div>
          )}
          {!single && <div className="navs accounts">
            <div className="nav-head">
              Accounts
              <Tool id="add-account" icon="plus" />
            </div>
            {accounts.map((a) => {
              const state = s.syncing[a.id];
              const trouble = troubleOf(state);
              return (
                <div key={a.id} className="nav-row">
                  <button
                    type="button" data-menu="account" data-id={a.id} className={cx("nav account", s.accountId === a.id && "on")} aria-pressed={s.accountId === a.id} title={trouble?.why ?? a.email}
                    onClick={() => ui.set({ accountId: s.accountId === a.id ? null : a.id, open: null, focus: null, selected: new Set(), settings: null })}
                  >
                    <Face email={a.email} size={16} />
                    <span className="mail">{a.email}</span>
                    {state === "busy" && <Dots />}
                  </button>
                  {trouble && <Mend trouble={trouble} of={a.email} run={() => mend(a.id)} />}
                </div>
              );
            })}
          </div>}
          <div className="foot">
            {!s.online && <p className="offline"><Icon name="offline" />Offline{waiting() ? `. ${waiting()} ${waiting() === 1 ? "change" : "changes"} waiting` : ""}</p>}
            {s.online && saving === "offline" && <p className="offline"><Icon name="offline" />Not synced yet</p>}
            {s.update && <Button size="s" className="update" onClick={s.update}>Reload for the new version</Button>}
            {s.version?.next && (s.version.ready ? <Button size="s" className="update" onClick={() => void restart()}>Restart for the new version</Button> : <Button size="s" className="update" onClick={getUpdate}>Get Koel {s.version.next}</Button>)}
            {!session.get().demo && (
              <button type="button" className="nav account" data-menu="login" aria-haspopup="menu" title={email} onClick={(e) => openLogin(e.currentTarget)}>
                <Icon name="user" />
                <span className="mail">{myName(vault, email)}</span>
                <Icon name="more" size={14} />
              </button>
            )}
            <div className="foot-tools">
              <Tool id="settings" icon="settings" tip="above" />
              {!aiOff() && <Tool id="agents" icon="agent" tip="above" />}
              <Tool id="shortcuts" icon="keyboard" tip="above" />
              {!session.get().demo && <Tool id="lock" icon="lock" tip="above" />}
            </div>
          </div>
        </div>
        <Edge panel="side" />
      </nav>
      <div className="sidebar-scrim" onClick={() => ui.set({ sidebar: false })} />
    </>
  );
}

const closeOnPhone = () => {
  if (narrow()) ui.set({ sidebar: false });
};

/** Something is wrong with an account, and this is the way out of it. */
const Mend = ({ trouble, of, run }: { trouble: Trouble; of: string; run: () => void }) => (
  <button type="button" className={cx("warn", trouble.fix && "fix")} aria-label={`${trouble.fix ? "Fix" : "Try again"}: ${of}`} title={trouble.fix ? trouble.why : `${trouble.why} Koel keeps trying.`} onClick={run}>{trouble.fix ? "Fix" : "Try again"}</button>
);

/** Without profiles, the accounts are what there is to switch between: one row that says which, and opens to all of them. */
function Inboxes() {
  const s = useStore(ui, (x) => x);
  useStore(mailbox, (x) => x.version);
  useStore(session, (x) => x.vault.accounts);
  const accounts = sortedAccounts();
  if (!accounts.length) return <div className="navs who"><button type="button" className="nav account" onClick={() => runCommand("add-account")}><Icon name="plus" /><span>Add an account</span></button></div>;
  const on = accounts.length === 1 ? accounts[0] : accounts.find((a) => a.id === s.accountId);
  const shown = on ? [on] : accounts;
  // What waits for a person comes first. The others can all be asked again with one press.
  const bad = accounts.filter((a) => troubleOf(s.syncing[a.id])).sort((a, b) => Number(troubleOf(s.syncing[b.id])!.fix) - Number(troubleOf(s.syncing[a.id])!.fix));
  const trouble = bad[0] && troubleOf(s.syncing[bad[0].id]);
  return (
    <div className="navs who nav-row">
      <button type="button" className="nav account" data-menu={on ? "account" : undefined} data-id={on?.id} aria-haspopup="menu" aria-label={`Account: ${on?.email ?? "all accounts"}`} title={trouble ? `${bad[0].email}: ${trouble.why}` : on?.email} onMouseDown={(e) => e.preventDefault()} onClick={(e) => openAccounts(e.currentTarget)}>
        <Faces of={shown.map((a) => a.email)} />
        <span className="mail">{on?.email ?? "All accounts"}</span>
        {!trouble && shown.some((a) => s.syncing[a.id] === "busy") && <Dots />}
        <Icon name="updown" size={13} />
      </button>
      {trouble && <Mend trouble={trouble} of={bad.map((a) => a.email).join(", ")} run={() => (trouble.fix ? mend(bad[0].id) : void lookNow(bad.map((a) => a.id)))} />}
    </div>
  );
}

/** Work, home and anything else, one press apart. The chosen one opens up to show its name. */
function Profiles() {
  const active = useStore(ui, (x) => x.profileId);
  const profiles = useStore(session, (x) => x.vault.profiles);
  const unread = unreadByProfile();
  const all = profiles.length > 1;
  const button = (id: string | null, name: string, tile: React.ReactNode, key: string, n: number) => (
    <button key={id ?? "all"} type="button" role="tab" data-menu="profile" data-id={id ?? ""} aria-selected={active === id} aria-label={`${name}${n ? `, ${n} unread` : ""}`} className={cx("profile", active === id && "on")} onMouseDown={(e) => e.preventDefault()} onClick={() => switchProfile(id)}>
      <span className="face">{tile}{n > 0 && active !== id && <i className="blip" />}</span>
      <span className="open"><span>{name}</span></span>
      <span className="tip" aria-hidden="true">{name}<Keys keys={key} /></span>
    </button>
  );
  return (
    <div className="profiles" role="tablist" aria-label="Profiles">
      {[...profiles].sort((a, b) => a.order - b.order).map((p, i) => button(p.id, p.name, <ProfileFace of={p} size={22} />, `ctrl+${i + 1}`, unread[p.id] ?? 0))}
      {all && button(null, "Everything", <span className="all-face">{profiles.slice(0, 4).map((p) => <ProfileFace key={p.id} of={p} size={10} />)}</span>, "ctrl+0", 0)}
      <Tool id="new-profile" icon="plus" />
    </div>
  );
}
