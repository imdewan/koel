import { useMemo, useState } from "react";
import { type Filter, filterQuery } from "../../shared/query.ts";
import { filterParts, filtering, narrowTo, WHEN } from "../lib/filter.ts";
import { mailbox } from "../lib/mailbox.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { scope, ui } from "../lib/ui.ts";
import { listing } from "../lib/view.ts";
import { Button, cx, Face, Field, Sheet } from "./bits.tsx";
import { Icon } from "./icons.tsx";
import { Dot } from "./Tags.tsx";

const keepAsTab = (f: Filter) => ui.set({ overlay: { kind: "split", query: filterQuery(f), name: filterParts(f).map((p) => p.label).join(", ").slice(0, 24) } });
const flip = (list: string[] = [], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

type OneProps = { on: boolean; run: () => void; title?: string; children: React.ReactNode };
const One = ({ on, run, title, children }: OneProps) => <button type="button" className={cx("chip", on && "on")} aria-pressed={on} title={title} onClick={run}>{children}</button>;

/** Narrows the list down. It changes behind this while things are chosen. */
export function FilterSheet({ onClose }: { onClose: () => void }) {
  const s = useStore(ui, (x) => x);
  const vault = useStore(session, (x) => x.vault);
  const version = useStore(mailbox, (x) => x.version);
  const f = s.filter;
  const [dates, setDates] = useState(!!(f.after || f.before));
  const [from] = useState(() => document.querySelector(".list [aria-label=Filter]")?.getBoundingClientRect());
  const set = (change: Partial<Filter>) => narrowTo({ ...f, ...change });
  const accounts = scope(s, vault);
  const n = listing(s).threads.length;
  // Who writes most in this list, or whoever fits what is typed.
  const typed = f.sender?.trim().toLowerCase() ?? "";
  const senders = useMemo(() => {
    const seen = new Map<string, { name: string; email: string; n: number }>();
    for (const t of listing({ ...ui.get(), filter: {} }).threads) {
      const a = (t.inbound ?? t.last).from;
      if (!a.email) continue;
      const x = seen.get(a.email.toLowerCase());
      if (x) x.n++;
      else seen.set(a.email.toLowerCase(), { name: a.name || a.email, email: a.email, n: 1 });
    }
    return [...seen.values()].sort((a, b) => b.n - a.n);
  }, [version, s.view, s.split, s.accountId, s.profileId]);
  const fits = senders.filter((x) => !typed || `${x.name} ${x.email}`.toLowerCase().includes(typed)).slice(0, 4);
  return (
    <Sheet label="Filter" className="filter-sheet" onClose={onClose} style={from && { top: from.bottom + 8, right: Math.max(12, innerWidth - from.right - 8) }}>
      <div className="filter-in">
        <div className="filter-top"><h2>Filter</h2>{filtering(f) && <button type="button" className="link" onClick={() => { setDates(false); narrowTo({}); }}>Clear</button>}</div>
        <div className="filter-set">
          <One on={f.read === "unread"} run={() => set({ read: f.read === "unread" ? undefined : "unread" })}>Unread</One>
          <One on={f.read === "read"} run={() => set({ read: f.read === "read" ? undefined : "read" })}>Read</One>
          <One on={!!f.starred} run={() => set({ starred: !f.starred || undefined })}>Starred</One>
          <One on={!!f.files} run={() => set({ files: !f.files || undefined })}>With files</One>
        </div>
        <div className="filter-part">
          <b>When</b>
          <div className="filter-set">
            {WHEN.map(([id, name]) => <One key={id} on={f.when === id} run={() => { setDates(false); set({ when: f.when === id ? undefined : id, after: undefined, before: undefined }); }}>{name}</One>)}
            <One on={dates} run={() => { setDates(!dates); set({ when: undefined, after: undefined, before: undefined }); }}>Pick dates</One>
          </div>
          {dates && (
            <div className="filter-dates">
              <Field label="From" type="date" value={f.after ?? ""} max={f.before} onChange={(v) => set({ after: v || undefined })} />
              <Field label="Until" type="date" value={f.before ?? ""} min={f.after} onChange={(v) => set({ before: v || undefined })} />
            </div>
          )}
        </div>
        <div className="filter-part">
          <Field label="Sender" value={f.sender ?? ""} placeholder="Name or address" spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(v) => set({ sender: v || undefined })} />
          {fits.length > 0 && <div className="filter-set">{fits.map((x) => <One key={x.email} on={typed === x.email.toLowerCase()} title={x.email} run={() => set({ sender: typed === x.email.toLowerCase() ? undefined : x.email })}><Face email={x.email} size={16} /><span className="name">{x.name}</span></One>)}</div>}
        </div>
        <div className="filter-part"><Field label="Words" value={f.words ?? ""} placeholder="In the subject or the text" autoComplete="off" onChange={(v) => set({ words: v || undefined })} /></div>
        {accounts.length > 1 && !s.accountId && (
          <div className="filter-part">
            <b>Account</b>
            <div className="filter-set">{accounts.map((a) => <One key={a.id} on={!!f.accounts?.includes(a.email)} run={() => set({ accounts: flip(f.accounts, a.email) })}><Face email={a.email} size={16} /><span className="name">{a.email}</span></One>)}</div>
          </div>
        )}
        {vault.tags.length > 0 && (
          <div className="filter-part">
            <b>Tag</b>
            <div className="filter-set">{vault.tags.map((t) => <One key={t.id} on={!!f.tags?.includes(t.name)} run={() => set({ tags: flip(f.tags, t.name) })}><Dot tag={t} /><span className="name">{t.name}</span></One>)}</div>
          </div>
        )}
      </div>
      <div className="filter-foot">
        {filtering(f) && s.view.kind === "inbox" && <Button kind="quiet" onClick={() => keepAsTab(f)}>Save as a tab</Button>}
        <Button kind="solid" onClick={onClose}>{filtering(f) ? (n ? `Show ${n.toLocaleString()}` : "No matches") : "Done"}</Button>
      </div>
    </Sheet>
  );
}

/** What the list is narrowed to, above it. One press takes a part of it away again. */
export function Filtered() {
  const s = useStore(ui, (x) => x);
  const parts = filterParts(s.filter);
  if (!parts.length || s.view.kind === "scheduled") return null;
  return (
    <div className="filtered" role="group" aria-label="Active filter">
      {parts.map((p) => <button key={p.label} type="button" className="chip" aria-label={`Remove: ${p.label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => narrowTo(p.without)}><span className="name">{p.label}</span><Icon name="close" size={12} /></button>)}
      {parts.length > 1 && <button type="button" className="link" onClick={() => narrowTo({})}>Clear all</button>}
      {s.view.kind === "inbox" && <button type="button" className="link apart" onClick={() => keepAsTab(s.filter)}>Save as a tab</button>}
    </div>
  );
}
