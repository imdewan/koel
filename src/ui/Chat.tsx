import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { modelName } from "../../shared/ai.ts";
import { inWords } from "../../shared/automations.ts";
import { aiReady, withAi } from "../lib/ai.ts";
import { tagsFor, wouldPass } from "../lib/automate.ts";
import { chat, choose, closeChat, dropRule, editRule, type Line, newChat, type Part, readDigest, say, settleCard, simple, startRule, stopChat, titleFor, undoPart } from "../lib/chat.ts";
import { openThread } from "../lib/commands.ts";
import { calm } from "../lib/dither.ts";
import { mailbox, thread } from "../lib/mailbox.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { narrow } from "../lib/ui.ts";
import { shortDate } from "../lib/when.ts";
import { Button, cx, Dots, Face, Tool } from "./bits.tsx";
import { Edge } from "./Edge.tsx";
import { Icon } from "./icons.tsx";

/** The assistant, next to the mail. What it may do on its own and what it asks about is decided in lib/chat.ts. */

const IDEAS = ["Sum up my unread mail", "Mark all as read", "What still needs an answer from me?", "Archive newsletters older than a month", "When a receipt arrives, tag it Receipts"];

export function Chat() {
  const { turns, step, where } = useStore(chat, (s) => s);
  const { accounts, profiles } = useStore(session, (s) => s.vault);
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const mine = turns.filter((t) => t.me !== undefined).map((t) => t.me!);
  const parts = turns.reduce((n, t) => n + t.parts.length + 1, 0);

  useEffect(() => field.current?.focus(), []);
  // What was just asked moves to the top, so a long answer is read from its beginning.
  useLayoutEffect(() => {
    const el = body.current;
    const turn = [...(el?.querySelectorAll<HTMLElement>(".turn:has(> .me)") ?? [])].at(-1);
    if (el && turn) el.scrollTo({ top: turn.offsetTop - 14, behavior: calm() ? "auto" : "smooth" });
  }, [turns.length, step === null]);
  useLayoutEffect(() => {
    const el = body.current;
    const part = [...(el?.querySelectorAll<HTMLElement>(".turn > .part") ?? [])].at(-1);
    if (!el || !part) return;
    const end = part.offsetTop + part.offsetHeight + 60;
    if (end > el.scrollTop + el.clientHeight) el.scrollTo({ top: Math.min(part.offsetTop - 14, end - el.clientHeight), behavior: calm() ? "auto" : "smooth" });
  }, [parts]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const go = (words: string) => {
    if (!words.trim()) return;
    setText("");
    if (simple(words)) void say(words);
    else withAi(() => void say(words));
  };
  const places = [...(profiles.length > 1 ? [...profiles].sort((a, b) => a.order - b.order).map((p) => ({ id: p.id, name: p.name })) : []), ...(accounts.length > 1 ? [...accounts].sort((a, b) => a.order - b.order).map((a) => ({ id: a.id, name: a.email })) : [])];
  return (
    <aside className="chat" aria-label="Ask Koel">
      <Edge panel="chat" />
      <header className="bar drag">
        <h2 className="view-title">Ask Koel</h2>
        <div className="bar-tools">
          {turns.length > 0 && <Tool icon="plus" label="Start over" onClick={() => { newChat(); field.current?.focus(); }} />}
          <Tool icon="close" label="Close" onClick={closeChat} />
        </div>
      </header>
      <div className="chat-body" ref={body} aria-live="polite">
        {!turns.length && (
          <div className="chat-start">
            <p>Ask about your mail, or say what to do with it.</p>
            {IDEAS.map((x) => <button key={x} type="button" className="chip" onClick={() => go(x)}>{x}</button>)}
          </div>
        )}
        {turns.map((t) => (
          <div key={t.id} className="turn">
            {t.me !== undefined && <p className="me">{t.me}</p>}
            {t.parts.map((p, i) => <div key={i} className="part"><One p={p} /></div>)}
          </div>
        ))}
        {step !== null && <p className="chat-step" role="status">{step} <Dots /></p>}
      </div>
      <form className="chat-foot" onSubmit={(e) => { e.preventDefault(); go(text); }}>
        <div className="chat-box">
          <textarea
            ref={field} rows={1} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask or say what to do" placeholder={aiReady() ? "Ask, or say what to do" : "Mark all as read"} enterKeyHint="send"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(text); }
              // Like a terminal: up brings back what was said last.
              else if (e.key === "ArrowUp" && !text && mine.length) { e.preventDefault(); setText(mine.at(-1)!); }
            }}
          />
          {step !== null ? <Button size="s" onClick={stopChat}>Stop</Button> : <button type="submit" className="chat-send" aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button>}
        </div>
        {places.length > 0 && (
          <label className="chat-where">
            <span>About</span>
            <select value={where ?? ""} onChange={(e) => chat.set({ where: e.target.value || null })}>
              <option value="">all accounts</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <Icon name="down" size={10} />
          </label>
        )}
      </form>
    </aside>
  );
}

const By = ({ model }: { model?: string }) => (model ? <small className="by">{modelName(model)} wrote this. Check anything important.</small> : null);

function One({ p }: { p: Part }) {
  switch (p.kind) {
    case "text": return p.error ? <div className="chat-error"><p role="alert">{p.text}</p>{p.again && <Button size="s" onClick={p.again}>Try again</Button>}</div> : <><p className="said">{p.text}</p><By model={p.model} /></>;
    case "mails": return <><p className="said">{p.text}</p><Mails ids={p.ids} /><By model={p.model} /></>;
    case "digest": return <Digest p={p} />;
    case "ask": return (
      <>
        <p className="said">{p.question}</p>
        {p.options.length > 0 && <div className="options">{p.options.map((o) => <button key={o.label} type="button" className={cx("chip", p.picked === o.label && "on")} disabled={!!p.picked && p.picked !== o.label} onClick={() => choose(p, o)}>{o.label}</button>)}</div>}
      </>
    );
    case "approve": return <Approve p={p} />;
    case "did": return <div className="did"><Icon name="done" size={14} /><span>{p.undone ? "Undone." : p.text}{!p.undone && p.note && <small>{p.note}</small>}</span>{p.undo && !p.undone && <button type="button" className="link" onClick={() => undoPart(p)}>Undo</button>}</div>;
    case "rule": return <Rule p={p} />;
  }
}

const open = (id: string) => {
  openThread(id);
  if (narrow()) closeChat();
};
function MailLine({ id, line, children }: { id: string; line?: string; children?: React.ReactNode }) {
  // Kept in step with the mailbox: what was read or moved meanwhile shows it.
  useStore(mailbox, (s) => s.version);
  const t = thread(id);
  if (!t) return null;
  const m = t.inbound ?? t.last;
  return (
    <div className={cx("mail-line", t.unread && "unread")}>
      {children}
      <button type="button" onClick={() => open(id)}>
        <Face email={m.from.email} size={20} auth={m.auth} />
        <span><span className="top"><b>{m.from.name || m.from.email}</b><time>{shortDate(t.date)}</time></span><span className="line">{line ?? (m.subject || m.snippet)}</span></span>
      </button>
    </div>
  );
}
/** A few first, and the rest when asked for. */
function More<T>({ of, first, children }: { of: T[]; first: number; children: (x: T) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all || of.length <= first + 1 ? of : of.slice(0, first);
  return <>{shown.map(children)}{shown.length < of.length && <button type="button" className="link more" onClick={() => setAll(true)}>Show {of.length - shown.length} more</button>}</>;
}
const Mails = ({ ids }: { ids: string[] }) => <div className="mail-lines"><More of={ids.slice(0, 200)} first={6}>{(id) => <MailLine key={id} id={id} />}</More></div>;

function Digest({ p }: { p: Extract<Part, { kind: "digest" }> }) {
  useStore(mailbox, (s) => s.version);
  const left = p.ids.filter((id) => thread(id)?.unread).length;
  const block = (title: string, lines: Line[], first: number) => lines.length > 0 && <section><h3>{title}<small>{lines.length}</small></h3><div className="mail-lines"><More of={lines} first={first}>{(x) => <MailLine key={x.tid} id={x.tid} line={x.line} />}</More></div></section>;
  return (
    <>
      {block("Needs you", p.need, 12)}
      {block(p.need.length ? "Good to know" : "Nothing needs you. Good to know", p.rest, 6)}
      {p.bulk.n > 0 && <p className="rest">{p.need.length + p.rest.length ? "And " : ""}{p.bulk.n} {p.bulk.n === 1 ? "newsletter or offer" : "newsletters and offers"}, from {p.bulk.from.join(", ")}{p.bulk.n > p.bulk.from.length ? " and others" : ""}.</p>}
      {p.more > 0 && <p className="rest">{p.more} older ones are not in here. Ask again about those after this.</p>}
      {p.note && <p className="rest">{p.note}</p>}
      {left > 0 && <Button size="s" onClick={() => readDigest(p)}>{left === 1 ? "Mark it read" : `Mark all ${left} read`}</Button>}
      <By model={p.model} />
    </>
  );
}

/** Exactly what would happen, and to which mail. Nothing has happened yet. */
function Approve({ p }: { p: Extract<Part, { kind: "approve" }> }) {
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const ids = p.ids.filter((id) => !out.has(id));
  const flip = (id: string) => setOut((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  if (p.state !== "open") return <div className="ticket done"><b>{p.title}</b><small>{p.state === "yes" ? "You said yes." : "You said no. Nothing was changed."}</small></div>;
  return (
    <section className="ticket" aria-label="Waiting for your yes">
      <b>{titleFor(p, ids.length)}</b>
      {p.note && <small>{p.note}</small>}
      <div className="mail-lines pick-lines">
        <More of={p.ids} first={6}>{(id) => (
          <MailLine key={id} id={id} line={p.why?.[id]}>
            <input type="checkbox" checked={!out.has(id)} onChange={() => flip(id)} aria-label={`Include ${thread(id)?.last.subject ?? "this mail"}`} />
          </MailLine>
        )}</More>
      </div>
      <div className="ticket-foot"><Button size="s" kind="solid" disabled={!ids.length} onClick={() => settleCard(p, ids)}>{p.yes}</Button><Button size="s" kind="quiet" onClick={() => settleCard(p, null)}>No</Button></div>
    </section>
  );
}

function Rule({ p }: { p: Extract<Part, { kind: "rule" }> }) {
  const r = p.rule;
  const hits = r.ai || p.state !== "open" ? null : wouldPass(r, 300).length;
  return (
    <section className={cx("ticket", p.state !== "open" && "done")} aria-label="New automation">
      <b>{inWords(r, tagsFor(r))}</b>
      {p.state === "open" ? (
        <>
          <small>{p.unsure ? `${p.unsure} ` : ""}{r.ai ? "AI looks at each new message for this, while Koel is open on one of your devices." : `Runs on new mail while Koel is open on one of your devices. ${hits ? `It would have caught ${hits} ${hits === 1 ? "conversation" : "conversations"} now in your inbox.` : "Nothing in your inbox now fits it."}`}</small>
          <div className="ticket-foot"><Button size="s" kind="solid" onClick={() => startRule(p)}>Turn on</Button><Button size="s" onClick={() => editRule(p)}>Change it</Button><Button size="s" kind="quiet" onClick={() => dropRule(p)}>No</Button></div>
        </>
      ) : <small>{{ on: "It is on. You can change it in Settings, under Tags and automations.", edit: "Opened in Settings.", no: "You said no. Nothing was changed." }[p.state]}</small>}
    </section>
  );
}
