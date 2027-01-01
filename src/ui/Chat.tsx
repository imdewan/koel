import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { modelName } from "../../shared/ai.ts";
import { inWords } from "../../shared/automations.ts";
import type { Automation } from "../../shared/types.ts";
import { aiReady, withAi } from "../lib/ai.ts";
import { tagsFor, wouldPass } from "../lib/automate.ts";
import {
  chat, choose, closeChat, dropRule, editRule, flipRule, gaps, leaveOut, type Line, newChat, openCard, type Part, readDigest, say, sendCard, settleCard, simple, startRule, stopChat, titleFor, type Turn, undoPart, unsay, wordsIn,
} from "../lib/chat.ts";
import { openThread } from "../lib/commands.ts";
import { calm } from "../lib/dither.ts";
import { mailbox, thread } from "../lib/mailbox.ts";
import { compose } from "../lib/outbox.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { narrow, ui } from "../lib/ui.ts";
import { fullDate, shortDate } from "../lib/when.ts";
import { Button, cx, Dots, Face, Tool } from "./bits.tsx";
import { Edge } from "./Edge.tsx";
import { Icon } from "./icons.tsx";

/**
 * The assistant, next to the mail or over the whole window. What it may do on its own and what it
 * asks about is decided in lib/chat.ts.
 *
 * It scrolls by one rule. A new question goes to the top, and its answer grows into the room below
 * it, so nothing that is being read ever moves.
 */

const IDEAS = ["Sum up my unread mail", "Mark all as read", "What still needs an answer from me?", "Archive newsletters older than a month", "When a receipt arrives, tag it Receipts"];
/** Above a question that stands at the top. */
const GAP = 14;

export function Chat() {
  const { turns, step, at, live, where } = useStore(chat, (s) => s);
  const { accounts, profiles } = useStore(session, (s) => s.vault);
  const wide = useStore(ui, (s) => s.chatWide);
  const [text, setText] = useState("");
  const [below, setBelow] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  /** The question that was asked while nothing else was going on. Its turn goes to the top once it is drawn. */
  const asked = useRef(false);
  /** Keep the end in view. Off as soon as somebody scrolls away from it. */
  const follow = useRef(false);
  const waiting = turns.filter((t) => t.waiting);
  const said = turns.filter((t) => !t.waiting);
  const now = said.at(-1);

  const top = () => [...(body.current?.querySelectorAll<HTMLElement>(".turn") ?? [])].at(-1)?.offsetTop ?? 0;
  /** How far the end of the newest answer is below the window. */
  const hidden = () => (end.current && body.current ? end.current.getBoundingClientRect().bottom - body.current.getBoundingClientRect().bottom : 0);
  const look = () => setBelow(hidden() > 24);
  const scroll = (to: number, smooth: boolean) => body.current?.scrollTo({ top: to, behavior: smooth && !calm() ? "smooth" : "auto" });

  useEffect(() => field.current?.focus(), []);
  useLayoutEffect(() => { scroll(top() - GAP, false); }, []);
  useLayoutEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    follow.current = false;
    scroll(top() - GAP, true);
  }, [now?.id]);
  useLayoutEffect(() => {
    const el = body.current;
    // Only for an answer that began further down, such as the next one in line. It stops when its question is at the top.
    if (el && follow.current && hidden() > 0) {
      const to = Math.min(el.scrollTop + hidden() + 20, top() - GAP);
      if (to > el.scrollTop) scroll(to, !live);
    }
    look();
  }, [turns, live, step]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const go = (words: string) => {
    if (!words.trim()) return;
    setText("");
    const run = () => {
      if (chat.get().at === null) asked.current = true;
      // What comes next is only followed by somebody who is at the end already.
      else follow.current = hidden() <= 24;
      say(words);
    };
    if (simple(words)) run();
    else withAi(run);
  };
  /** An example goes into the field, where it can still be changed. */
  const fill = (words: string) => {
    setText(words);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(words.length, words.length); });
  };
  const places = [...(profiles.length > 1 ? [...profiles].sort((a, b) => a.order - b.order).map((p) => ({ id: p.id, name: p.name })) : []), ...(accounts.length > 1 ? [...accounts].sort((a, b) => a.order - b.order).map((a) => ({ id: a.id, name: a.email })) : [])];
  const busy = at !== null;
  return (
    <aside className="chat" aria-label="Ask Koel">
      {!wide && <Edge panel="chat" />}
      <header className="bar drag">
        <h2 className="view-title">Ask Koel</h2>
        <div className="bar-tools">
          {turns.length > 0 && <Tool icon="plus" label="Start over" onClick={() => { newChat(); field.current?.focus(); }} />}
          <span className="chat-size"><Tool icon={wide ? "side" : "wide"} label={wide ? "Back to the side" : "Use the whole window"} onClick={() => { ui.set({ chatWide: !wide }); field.current?.focus(); }} /></span>
          <Tool icon="close" label="Close" onClick={closeChat} />
        </div>
      </header>
      <div className="chat-view">
        <div className="chat-body" ref={body} aria-live="polite" onScroll={look} onWheel={() => { follow.current = false; }} onTouchMove={() => { follow.current = false; }}>
          {!turns.length && (
            <div className="chat-start">
              <p>Ask about your mail, or say what to do with it.</p>
              {IDEAS.map((x) => <button key={x} type="button" className="chip" onClick={() => go(x)}>{x}</button>)}
              <button type="button" className="link" onClick={() => go("What can you do?")}>Everything I can do</button>
            </div>
          )}
          {said.map((t) => (
            <div key={t.id} className={cx("turn", t === now && "now")}>
              {t.me !== undefined && <p className="me">{t.me}</p>}
              {t.parts.map((p, i) => <div key={i} className={cx("part", "seen" in p && p.seen && "seen")}><One p={p} fill={fill} /></div>)}
              {t.id === at && live && <div className="part seen" aria-live="off">{WRITES.test(step ?? "") ? <div className="ticket"><Said text={live} /></div> : <Said text={live} />}</div>}
              {t.id === at && step !== null && !(live && !WRITES.test(step)) && <Step key={step.replace(/\d+/g, "")} text={step} />}
              {t === now && <span ref={end} className="chat-end" />}
            </div>
          ))}
        </div>
        {below && <button type="button" className="chat-down" aria-label="Go to the end" onClick={() => { follow.current = busy; scroll((body.current?.scrollTop ?? 0) + hidden() + 20, true); }}><Icon name="down" /></button>}
      </div>
      <form className="chat-foot" onSubmit={(e) => { e.preventDefault(); go(text); }}>
        {waiting.length > 0 && <Waiting turns={waiting} />}
        <div className="chat-box">
          <textarea
            ref={field} rows={1} value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask or say what to do" placeholder={busy ? "Add something else" : aiReady() ? "Ask, or say what to do" : "Mark all as read"} enterKeyHint="send"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(text); }
              // Like a terminal: up brings back what was said last.
              else if (e.key === "ArrowUp" && !text) { const mine = turns.findLast((t) => t.me !== undefined)?.me; if (mine) { e.preventDefault(); fill(mine); } }
            }}
          />
          {busy && !text.trim() ? <button type="button" className="chat-send" aria-label="Stop" title="Stop" onClick={stopChat}><Icon name="stop" /></button> : <button type="submit" className="chat-send" aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button>}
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

/** While these run, what appears is a mail and not an answer. */
const WRITES = /^(Writing|Changing it)$/;

/** What was said while the answer before it was still coming. */
const Waiting = ({ turns }: { turns: Turn[] }) => (
  <ul className="chat-next" aria-label="Next up">
    {turns.map((t) => <li key={t.id}><small>Next</small><span>{t.me}</span><button type="button" aria-label={`Remove ${t.me}`} title="Remove" onClick={() => unsay(t.id)}><Icon name="close" size={12} /></button></li>)}
  </ul>
);

function Step({ text }: { text: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 12_000); return () => clearTimeout(t); }, []);
  return <p className="chat-step" role="status"><span>{text}{slow && <small>This takes longer than usual. The AI service is busy.</small>}</span> <Dots /></p>;
}

/** Bold words and lists are all the formatting an answer ever needs. */
const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
export function Said({ text }: { text: string }) {
  const blocks: { kind: "p" | "ul" | "ol"; lines: string[] }[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const item = /^(?:[-*•]|(\d+)[.)])\s+(.+)/.exec(line);
    const kind = item ? (item[1] ? "ol" : "ul") : "p";
    const words = item ? item[2] : line.replace(/^#{1,4}\s+(.+)/, "**$1**");
    const open = blocks.at(-1);
    if (!words) { if (open?.kind === "p" && open.lines.length) blocks.push({ kind: "p", lines: [] }); continue; }
    if (open?.kind === kind) open.lines.push(words);
    else blocks.push({ kind, lines: [words] });
  }
  return (
    <div className="said">
      {blocks.filter((b) => b.lines.length).map((b, i) => {
        if (b.kind === "p") return <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{bold(l)}</span>)}</p>;
        const List = b.kind;
        return <List key={i}>{b.lines.map((l, j) => <li key={j}>{bold(l)}</li>)}</List>;
      })}
    </div>
  );
}

const By = ({ model }: { model?: string }) => (model ? <small className="by">{modelName(model)} wrote this. Check anything important.</small> : null);

function One({ p, fill }: { p: Part; fill: (words: string) => void }) {
  switch (p.kind) {
    case "text": return p.error ? <div className="chat-error"><p role="alert">{p.text}</p>{p.again && <Button size="s" onClick={p.again}>Try again</Button>}</div> : <><Said text={p.text} /><By model={p.model} /></>;
    case "mails": return <><Said text={p.text} /><Mails ids={p.ids} /><By model={p.model} /></>;
    case "digest": return <Digest p={p} />;
    case "ask": return (
      <>
        <p className="said">{p.question}</p>
        {p.options.length > 0 && <div className="options">{p.options.map((o) => <button key={o.label} type="button" className={cx("chip", p.picked === o.label && "on")} disabled={!!p.picked && p.picked !== o.label} onClick={() => choose(p, o)}>{o.label}</button>)}</div>}
      </>
    );
    case "approve": return <Approve p={p} />;
    case "did": return <div className="did"><Icon name="done" size={14} /><span>{p.undone ? "Undone." : p.text}{!p.undone && p.note && <small>{p.note}</small>}</span>{p.undo && !p.undone && <button type="button" className="link" onClick={() => undoPart(p)}>Undo</button>}</div>;
    case "draft": return <Letter p={p} />;
    case "rule": return <Rule p={p} />;
    case "rules": return <Rules />;
    case "help": return <Help fill={fill} />;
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
  if (p.state !== "open") return <div className="ticket done"><b>{p.title}</b><small>{p.state === "yes" ? "You said yes." : "You said no. Nothing was changed."}</small></div>;
  const n = p.ids.length - p.out.length;
  return (
    <section className="ticket" aria-label="Waiting for your yes">
      <b>{titleFor(p, n)}</b>
      {p.note && <small>{p.note}</small>}
      {p.ids.length > 0 && (
        <div className="mail-lines pick-lines">
          <More of={p.ids} first={6}>{(id) => (
            <MailLine key={id} id={id} line={p.why?.[id]}>
              <input type="checkbox" checked={!p.out.includes(id)} onChange={() => leaveOut(p, id)} aria-label={`Include ${thread(id)?.last.subject ?? "this mail"}`} />
            </MailLine>
          )}</More>
        </div>
      )}
      <div className="ticket-foot"><Button size="s" kind="solid" disabled={p.ids.length > 0 && !n} onClick={() => settleCard(p, true)}>{p.yes}</Button><Button size="s" kind="quiet" onClick={() => settleCard(p, false)}>No</Button></div>
    </section>
  );
}

/** A mail it wrote. It is a draft like any other, so what is changed in the editor shows here too. */
function Letter({ p }: { p: Extract<Part, { kind: "draft" }> }) {
  const d = useStore(compose, (s) => s.drafts[p.id]);
  const editing = useStore(compose, (s) => s.active === p.id);
  if (p.state === "old") return <div className="ticket done"><small>There is a newer version below.</small></div>;
  const at = p.at ? fullDate(new Date(p.at).getTime()) : "";
  if (!d) return <div className="ticket done"><b>{p.state === "sent" ? `On its way to ${p.who}` : p.state === "later" ? `Goes out ${at}, to ${p.who}` : "This mail is no longer a draft"}</b>{p.state === "later" && <small>You can change or cancel it under Scheduled.</small>}</div>;
  const words = wordsIn(d).text;
  const missing = gaps(words);
  const names = (all: typeof d.to) => all.map((x) => x.name || x.email).join(", ");
  return (
    <section className="ticket letter" aria-label="A mail for you to check">
      <dl>
        <dt>To</dt><dd>{d.to.length ? names(d.to) : <span className="faint">Nobody yet</span>}</dd>
        {d.cc.length > 0 && <><dt>Cc</dt><dd>{names(d.cc)}</dd></>}
        <dt>Subject</dt><dd>{d.subject || <span className="faint">None</span>}</dd>
      </dl>
      {words.trim() && <p className="letter-text">{words.trim()}</p>}
      {d.mode === "forward" && <small>The mail you are passing on is below it{d.files.length ? `, with ${d.files.length === 1 ? "its file" : `its ${d.files.length} files`}` : ""}.</small>}
      {missing.length > 0 && <small role="note">Still to fill in: {missing.join(", ")}</small>}
      <div className="ticket-foot">
        {!missing.length && d.to.length > 0 && <Button size="s" kind="solid" icon="send" onClick={() => sendCard(p)}>{at ? `Send ${at}` : "Send"}</Button>}
        <Button size="s" kind={missing.length || !d.to.length ? "solid" : "line"} disabled={editing} onClick={() => openCard(p)}>{editing ? "Open in the editor" : "Edit"}</Button>
      </div>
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

function Rules() {
  const all = useStore(session, (s) => s.vault.automations);
  const row = (a: Automation) => (
    <div key={a.id} className="rule-line">
      <label><span><b>{a.name || inWords(a, tagsFor(a))}</b>{a.name && <small>{inWords(a, tagsFor(a))}</small>}</span><input type="checkbox" role="switch" checked={a.on} onChange={(e) => flipRule(a, e.target.checked)} /><i className="switch" aria-hidden="true" /></label>
      <button type="button" className="link" onClick={() => editRule(a)}>Change</button>
    </div>
  );
  return <section className="ticket done" aria-label="Your automations">{all.length ? all.map(row) : <small>You have no automations.</small>}</section>;
}

/** All of it, with words that work. */
const ABLE: { title: string; what: string; say: string[] }[] = [
  { title: "Read and find", what: "I read your mail for you, sum it up, answer questions about it with the mail the answer came from, find things, count them and look up addresses.", say: ["Sum up my unread mail", "What still needs an answer from me?", "When does my flight leave?", "Show invoices from last month", "What does the open mail want from me?"] },
  { title: "Tidy up", what: "I mark mail read, done or starred, tag it, move it to a folder, bring it back later, unsubscribe you, and send mail to Trash or Spam. I can also learn which tab a sender belongs in.", say: ["Mark all as read", "Archive newsletters older than a month", "Remind me of this on Monday", "Unsubscribe me from shops I never open", "Always put mail from Pinterest in Promotions"] },
  { title: "Write", what: "I write new mail, replies and forwards, change them until they fit, and send them now or later.", say: ["Reply that Thursday works", "Write to Sam that I'm ten minutes late", "Make it shorter and friendlier", "Send it tomorrow at 9", "Save it as a snippet"] },
  { title: "Work on its own", what: "I make automations that sort, tag, star or bin new mail as it comes in. You can see them, and switch them on or off here.", say: ["When a receipt arrives, tag it Receipts", "Show my automations", "Turn off the receipts automation"] },
  { title: "Koel itself", what: "I open any page, account or tab, change settings and signatures, and undo what I did.", say: ["Switch to light mode", "Give me 30 seconds to undo a sent mail", "Change my signature", "Undo that", "Talk more formally from now on"] },
];
function Help({ fill }: { fill: (words: string) => void }) {
  return (
    <div className="help-card">
      <p className="said">Here is everything. Press an example to put it in the box.</p>
      {ABLE.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <p>{g.what}</p>
          <div className="options">{g.say.map((x) => <button key={x} type="button" className="chip" onClick={() => fill(x)}>{x}</button>)}</div>
        </section>
      ))}
      <section>
        <h3>What I leave to you</h3>
        <p>A mail only goes out when you press Send or tell me to send it. Before anything big, I show you what it touches and wait for your yes. I never delete mail for good, and I can't see or change your passwords.</p>
      </section>
    </div>
  );
}
