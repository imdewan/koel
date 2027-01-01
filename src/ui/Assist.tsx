import { useEffect, useRef, useState } from "react";
import { AI_SOURCES, modelName } from "../../shared/ai.ts";
import type { Thread } from "../lib/mailbox.ts";
import { remind } from "../lib/actions.ts";
import { aiHasKey, aiShown, aiWho, closeSummary, rewrite, said, summaries, summarize, summaryKey, withAi, write } from "../lib/ai.ts";
import { act } from "../lib/commands.ts";
import { calm } from "../lib/dither.ts";
import { thread } from "../lib/mailbox.ts";
import { type Draft, htmlToPlain } from "../lib/outbox.ts";
import { update } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { ui } from "../lib/ui.ts";
import { asHtml } from "../lib/words.ts";
import { Button, Dots, Sheet, Tool } from "./bits.tsx";
import { Icon } from "./icons.tsx";

const close = () => ui.set({ overlay: null });
/** What people should know before they say yes, and who it is about. */
const TRAINS = " may use what is sent to improve its products, and people there may read it. Your own key with billing turned on does not have that.";

/* Before the first use */

export function AiConsent({ run }: { run: () => void }) {
  const ready = aiHasKey();
  const { by, trains } = aiWho();
  const { name, who } = AI_SOURCES[by];
  const yes = () => {
    update((v) => Object.assign(v.settings, { ai: "on", ...(ready ? { aiOk: by } : {}), t: Date.now() }));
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
        <p className="lead">Koel can go through your unread mail with you, sum up long conversations, draft replies the way you write, and answer questions about your mail.</p>
        <ul className="points">
          {ready ? <li>The messages it needs are sent to {name}, by {who}, and only when you ask for something.</li> : <li>The messages it needs are sent to the AI company you pick, and only when you ask for something.</li>}
          {ready && trains && <li>Koel's shared key is free of charge. {who.split(",")[0]}{TRAINS}</li>}
          <li>Koel's own server passes them on and keeps nothing.</li>
          <li>It never sends mail. Before bigger changes, such as moving mail to Trash, it shows you what it will touch and waits for your yes.</li>
        </ul>
        {!ready && <p className="note">This copy of Koel has no AI key to share, so you will need to add your own.</p>}
        <div className="sheet-foot"><Button kind="quiet" onClick={no}>No, hide it</Button><Button kind="solid" onClick={yes}>{ready ? "Turn on" : "Add a key"}</Button></div>
      </div>
    </Sheet>
  );
}

/** Sorting happens without anybody asking, so it gets a question of its own. */
export function SortConsent({ run }: { run: () => void }) {
  const { by, trains } = aiWho();
  const { name, who } = AI_SOURCES[by];
  return (
    <Sheet label="Let AI sort new mail" className="small" onClose={close}>
      <div className="stack">
        <h2>Let AI sort new mail?</h2>
        <p className="lead">It reads each new message as it arrives, puts your tags on it, and runs the automations you wrote in words.</p>
        <ul className="points">
          <li>The sender, the subject and the first lines of <b>every new message</b> are sent to {name}, by {who}, without you asking each time.</li>
          {trains && <li>{who.split(",")[0]}{TRAINS}</li>}
          <li>It works while Koel is open on one of your devices.</li>
          <li>It can be wrong. It never moves mail to Trash, and it leaves mail from people you write to in your inbox.</li>
        </ul>
        <div className="sheet-foot">
          <Button kind="quiet" onClick={close}>Not now</Button>
          <Button kind="solid" onClick={() => { update((v) => Object.assign(v.settings, { aiSort: true, t: Date.now() })); close(); run(); }}>Turn on</Button>
        </div>
      </div>
    </Sheet>
  );
}

/* The conversation, in short */

const morning = (day: string): Date => new Date(`${day}T09:00:00`);
const dueFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

export function Summary({ t }: { t: Thread }) {
  const s = useStore(summaries, (x) => x.by[summaryKey(t)]);
  if (!s || !aiShown()) return null;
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

/** For the buttons and keys that lead here. */
export const summarizeOpen = (t: Thread): void => withAi(() => void summarize(t));
