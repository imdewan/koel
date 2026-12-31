import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Address, AttachmentInfo, Body } from "../../shared/types.ts";
import { api } from "../lib/api.ts";
import { composeTo } from "../lib/boot.ts";
import { handleKey, moveFocus, openThread, runCommand, setReader } from "../lib/commands.ts";
import { hashSeed } from "../lib/dither.ts";
import { allThreads, bodyNow, isMine, mailbox, type Msg, thread, type Thread } from "../lib/mailbox.ts";
import { compose, openDraft, reply } from "../lib/outbox.ts";
import { prepareHtml } from "../lib/sanitize.ts";
import { session, vault } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { ensureBodies } from "../lib/sync.ts";
import { isDark } from "../lib/theme.ts";
import { go, toast, ui } from "../lib/ui.ts";
import { listing } from "../lib/view.ts";
import { fullDate, shortDate } from "../lib/when.ts";
import { Button, bytes, cx, Dots, Keys, Tile, Tool, useCopy } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { Icon } from "./icons.tsx";
import { bare } from "./List.tsx";

export function ThreadView({ id }: { id: string }) {
  useStore(mailbox, (s) => s.version);
  const t = thread(id);
  // Merged or moved away while open: step back to the list instead of showing nothing.
  useEffect(() => {
    if (!t) ui.set({ open: null });
  }, [t]);
  return t ? <Conversation key={id} t={t} /> : null;
}

function Conversation({ t }: { t: Thread }) {
  const s = useStore(ui, (x) => x);
  const drafts = useStore(compose, (x) => x.drafts);
  const active = useStore(compose, (x) => x.active);
  const list = listing(s).threads;
  const at = list.findIndex((x) => x.id === t.id);
  const scroller = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set(t.msgs.filter((m) => (!m.seen && !m.draft) || m === t.last).map((m) => m.id)));
  const [on, setOn] = useState(t.last.id);
  const count = t.msgs.length;
  const lastId = t.last.id;
  // A reply that arrives while reading opens itself.
  useEffect(() => setOpen((o) => (o.has(lastId) ? o : new Set([...o, lastId]))), [lastId]);

  const flip = useCallback((id: string) => setOpen((o) => {
    const n = new Set(o);
    if (!n.delete(id)) n.add(id);
    return n;
  }), []);
  const mine = Object.values(drafts).find((d) => d.threadId === t.id && d.id === active);

  useEffect(() => {
    const step = (by: number) => {
      const i = t.msgs.findIndex((m) => m.id === on);
      const next = t.msgs[Math.max(0, Math.min(count - 1, i + by))];
      setOn(next.id);
      setOpen((o) => new Set([...o, next.id]));
      requestAnimationFrame(() => document.getElementById(`m-${next.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    setReader({
      next: () => step(1), prev: () => step(-1), toggle: () => flip(on), expandAll: () => setOpen(new Set(t.msgs.map((m) => m.id))), focused: () => (on === t.last.id ? undefined : on),
      scroll: (by) => {
        const el = scroller.current;
        if (!el) return false;
        const room = by > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop > 4 : el.scrollTop > 0;
        if (room) el.scrollBy({ top: by * el.clientHeight * 0.85, behavior: "smooth" });
        return room;
      },
    });
    return () => setReader(null);
  }, [t, on, count, flip]);

  // Land on the first message that is still folded open, not at the top of a long history.
  useLayoutEffect(() => {
    const first = t.msgs.find((m) => open.has(m.id));
    const el = first && document.getElementById(`m-${first.id}`);
    if (el && first !== t.msgs[0] && scroller.current) scroller.current.scrollTop = Math.max(0, el.offsetTop - 120);
  }, []);

  const others = useMemo(() => {
    const map = new Map<string, Address>();
    for (const m of [...t.msgs].reverse()) for (const a of [m.from, ...m.to, ...m.cc]) if (a.email && !isMine(a.email) && !map.has(a.email.toLowerCase())) map.set(a.email.toLowerCase(), a);
    return [...map.values()];
  }, [t]);
  const account = vault().accounts.find((a) => a.id === t.acc);
  const inInbox = t.roles.has("inbox");

  return (
    <section className="reading" aria-label={t.last.subject || "Conversation"}>
      <header className="bar drag">
        <Tool icon="back" label="Back" onClick={() => ui.set({ open: null })} />
        <span className="sep" />
        {inInbox ? <Tool id="done" icon="done" /> : <Tool id="not-done" icon="inbox" />}
        <Tool id="remind" icon="clock" />
        <Tool id="star" icon="star" active={t.starred} />
        <Tool id="read" icon="unread" />
        <Tool id="move" icon="folder" />
        <Tool id="trash" icon="trash" />
        <div className="bar-tools">
          {at >= 0 && <span className="place">{at + 1} of {list.length}</span>}
          <Tool icon="back" label="Newer" disabled={at <= 0} onClick={() => moveFocus(-1)} />
          <Tool icon="next" label="Older" disabled={at < 0 || at >= list.length - 1} onClick={() => moveFocus(1)} />
        </div>
      </header>
      <div className="reading-body">
        <div className="page" ref={scroller}>
          <div className="column">
            <h1 className="title">{bare(t.inbound?.subject || t.msgs[0].subject) || "No subject"}</h1>
            {t.msgs.map((m) => m.draft ? (Object.values(drafts).some((d) => d.sourceId === m.id && d.id === active) ? null : <DraftCard key={m.id} m={m} />) : (
              <Message key={m.id} m={m} open={open.has(m.id)} on={on === m.id && count > 1} flip={flip} focus={setOn} />
            ))}
            {mine ? <Composer key={mine.id} draft={mine} inline /> : (
              <button type="button" className="quick-reply" onClick={() => runCommand("reply-all")}>
                <Icon name={others.length > 1 ? "replyAll" : "reply"} />
                <span>Reply to {others.length === 1 ? others[0].name || others[0].email : others.slice(0, 2).map((a) => a.name.split(" ")[0] || a.email).join(" and ") || "yourself"}{others.length > 2 ? ` and ${others.length - 2} more` : ""}</span>
                <Keys keys="enter" />
              </button>
            )}
          </div>
        </div>
        <Contact people={others} account={account?.email ?? ""} t={t} />
      </div>
    </section>
  );
}

const nameOf = (a: Address) => (isMine(a.email) ? "me" : a.name || a.email);

const Message = memo(function Message({ m, open, on, flip, focus }: { m: Msg; open: boolean; on: boolean; flip: (id: string) => void; focus: (id: string) => void }) {
  const [details, setDetails] = useState(false);
  if (!open) {
    return (
      <button type="button" id={`m-${m.id}`} className={cx("msg folded", on && "on")} onClick={() => { flip(m.id); focus(m.id); }}>
        <Tile seed={hashSeed(m.from.email)} size={22} />
        <b>{nameOf(m.from)}</b>
        <span className="snip">{m.snippet}</span>
        <time>{shortDate(m.date)}</time>
      </button>
    );
  }
  const people = [...m.to, ...m.cc];
  return (
    <article id={`m-${m.id}`} className={cx("msg", on && "on")} onClick={() => focus(m.id)}>
      <header>
        <Tile seed={hashSeed(m.from.email)} size={30} />
        <div className="msg-who">
          <b>{isMine(m.from.email) ? "Me" : m.from.name || m.from.email}</b>
          <button type="button" className="to" aria-expanded={details} onClick={() => setDetails(!details)}>
            to {people.slice(0, 3).map(nameOf).join(", ") || "undisclosed people"}{people.length > 3 ? ` and ${people.length - 3} more` : ""}
            <Icon name="down" size={10} />
          </button>
        </div>
        <div className="msg-tools">
          <Tool icon="reply" label="Reply" onClick={() => reply(m.tid, "reply", m.id)} />
          <Tool icon="forward" label="Forward" onClick={() => reply(m.tid, "forward", m.id)} />
        </div>
        <button type="button" className="when" title={fullDate(m.date)} onClick={() => flip(m.id)}>{shortDate(m.date)}</button>
      </header>
      {details && (
        <dl className="details">
          <dt>From</dt><dd>{m.from.name && `${m.from.name} `}{m.from.email}</dd>
          {m.replyTo?.length ? <><dt>Reply to</dt><dd>{m.replyTo.map((a) => a.email).join(", ")}</dd></> : null}
          <dt>To</dt><dd>{m.to.map((a) => a.email).join(", ") || "Not shown"}</dd>
          {m.cc.length > 0 && <><dt>Cc</dt><dd>{m.cc.map((a) => a.email).join(", ")}</dd></>}
          <dt>Date</dt><dd>{fullDate(m.date)}</dd>
        </dl>
      )}
      <Content m={m} />
    </article>
  );
});

function DraftCard({ m }: { m: Msg }) {
  return (
    <button type="button" id={`m-${m.id}`} className="msg folded draft" onClick={() => void openDraft(m)}>
      <Icon name="draft" />
      <b>Draft</b>
      <span className="snip">{m.snippet || "Nothing written yet"}</span>
      <span className="when">Continue</span>
    </button>
  );
}

function Content({ m }: { m: Msg }) {
  const [body, setBody] = useState<Body | undefined>(() => bodyNow(m.id));
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (body) return;
    let gone = false;
    setError(null);
    const timer = setTimeout(() => setSlow(true), 180);
    ensureBodies([m]).then(() => {
      if (gone) return;
      const b = bodyNow(m.id);
      if (b) setBody(b);
      else setError("This message could not be found on the server. It may have been moved.");
    }).catch((err: Error) => !gone && setError(err.message)).finally(() => clearTimeout(timer));
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [m, body, tries]);
  if (error) return <div className="body-note"><p>{error}</p><Button size="s" onClick={() => setTries((n) => n + 1)}>Try again</Button></div>;
  if (!body) return slow ? <div className="body-wait" role="status" aria-label="Loading message"><i /><i /><i /></div> : <div className="body-gap" />;
  const files = body.attachments.filter((a) => !a.inline);
  return (
    <>
      {body.html ? <Html m={m} body={body} /> : <Plain text={body.text ?? ""} />}
      {files.length > 0 && <div className="files">{files.map((f) => <FileChip key={f.part} m={m} f={f} />)}</div>}
    </>
  );
}

/* Plain text */

const LINK = /(https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?])|([\w.+-]+@[\w-]+\.[\w.-]*\w)/g;
function linkify(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    out.push(text.slice(at, m.index));
    out.push(m[1] ? <a key={m.index} href={m[1]} target="_blank" rel="noopener noreferrer">{m[1]}</a> : <a key={m.index} href={`mailto:${m[2]}`} onClick={(e) => { e.preventDefault(); composeTo(m[2]); }}>{m[2]}</a>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

function Plain({ text }: { text: string }) {
  const [more, setMore] = useState(false);
  const cut = useMemo(() => {
    const lines = text.split("\n");
    const i = lines.findIndex((l, n) => (/^On .{10,120}wrote:$/.test(l.trim()) || /^-{2,}\s*(Original|Forwarded) message/i.test(l.trim()) || (l.startsWith(">") && lines.slice(n).every((x) => !x.trim() || x.startsWith(">")))) && n > 0);
    return i < 0 ? null : { head: lines.slice(0, i).join("\n").trimEnd(), tail: lines.slice(i).join("\n") };
  }, [text]);
  return (
    <div className="plain">
      <p>{linkify(cut ? cut.head : text)}</p>
      {cut && <button type="button" className="more" aria-label={more ? "Hide earlier text" : "Show earlier text"} onClick={() => setMore(!more)}>···</button>}
      {cut && more && <p className="quoted">{linkify(cut.tail)}</p>}
    </div>
  );
}

/* HTML, in a locked room of its own */

const QUOTES = ".gmail_quote, .magpie_quote, .yahoo_quoted, blockquote[type=cite], #appendonsend ~ *, #divRplyFwdMsg, .moz-cite-prefix, .protonmail_quote";

function Html({ m, body }: { m: Msg; body: Body }) {
  const policy = useStore(session, (s) => s.vault.settings.images);
  const [allow, setAllow] = useState(false);
  const [dark, setDark] = useState(isDark());
  useEffect(() => {
    const fn = () => setDark(isDark());
    window.addEventListener("magpie:theme", fn);
    return () => window.removeEventListener("magpie:theme", fn);
  }, []);
  const images = policy === "load" || allow;
  const ready = useMemo(() => prepareHtml(body.html!, { images, dark }), [body.html, images, dark]);
  return (
    <>
      {!images && ready.remoteImages > 0 && <div className="body-note slim"><p>Images are off, so the sender cannot see that you opened this.</p><Button size="s" onClick={() => setAllow(true)}>Show images</Button></div>}
      <Frame m={m} html={ready.html} framed={ready.styled && dark} parts={body.attachments} />
      {ready.trackers > 0 && <p className="tracker"><Icon name="shield" size={12} />{ready.trackers === 1 ? "1 tracker blocked" : `${ready.trackers} trackers blocked`}</p>}
    </>
  );
}

const heights = new Map<string, number>();

function Frame({ m, html, framed, parts }: { m: Msg; html: string; framed: boolean; parts: AttachmentInfo[] }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(heights.get(m.id) ?? 0);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = ref.current!;
    let watch: ResizeObserver | undefined;
    const urls: string[] = [];
    let done = false;
    const setUp = () => {
      const doc = frame.contentDocument;
      if (!doc?.body || done || doc.URL === "about:blank") return;
      done = true;
      const fit = () => {
        const el = doc.documentElement;
        const wide = doc.body.scrollWidth;
        // Newsletters built for a desktop shrink to fit instead of scrolling sideways.
        if (wide > el.clientWidth + 2 && !doc.body.style.zoom) doc.body.style.zoom = String(Math.max(0.4, el.clientWidth / wide));
        const h = Math.ceil(doc.body.getBoundingClientRect().height * 1);
        if (h && Math.abs(h - (heights.get(m.id) ?? 0)) > 1) heights.set(m.id, h);
        setHeight(h);
      };
      const quote = [...doc.querySelectorAll<HTMLElement>(QUOTES)].find((q) => !q.parentElement?.closest(QUOTES));
      if (quote && (doc.body.textContent ?? "").trim().length > (quote.textContent ?? "").trim().length + 1) {
        const dots = doc.createElement("button");
        dots.setAttribute("data-more", "");
        dots.setAttribute("aria-label", "Show earlier text");
        dots.textContent = "···";
        quote.before(dots);
        quote.style.display = "none";
        dots.addEventListener("click", () => {
          const hidden = quote.style.display === "none";
          quote.style.display = hidden ? "" : "none";
          dots.setAttribute("aria-label", hidden ? "Hide earlier text" : "Show earlier text");
          fit();
        });
      }
      fit();
      watch = new ResizeObserver(fit);
      watch.observe(doc.body);
      doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit));
      // Shortcuts keep working after a click inside the message.
      doc.addEventListener("keydown", (e) => handleKey(e));
      doc.addEventListener("click", (e) => {
        const a = (e.target as Element).closest?.("a[href^='mailto:']") as HTMLAnchorElement | null;
        if (!a) return;
        e.preventDefault();
        composeTo(a.href);
      });
      setShown(true);
      const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
      const account = vault().accounts.find((a) => a.id === m.acc);
      if (path && uid && account) {
        for (const img of doc.querySelectorAll<HTMLImageElement>("img[data-cid]")) {
          const part = parts.find((p) => p.cid === img.dataset.cid);
          if (!part) continue;
          void api.mail.part(account, path, uid, part.part).then((blob) => {
            const url = URL.createObjectURL(blob);
            urls.push(url);
            img.src = url;
          }).catch(() => {});
        }
      }
    };
    frame.addEventListener("load", setUp);
    // The text is usually ready well before the last image, so show it then.
    const early = setInterval(() => {
      if (frame.contentDocument?.readyState !== "loading") setUp();
      if (done) clearInterval(early);
    }, 8);
    return () => {
      clearInterval(early);
      watch?.disconnect();
      frame.removeEventListener("load", setUp);
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [html, m, parts]);
  return <iframe ref={ref} className={cx("frame", framed && "framed", shown && "shown")} title={`Message from ${m.from.name || m.from.email}`} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={html} style={{ height }} />;
}

/* Attachments */

const SAFE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/;

function FileChip({ m, f }: { m: Msg; f: AttachmentInfo }) {
  const [busy, setBusy] = useState(false);
  const get = async (): Promise<Blob | null> => {
    const [path, uid] = Object.entries(m.at).find(([, u]) => u) ?? [];
    const account = vault().accounts.find((a) => a.id === m.acc);
    if (!path || !uid || !account) return null;
    setBusy(true);
    try {
      return await api.mail.part(account, path, uid, f.part);
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const blob = await get();
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };
  const view = async () => {
    // Only kinds that cannot carry a script open here. Everything else is saved.
    if (!SAFE.test(f.type)) return save();
    const tab = window.magpie ? null : window.open("", "_blank");
    const blob = await get();
    if (!blob) return tab?.close();
    const url = URL.createObjectURL(new Blob([blob], { type: f.type }));
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  };
  return (
    <span className="file">
      <button type="button" onClick={() => void view()} disabled={busy}>
        <Icon name="attach" size={14} />
        <span>{f.name}</span>
        <small>{bytes(f.size)}</small>
        {busy && <Dots />}
      </button>
      <Tool icon="download" label="Save" tip="above" onClick={() => void save()} />
    </span>
  );
}

/* Who this is */

function Contact({ people, account, t }: { people: Address[]; account: string; t: Thread }) {
  const p = people[0];
  const version = useStore(mailbox, (s) => s.version);
  const [copied, copy] = useCopy();
  const recent = useMemo(() => {
    if (!p) return [];
    const email = p.email.toLowerCase();
    const out: Thread[] = [];
    for (const x of allThreads()) if (x.id !== t.id && !x.roles.has("trash") && x.msgs.some((m) => m.from.email.toLowerCase() === email)) out.push(x);
    return out.sort((a, b) => b.date - a.date).slice(0, 5);
  }, [p?.email, t.id, version]);
  if (!p) return <aside className="contact" />;
  return (
    <aside className="contact" aria-label={`About ${p.name || p.email}`}>
      <Tile seed={hashSeed(p.email)} size={48} />
      <h2>{p.name || p.email.split("@")[0]}</h2>
      <button type="button" className="address" onClick={() => copy(p.email)} title="Copy address">{copied ? "Copied" : p.email}</button>
      {people.length > 1 && <p className="also">With {people.slice(1, 4).map((a) => a.name || a.email).join(", ")}{people.length > 4 ? ` and ${people.length - 4} more` : ""}</p>}
      {recent.length > 0 && (
        <>
          <h3>Recent</h3>
          {recent.map((x) => <button key={x.id} type="button" className="recent" onClick={() => openThread(x.id)}><span>{bare(x.last.subject) || "No subject"}</span><time>{shortDate(x.date)}</time></button>)}
        </>
      )}
      <div className="contact-tools">
        <button type="button" className="link" onClick={() => go({ kind: "search", text: `from:${p.email}` })}>All mail from them</button>
        {t.cat !== "important" && t.inbound && <button type="button" className="link" onClick={() => runCommand("sort-important")}>Always show as Important</button>}
        {t.msgs.some((m) => m.unsub) && <button type="button" className="link" onClick={() => runCommand("unsubscribe")}>Unsubscribe</button>}
      </div>
      <p className="via">In {account}</p>
    </aside>
  );
}

