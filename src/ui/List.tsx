import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { cancelScheduled, compose, newMessage } from "../lib/outbox.ts";
import { act, command, mac, openThread, runCommand, selectTo, toggleSelect } from "../lib/commands.ts";
import { markDone, toggleStar } from "../lib/actions.ts";
import { mailbox, wroteIt, type Thread } from "../lib/mailbox.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { loadMore, searchServers, warm } from "../lib/sync.ts";
import { alone, go, scope, ui, type View } from "../lib/ui.ts";
import { filterQuery } from "../../shared/query.ts";
import { filtering } from "../lib/filter.ts";
import { tabsFor } from "../lib/tabs.ts";
import { listing, viewTitle } from "../lib/view.ts";
import { fullDate, shortDate } from "../lib/when.ts";
import { Button, cx, Dots, Face, Tool, useMedia } from "./bits.tsx";
import { Filtered } from "./Filter.tsx";
import { openTabs } from "./menus.ts";
import { type Look, ProfileFace } from "./Look.tsx";
import type { RowStyle } from "../../shared/types.ts";
import { rowStyle } from "../lib/rows.ts";
import { TagChips } from "./Tags.tsx";
import { Icon } from "./icons.tsx";
import { Horizon } from "./scene.tsx";

/** Who a conversation is with, the way a person would say it. */
export function who(t: Thread, sent: boolean): string {
  if (sent || !t.inbound) {
    const to = t.msgs.findLast((m) => wroteIt(m))?.to ?? t.last.to;
    return `To ${to.map((a) => a.name || a.email).join(", ") || "nobody yet"}`;
  }
  const names = new Map<string, string>();
  for (const m of t.msgs) if (!m.draft) names.set(m.from.email.toLowerCase(), wroteIt(m) ? "me" : m.from.name || m.from.email);
  if (names.size === 1) return [...names.values()][0];
  // The latest voice comes last, so the name people look for is never cut off in the middle.
  return [...names.values()].map((n) => (n.includes("@") ? n.split("@")[0] : n.split(" ")[0])).join(", ");
}

/** Everyone can see it is a reply. The subject says more without the prefix. */
export const bare = (subject: string): string => subject.replace(/^((re|fwd?|aw|sv|antw)(\[\d+\])?:\s*)+/i, "");

type Mark = Look | string | null;
const Home = ({ of, size, front }: { of: Mark; size: number; front?: boolean }) => of && (
  <span className={cx("kept", front && "front")} title={`In ${typeof of === "string" ? of : of.name}`}>{typeof of === "string" ? <Face email={of} size={size} /> : <ProfileFace of={of} size={size} />}</span>
);
/** Who it is from, drawn the way somebody chose in Settings. */
export function Sender({ email, auth, name, n = 1, mark, look }: { email: string; auth?: "pass" | "fail"; name: string; n?: number; mark: Mark; look: RowStyle }) {
  const style = rowStyle(look);
  return (
    <span className="from">
      {style.home === "front" && mark && <><Home of={mark} size={style.logo ? 16 : 18} front /><Icon name="next" size={10} /></>}
      {style.logo && <Face email={email} size={18} auth={auth} />}
      <span className="names">{name}</span>
      {n > 1 && <span className="n">{n}</span>}
    </span>
  );
}
export const HomeMark = ({ mark, look }: { mark: Mark; look: RowStyle }) => (rowStyle(look).home === "end" ? <Home of={mark} size={14} /> : null);

type RowProps = { t: Thread; y: number; focused: boolean; selected: boolean; selecting: boolean; sent: boolean; mark: Mark; look: RowStyle; due?: number; leaving?: boolean; tall: boolean };
const Row = memo(function Row({ t, y, focused, selected, selecting, sent, mark, look, due, leaving, tall }: RowProps) {
  const lead = t.inbound && !sent ? t.inbound : t.last;
  const drafted = t.msgs.some((m) => m.draft);
  const swipe = useSwipe(t.id);
  return (
    <div
      id={`t-${t.id}`} data-menu="thread" data-id={t.id} role="option" aria-selected={selected || focused} className={cx("row", t.unread && "unread", focused && "focus", selected && "picked", leaving && "leaving", tall && "tall")}
      style={{ transform: `translate3d(0,${y}px,0)` }}
      onMouseEnter={() => warm([t.id])}
      onClick={(e) => {
        if (e.shiftKey) selectTo(t.id);
        else if (mac ? e.metaKey : e.ctrlKey) toggleSelect(t.id);
        else if (selecting) toggleSelect(t.id);
        else openThread(t.id);
      }}
      {...swipe}
    >
      <span className="row-in">
        <button type="button" className="pick" tabIndex={-1} aria-label={selected ? "Deselect" : "Select"} onClick={(e) => { e.stopPropagation(); toggleSelect(t.id); }}>
          <i>{selected && <Icon name="done" size={12} />}</i>
        </button>
        <Sender email={(sent ? t.last.to[0]?.email : lead.from.email) ?? ""} auth={sent ? undefined : lead.auth} name={who(t, sent)} n={t.msgs.length} mark={mark} look={look} />
        <span className="what">
          {drafted && <span className="tag">Draft</span>}
          <span className="subject">{bare(lead.subject) || "No subject"}</span>
          <span className="snip">{lead.snippet}</span>
        </span>
        <span className="meta">
          <TagChips t={t} />
          {t.starred && <Icon name="star" size={13} fill />}
          {t.files > 0 && <Icon name="attach" size={13} />}
          <HomeMark mark={mark} look={look} />
          {due ? <span className="due"><Icon name="clock" size={12} />{shortDate(due)}</span> : <time dateTime={new Date(lead.date).toISOString()}>{shortDate(lead.date)}</time>}
        </span>
        <span className="quick" onClick={(e) => e.stopPropagation()}>
          <Tool icon="done" label="Mark done" tip="above" onClick={() => act(markDone, [t.id])} />
          <Tool icon="clock" label="Remind me" tip="above" onClick={() => ui.set({ overlay: { kind: "remind", threads: [t.id] } })} />
          <Tool icon="star" label={t.starred ? "Remove star" : "Star"} tip="above" active={t.starred} onClick={() => toggleStar([t.id])} />
        </span>
      </span>
    </div>
  );
});

/** On a phone: push a row left to finish it, right to be reminded, or hold it to select. */
function useSwipe(id: string) {
  const at = useRef<{ x: number; y: number; dx: number; on: boolean; el: HTMLElement } | null>(null);
  const hold = useRef(0);
  const held = useRef(false);
  return {
    // The tap that ends a long press must not also open the conversation.
    onClickCapture: (e: React.MouseEvent) => {
      if (held.current) e.stopPropagation();
      held.current = false;
    },
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      const p = e.touches[0];
      at.current = { x: p.clientX, y: p.clientY, dx: 0, on: false, el: e.currentTarget.firstElementChild as HTMLElement };
      held.current = false;
      clearTimeout(hold.current);
      hold.current = window.setTimeout(() => {
        at.current = null;
        held.current = true;
        navigator.vibrate?.(8);
        toggleSelect(id);
      }, 420);
    },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      const s = at.current;
      if (!s) return;
      const dx = e.touches[0].clientX - s.x;
      const dy = e.touches[0].clientY - s.y;
      if (Math.hypot(dx, dy) > 8) clearTimeout(hold.current);
      if (!s.on && Math.abs(dy) > 10) return void (at.current = null);
      if (!s.on && Math.abs(dx) < 12) return;
      s.on = true;
      s.dx = dx;
      s.el.style.transition = "none";
      s.el.style.transform = `translateX(${dx}px)`;
      s.el.parentElement!.dataset.swipe = dx < 0 ? "done" : "remind";
    },
    onTouchEnd: () => {
      clearTimeout(hold.current);
      const s = at.current;
      at.current = null;
      if (!s?.on) return;
      s.el.style.transition = "";
      if (s.dx < -90) {
        s.el.style.transform = "translateX(-100%)";
        setTimeout(() => act(markDone, [id]), 140);
      } else {
        s.el.style.transform = "";
        delete s.el.parentElement!.dataset.swipe;
        if (s.dx > 90) ui.set({ overlay: { kind: "remind", threads: [id] } });
      }
    },
  };
}

const OVERSCAN = 6;

export function List({ covered }: { covered: boolean }) {
  useStore(mailbox, (s) => s.version);
  const s = useStore(ui, (x) => x);
  const vault = useStore(session, (x) => x.vault);
  const phone = useMedia("(max-width: 760px)");
  const { threads } = listing(s);
  const H = phone ? 72 : vault.settings.density === "compact" ? 34 : 42;
  const box = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState({ top: 0, height: 800 });
  const key = JSON.stringify([s.profileId, s.accountId, s.view, s.split, s.filter]);

  /* Scrolling */
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const top = Math.floor(el.scrollTop / H) * H;
    setWin((w) => (w.top === top && w.height === el.clientHeight ? w : { top, height: el.clientHeight }));
  }, [H]);
  useLayoutEffect(() => {
    const o = new ResizeObserver(measure);
    o.observe(box.current!);
    return () => o.disconnect();
  }, [measure]);
  useLayoutEffect(() => {
    box.current!.scrollTop = 0;
    measure();
  }, [key, measure]);
  const from = Math.max(0, Math.floor(win.top / H) - OVERSCAN);
  const to = Math.min(threads.length, Math.ceil((win.top + win.height) / H) + OVERSCAN + 1);
  const nearEnd = to >= threads.length - 20;
  useEffect(() => {
    if (nearEnd && threads.length) void loadMore();
  }, [nearEnd, threads.length, key]);

  /* Keep the chosen row in sight */
  const focusAt = s.focus ? threads.findIndex((t) => t.id === s.focus) : -1;
  useLayoutEffect(() => {
    const el = box.current!;
    if (focusAt < 0) return;
    const y = focusAt * H;
    const pad = H * 1.5;
    if (y < el.scrollTop + pad) el.scrollTop = Math.max(0, y - pad);
    else if (y + H > el.scrollTop + el.clientHeight - pad) el.scrollTop = y + H - el.clientHeight + pad;
    measure();
  }, [focusAt, H, measure]);

  /* Rows that just left get a moment to go */
  const last = useRef<{ key: string; rows: Map<string, { t: Thread; y: number }> }>({ key: "", rows: new Map() });
  const [ghosts, setGhosts] = useState<{ t: Thread; y: number }[]>([]);
  useLayoutEffect(() => {
    const before = last.current;
    const rows = new Map(threads.slice(from, to).map((t, i) => [t.id, { t, y: (from + i) * H }]));
    last.current = { key, rows };
    if (before.key !== key) return setGhosts((g) => (g.length ? [] : g));
    const all = new Set(threads.map((t) => t.id));
    const gone = [...before.rows.values()].filter((r) => !all.has(r.t.id));
    if (!gone.length || gone.length > 12) return;
    setGhosts(gone);
  }, [threads, from, to, H, key]);
  // On a timer of its own: the list may well change again before they are out of sight.
  useEffect(() => {
    if (!ghosts.length) return;
    const timer = setTimeout(() => setGhosts([]), 200);
    return () => clearTimeout(timer);
  }, [ghosts]);

  const look = vault.settings.rows ?? "logo-home";
  const accounts = scope(s, vault);
  const marks = useMemo(() => {
    // Where a conversation came in: its profile among profiles, or its account for someone without them.
    const single = alone(vault);
    const many = single ? !s.accountId && vault.accounts.length > 1 : !s.profileId;
    return new Map(vault.accounts.map((a) => [a.id, !many ? null : single ? a.email : (vault.profiles.find((p) => p.id === a.profileId) ?? null)]));
  }, [vault.accounts, vault.profiles, s.profileId, s.accountId]);
  const dues = s.view.kind === "reminders" ? new Map(vault.reminders.map((r) => [`${r.accountId}|${r.mid}`, r.until])) : null;
  const sent = s.view.kind === "role" && (s.view.role === "sent" || s.view.role === "drafts");
  const loading = accounts.some((a) => s.firstSync[a.id]) || (s.view.kind === "inbox" && !mailbox.get().ready);

  return (
    <section className={cx("list", covered && "covered")} aria-hidden={covered} inert={covered}>
      <Header />
      <Filtered />
      <div className="scroller" ref={box} onScroll={measure} role="listbox" aria-label={viewTitle(s.view)} aria-multiselectable="true" aria-activedescendant={s.focus ? `t-${s.focus}` : undefined} tabIndex={0}>
        {s.view.kind === "scheduled" ? <ScheduledList /> : (
          <div className="rows" key={key} style={{ height: threads.length * H }}>
            {ghosts.map((g) => <Row key={g.t.id} t={g.t} y={g.y} focused={false} selected={false} selecting={false} sent={sent} mark={marks.get(g.t.acc) ?? null} look={look} leaving tall={phone} />)}
            {threads.slice(from, to).map((t, i) => (
              <Row
                key={t.id} t={t} y={(from + i) * H} focused={s.focus === t.id} selected={s.selected.has(t.id)} selecting={s.selected.size > 0} sent={sent} mark={marks.get(t.acc) ?? null} look={look} tall={phone}
                due={dues ? Math.min(...t.msgs.map((m) => dues.get(m.id) ?? Infinity)) : undefined}
              />
            ))}
          </div>
        )}
        {!threads.length && s.view.kind !== "scheduled" && (loading ? <Skeleton rows={14} height={H} /> : <Empty />)}
      </div>
      <SelectionBar />
    </section>
  );
}

function Skeleton({ rows, height }: { rows: number; height: number }) {
  return (
    <div className="skeleton" aria-label="Loading your mail" role="status">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} style={{ height, animationDelay: `${i * 45}ms` }}>
          <i style={{ width: 70 + ((i * 37) % 60) }} />
          <i style={{ width: `${30 + ((i * 53) % 40)}%` }} />
        </div>
      ))}
    </div>
  );
}

const QUIET: Partial<Record<string, string>> = {
  starred: "Press S on a conversation to star it.", reminders: "Press H on a conversation and it will come back when you ask.", sent: "Mail you send will be here.", drafts: "Unfinished messages wait here.",
  archive: "Conversations you finish are kept here.", trash: "Trash is empty.", junk: "No spam.", folder: "This folder is empty.", tag: "Press T on a conversation to put this tag on it.",
};

function Empty() {
  const s = useStore(ui, (x) => x);
  const vault = useStore(session, (x) => x.vault);
  const { counts, totals } = listing(s);
  if (!scope({ ...s, accountId: null }, vault).length) {
    return (
      <div className="empty">
        <h2>No accounts here yet</h2>
        <p>Add an email account and its inbox appears here.</p>
        <Button kind="solid" icon="plus" onClick={() => runCommand("add-account")}>Add an account</Button>
      </div>
    );
  }
  if (filtering(s.filter)) {
    const all = s.view.kind === "search" ? s.view.text : "";
    return (
      <div className="empty">
        <h2>{filterQuery(s.filter) === "is:unread" ? "Everything is read" : "Nothing fits this filter"}</h2>
        <p>{s.view.kind === "inbox" ? "This looked through one tab of your inbox." : "This looked through the list you had open."}</p>
        <div className="empty-foot">
          <Button onClick={() => ui.set({ filter: {} })}>Clear the filter</Button>
          {!all && <Button onClick={() => go({ kind: "search", text: filterQuery(s.filter) })}>Search all mail</Button>}
        </div>
      </div>
    );
  }
  if (s.view.kind === "search") return s.view.text ? <div className="empty"><h2>No matches</h2><p>Try fewer words, or a filter such as from:maya or has:attachment.</p></div> : <SearchHelp />;
  if (s.view.kind !== "inbox") {
    const k = s.view.kind === "role" ? s.view.role : s.view.kind;
    return <div className="empty"><h2>{viewTitle(s.view)}</h2><p>{QUIET[k]}</p></div>;
  }
  const tabs = tabsFor(vault, s.profileId);
  const next = tabs.find((t) => t.id !== s.split && counts[t.id]) ?? tabs.find((t) => t.id !== s.split && totals[t.id]);
  return (
    <div className="clear">
      <Horizon />
      <div className="clear-text">
        <h2>All clear</h2>
        {next ? <p>{next.name} has {counts[next.id] ? `${counts[next.id]} unread` : `${totals[next.id]} to look at`}. <button type="button" className="link" onClick={() => ui.set({ split: next.id, focus: null })}>Go there</button></p> : <p>Nothing is waiting for you.</p>}
      </div>
    </div>
  );
}

function SearchHelp() {
  const tries: [string, string][] = [["from:maya", "Everything from a person"], ["has:attachment", "Mail with files"], ["is:unread", "Not read yet"], ["newer:7d", "The last seven days"], ["subject:invoice", "Words in the subject"], ["-from:github", "Leave something out"], ["from:maya OR from:sam", "One or the other"]];
  return (
    <div className="empty search-help">
      <h2>Search every message</h2>
      <p>Results appear as you type. Older mail is found on the server too.</p>
      <ul>{tries.map(([q, what]) => <li key={q}><button type="button" onClick={() => ui.set({ view: { kind: "search", text: `${q} ` } })}><code>{q}</code><span>{what}</span></button></li>)}</ul>
    </div>
  );
}

/* The bar above the list */

function Header() {
  const s = useStore(ui, (x) => x);
  return (
    <header className="bar drag">
      {!s.sidebar && <Tool id="sidebar" icon="sidebar" />}
      {s.view.kind === "search"
        ? <button type="button" className="tool menu-button" aria-label="Back to the inbox" onClick={() => go({ kind: "inbox" })}><Icon name="back" /></button>
        : <button type="button" className="tool menu-button" aria-label="Open menu" onClick={() => ui.set({ sidebar: !s.sidebar })}><Icon name="sidebar" /></button>}
      {s.view.kind === "search" ? <SearchBox text={s.view.text} /> : s.view.kind === "inbox" ? <Tabs /> : <h1 className="view-title">{viewTitle(s.view)}</h1>}
      <div className="bar-tools">
        {s.view.kind !== "search" && <Tool id="search" icon="search" />}
        {s.view.kind !== "scheduled" && <Tool id="filter" icon="filter" active={filtering(s.filter)} />}
        <Button kind="solid" size="s" icon="draft" className="compose" onMouseDown={(e) => e.preventDefault()} onClick={() => command("compose").when!() ? void newMessage() : runCommand("add-account")}>Write</Button>
      </div>
    </header>
  );
}

function Tabs() {
  useStore(mailbox, (x) => x.version);
  const s = useStore(ui, (x) => x);
  const vault = useStore(session, (x) => x.vault);
  const { counts } = listing(s);
  const tabs = tabsFor(vault, s.profileId);
  const phone = useMedia("(max-width: 760px)");
  const box = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState({ x: 0, w: 0, on: false });
  const widths = tabs.map((t) => t.name + (counts[t.id] ?? 0)).join();
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current?.querySelector<HTMLElement>("[aria-selected=true]");
      if (el) setLine((l) => (l.x === el.offsetLeft && l.w === el.offsetWidth ? l : { x: el.offsetLeft, w: el.offsetWidth, on: true }));
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    place();
    void document.fonts.ready.then(place);
  }, [s.split, widths]);
  const more = (
    <button type="button" className="tool below more-tabs" aria-label="Show or hide tabs" aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={(e) => openTabs(e.currentTarget)}>
      <Icon name="plus" /><span className="tip" aria-hidden="true">Show or hide tabs</span>
    </button>
  );
  return (
    <>
      <div className="tabs" ref={box}>
        <div role="tablist" aria-label="Tabs">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" data-menu="tab" data-id={t.id} aria-selected={s.split === t.id} onMouseDown={(e) => e.preventDefault()} onClick={() => ui.set({ split: t.id, open: null, focus: null, selected: new Set(), filter: {} })}>
              {t.name}
              {t.id !== "all" && counts[t.id] ? <span className="n">{counts[t.id]}</span> : null}
            </button>
          ))}
        </div>
        {line.on && <i className="tab-line" style={{ transform: `translateX(${line.x}px) scaleX(${line.w})` }} />}
        {/* A phone has no room to spare, so there it comes after the last tab. */}
        {phone && more}
      </div>
      {!phone && more}
    </>
  );
}

function SearchBox({ text }: { text: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    if (text.trim().length < 2) return setBusy(false);
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      const res = await searchServers(text, stop.signal);
      if (stop.signal.aborted) return;
      setFailed(res.failed);
      setBusy(false);
    }, 350);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [text]);
  return (
    <div className="search">
      <Icon name="search" />
      <input
        autoFocus value={text} placeholder="Search mail" aria-label="Search mail" spellCheck={false} autoCapitalize="off" autoComplete="off"
        onChange={(e) => ui.set({ view: { kind: "search", text: e.target.value } satisfies View, focus: null })}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            if (text) ui.set({ view: { kind: "search", text: "" } });
            else go({ kind: "inbox" });
          } else if (e.key === "Enter" || e.key === "ArrowDown") {
            const first = listing().threads[0];
            if (!first) return;
            e.preventDefault();
            e.currentTarget.blur();
            if (e.key === "Enter" && !ui.get().focus) openThread(first.id);
            else ui.set({ focus: first.id });
          }
        }}
      />
      {busy && <Dots />}
      {!busy && failed.length > 0 && <span className="search-note" title={failed.join(", ")}>{failed.length === 1 ? `${failed[0]} did not answer` : `${failed.length} accounts did not answer`}</span>}
    </div>
  );
}

function SelectionBar() {
  const n = useStore(ui, (x) => x.selected.size);
  useStore(mailbox, (x) => x.version);
  const all = n ? listing().threads.length : 0;
  return (
    <div className={cx("selection", n > 0 && "on")} role="toolbar" aria-label="Selected conversations" inert={!n}>
      <span className="count">{n > 1 && n >= all ? `All ${n}` : n || 1} selected</span>
      {n < all && <button type="button" className="all" onMouseDown={(e) => e.preventDefault()} onClick={() => runCommand("select-all")}>Select all {all}</button>}
      <Tool id="done" icon="done" tip="above" />
      <Tool id="remind" icon="clock" tip="above" />
      <Tool id="star" icon="star" tip="above" />
      <Tool id="read" icon="unread" tip="above" />
      <Tool id="move" icon="folder" tip="above" />
      <Tool id="trash" icon="trash" tip="above" />
      <Tool icon="close" label="Clear selection" tip="above" onClick={() => ui.set({ selected: new Set() })} />
    </div>
  );
}

function ScheduledList() {
  const vault = useStore(session, (x) => x.vault);
  const s = useStore(ui, (x) => x);
  const ids = new Set(scope(s, vault).map((a) => a.id));
  const items = vault.scheduled.filter((x) => ids.has(x.accountId)).sort((a, b) => a.sendAt - b.sendAt);
  if (!items.length) return <div className="empty"><h2>Nothing scheduled</h2><p>Choose Send later on a message and it waits here.</p></div>;
  return (
    <div className="scheduled">
      <p className="aside">Scheduled mail goes out while Koel is open on one of your devices. If none is open at the time, it goes out as soon as one is.</p>
      {items.map((x) => (
        <article key={x.id} className="sched">
          <div>
            <b>{x.message.subject || "No subject"}</b>
            <small>To {x.message.to.map((a) => a.name || a.email).join(", ")}</small>
            {x.error && <small className="error">Not sent. {x.error}</small>}
          </div>
          <span className="due"><Icon name="clock" size={13} />{fullDate(x.sendAt)}</span>
          <Button
            size="s"
            onClick={() => {
              cancelScheduled(x.id);
              const d = newMessage({ accountId: x.accountId, to: x.message.to, cc: x.message.cc, bcc: x.message.bcc, subject: x.message.subject, html: x.message.html, inReplyTo: x.message.inReplyTo, references: x.message.references, touched: true, files: x.message.attachments.map((f, i) => ({ ...f, id: `f${i}` })) });
              compose.set({ active: d.id });
            }}
          >
            Edit
          </Button>
          <Button size="s" kind="quiet" onClick={() => cancelScheduled(x.id)}>Cancel</Button>
        </article>
      ))}
    </div>
  );
}

