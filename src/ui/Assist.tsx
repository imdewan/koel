import { useEffect, useRef, useState } from "react";
import { escapeHtml } from "../../shared/markdown.ts";
import type { Msg, Thread } from "../lib/mailbox.ts";
import { remind } from "../lib/actions.ts";
import { type Asked, asked, askInbox, aiHasKey, closeSummary, rewrite, said, stopAsking, summaries, summarize, summaryKey, withAi, write } from "../lib/ai.ts";
import { act, openThread } from "../lib/commands.ts";
import { calm } from "../lib/dither.ts";
import { thread } from "../lib/mailbox.ts";
import { type Draft, htmlToPlain } from "../lib/outbox.ts";
import { update } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { ui } from "../lib/ui.ts";
import { shortDate } from "../lib/when.ts";
import { Button, Dots, Face, Sheet, Tool } from "./bits.tsx";
import { Icon } from "./icons.tsx";

const close = () => ui.set({ overlay: null });
/** "gemini-3.5-flash-lite" as people write it. */
export const modelName = (id: string): string => id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").replace("Flash Lite", "Flash-Lite");

/* Before the first use */

export function AiConsent({ run }: { run: () => void }) {
  const ready = aiHasKey();
  const yes = () => {
    update((v) => Object.assign(v.settings, { ai: "on", t: Date.now() }));
    close();
    if (ready) run();
    else ui.set({ settings: "ai" });
  };
  const no = () => {
    update((v) => Object.assign(v.settings, { ai: "off", t: Date.now() }));
    close();
  };
  return (
    <Sheet label="Turn on AI help" className="small" onClose={close}>
      <div className="stack">
        <h2>Turn on AI help?</h2>
        <p className="lead">Koel can sum up long conversations, draft replies the way you write, and answer questions about your mail.</p>
        <ul className="points">
          <li>The messages it needs are sent to Google's Gemini, and only when you ask for something.</li>
          <li>Koel's own server passes them on and keeps nothing.</li>
          <li>It never sends, moves or deletes mail. You read every draft first.</li>
        </ul>
        {!ready && <p className="note">There is no Gemini key here yet, so you will need to add your own. It is free to make one.</p>}
        <div className="sheet-foot"><Button kind="quiet" onClick={no}>No, hide it</Button><Button kind="solid" onClick={yes}>{ready ? "Turn on" : "Add a key"}</Button></div>
      </div>
    </Sheet>
  );
}

/* The conversation, in short */

const morning = (day: string): Date => new Date(`${day}T09:00:00`);
const dueFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

export function Summary({ t }: { t: Thread }) {
  const s = useStore(summaries, (x) => x.by[summaryKey(t)]);
  if (!s) return null;
  return (
    <section className="brief" aria-label="Summary" aria-busy={s.state === "busy"}>
      {s.state === "busy" && <div className="brief-wait" role="status"><i /><i /><span>Reading {t.msgs.length === 1 ? "this message" : `${t.msgs.length} messages`}</span></div>}
      {s.state === "failed" && <><p role="alert">{s.error}</p><Button size="s" onClick={() => void summarize(t)}>Try again</Button></>}
      {s.state === "ready" && (
        <>
          <p>{s.summary}</p>
          {s.asks.length > 0 && (
            <ul>
              {s.asks.map((a) => {
                const at = a.by ? morning(a.by) : null;
                return (
                  <li key={a.what}>
                    <span>{a.what}</span>
                    {at && <small>by {dueFmt.format(at)}</small>}
                    {at && at.getTime() > Date.now() && <button type="button" className="link" onClick={() => act((ids) => remind(ids, at, false), [t.id])}>Remind me then</button>}
                  </li>
                );
              })}
            </ul>
          )}
          <small className="by">{modelName(s.model)} wrote this. Check anything important.</small>
        </>
      )}
      {s.state !== "busy" && <Tool icon="close" label="Hide" onClick={() => closeSummary(t)} />}
    </section>
  );
}

/* Writing */

const SIGNATURE = '<div class="signature">';
/** What the person wrote, apart from the signature that sits under it. */
export function splitBody(html: string): [string, string] {
  const at = html.indexOf(SIGNATURE);
  if (at < 0) return [html, ""];
  const gap = "<div><br></div>";
  const head = html.slice(0, at);
  return head.endsWith(gap) ? [head.slice(0, -gap.length), gap + html.slice(at)] : [head, html.slice(at)];
}
const asHtml = (text: string): string => text.trim().split("\n").map((l) => `<div>${escapeHtml(l) || "<br>"}</div>`).join("");

const STARTS = [["Say yes", "Agree to what they ask."], ["Say no", "Politely turn down what they ask, without giving a reason."], ["Ask for more time", "Ask for a little more time to get back to them."], ["Say thanks", "Thank them for their mail, and for what they did if they did something."]];
const CHANGES = [["Fix spelling", "Fix spelling and grammar. Change nothing else."], ["Shorter", "Make it clearly shorter, and keep every point."], ["Friendlier", "Make it a little warmer, without adding anything new."], ["More formal", "Make it more formal."]];

/** One line above the send button: say what to write, or how to change what is there. */
export function WriteBar({ draft, read, show, onClose }: { draft: () => Draft; read: () => string; show: (html: string) => void; onClose: () => void }) {
  const [how, setHow] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [model, setModel] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [mine] = splitBody(read());
  const has = !!htmlToPlain(mine);
  const answering = draft().mode === "reply" || draft().mode === "replyAll";
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    return () => stop.current?.abort();
  }, []);

  // The buttons under this bar belong to it, so they stay in sight as the text grows.
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    box.current?.parentElement?.querySelector(".composer-foot")?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [busy, model]);

  const go = async (what: string) => {
    if (busy) return;
    if (!what.trim() && !has && !answering) return input.current?.focus();
    const was = read();
    const [head, foot] = splitBody(was);
    const text = htmlToPlain(head);
    const d = draft();
    if (!text && !what.trim() && !answering) return setError("Say what the mail should be about.");
    const mine = (stop.current = new AbortController());
    const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(70_000)]);
    const onText = (all: string) => show(asHtml(all) + foot);
    setBusy(true);
    setError("");
    setModel("");
    try {
      const by = text
        ? await rewrite(text, what, signal, onText)
        : await write({ acc: d.accountId, to: [...d.to, ...d.cc], subject: d.subject, thread: d.threadId ? thread(d.threadId) : undefined, say: what, signature: htmlToPlain(foot) }, signal, onText);
      setModel(by);
      setBefore(was);
      setHow("");
    } catch (err) {
      // Half an answer is worse than the text that was there.
      show(was);
      if (!mine.signal.aborted) setError(said(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      ref={box} className="write-bar" aria-label="Write with AI" onSubmit={(e) => { e.preventDefault(); void go(how); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (busy) stop.current?.abort(); else onClose(); } }}
    >
      <div className="write-line">
        <Icon name="assist" />
        <input ref={input} value={how} onChange={(e) => { setHow(e.target.value); setError(""); }} disabled={busy} aria-label={has ? "How to change it" : "What to say"} placeholder={has ? "Change it: shorter, in German, add a thank you" : answering ? "What to say: yes to Friday, ask about parking" : "What to write: invite Maya to lunch next week"} />
        {busy ? <Button size="s" onClick={() => stop.current?.abort()}>Stop</Button> : <Button size="s" kind="solid" type="submit">{has ? "Change" : "Write"}</Button>}
        <Tool icon="close" label="Close" tip="above" onClick={onClose} />
      </div>
      <div className="write-more">
        {busy ? <span role="status">Writing <Dots /></span> : error ? <span role="alert">{error}</span> : (
          <>
            {before !== null && has && <button type="button" className="chip" onClick={() => { show(before); setBefore(null); setModel(""); }}>Undo</button>}
            {(has ? CHANGES : answering ? STARTS : []).map(([name, what]) => <button key={name} type="button" className="chip" onClick={() => void go(what)}>{name}</button>)}
            {model && <small>{modelName(model)} wrote this. Read it before you send.</small>}
          </>
        )}
      </div>
    </form>
  );
}

/* Ask about your mail */

const IDEAS = ["What still needs an answer from me?", "What is due this week?", "What did I miss today?"];

export function AskSheet({ start }: { start?: string }) {
  const now = useStore(asked, (s) => s.now);
  const [q, setQ] = useState(start ?? now?.question ?? "");
  const input = useRef<HTMLInputElement>(null);
  const go = (text: string) => {
    if (!text.trim()) return;
    setQ(text);
    void askInbox(text.trim());
  };
  useEffect(() => {
    if (start) go(start);
    else input.current?.select();
    return () => { if (asked.get().now?.step) { stopAsking(); asked.set({ now: null }); } };
  }, []);
  return (
    <Sheet label="Ask about your mail" className="picker ask" onClose={close} top>
      <form className="picker-in" onSubmit={(e) => { e.preventDefault(); go(q); }}>
        <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your mail" aria-label="Your question" enterKeyHint="search" autoComplete="off" />
      </form>
      {now ? <Reply now={now} again={() => go(now.question)} /> : (
        <div className="ask-ideas">{IDEAS.map((x) => <button key={x} type="button" className="chip" onClick={() => go(x)}>{x}</button>)}</div>
      )}
    </Sheet>
  );
}

function Reply({ now, again }: { now: Asked; again: () => void }) {
  if (now.step !== null) return <p className="ask-step" role="status">{now.step} <Dots /></p>;
  if (now.error) return <div className="ask-out"><p role="alert">{now.error}</p><Button size="s" onClick={again}>Try again</Button></div>;
  return (
    <div className="ask-out" aria-live="polite">
      <p className="ask-answer">{now.answer}</p>
      {now.sources.length > 0 && <div className="ask-from">{now.sources.map((m) => <Source key={m.id} m={m} />)}</div>}
      {now.model && <small className="by">{modelName(now.model)} wrote this{now.sources.length ? " from the messages above" : ""}. Check anything important.</small>}
    </div>
  );
}
const Source = ({ m }: { m: Msg }) => (
  <button type="button" className="ask-source" onClick={() => { close(); openThread(m.tid); }}>
    <Face email={m.from.email} size={20} auth={m.auth} />
    <b>{m.from.name || m.from.email}</b>
    <span>{m.subject || m.snippet}</span>
    <time>{shortDate(m.date)}</time>
  </button>
);

/** For the buttons and keys that lead here. */
export const summarizeOpen = (t: Thread): void => withAi(() => void summarize(t));
