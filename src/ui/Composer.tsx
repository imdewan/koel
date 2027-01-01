import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Account, Address } from "../../shared/types.ts";
import { combo } from "../lib/commands.ts";
import { showFiles } from "../lib/files.ts";
import { people, thread } from "../lib/mailbox.ts";
import { addFiles, closeDraft, compose, discardDraft, type Draft, htmlToPlain, patchDraft, send } from "../lib/outbox.ts";
import { cleanCompose, cleanFragment, withoutRemoteImages } from "../lib/sanitize.ts";
import { session } from "../lib/session.ts";
import { useStore } from "../lib/store.ts";
import { markDone } from "../lib/actions.ts";
import { aiShown, withAi } from "../lib/ai.ts";
import { act, editor } from "../lib/commands.ts";
import { ui } from "../lib/ui.ts";
import { shortDate } from "../lib/when.ts";
import { Button, bytes, cx, Face, Tool } from "./bits.tsx";
import { ProfileFace } from "./Look.tsx";
import { Icon } from "./icons.tsx";
import { WriteBar } from "./Assist.tsx";

export function ComposeSheet() {
  const draft = useStore(compose, (s) => (s.active ? s.drafts[s.active] : undefined));
  const open = useStore(ui, (s) => s.open);
  // Replies are written inside their conversation. Everything else gets the sheet.
  const at = draft?.threadId ? thread(draft.threadId) : undefined;
  if (!draft || (at && open && at === thread(open))) return null;
  return (
    <div className="compose-scrim" onMouseDown={(e) => e.target === e.currentTarget && closeDraft(draft.id)}>
      <Composer key={draft.id} draft={draft} />
    </div>
  );
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function Composer({ draft: d, inline }: { draft: Draft; inline?: boolean }) {
  const accounts = useStore(session, (s) => s.vault.accounts);
  const profiles = useStore(session, (s) => s.vault.profiles);
  const sender = (a: Account) => <option key={a.id} value={a.id}>{a.name ? `${a.name}, ${a.email}` : a.email}</option>;
  const [header, setHeader] = useState(!inline);
  const [ccOpen, setCcOpen] = useState(d.cc.length > 0 || d.bcc.length > 0);
  const [quote, setQuote] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  // Adding the file, the subject or the address answers what was asked.
  useEffect(() => setWarn(null), [d.files, d.to, d.cc, d.bcc, d.subject]);
  const [assist, setAssist] = useState(false);
  const [drop, setDrop] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const account = accounts.find((a) => a.id === d.accountId);

  useLayoutEffect(() => {
    body.current!.innerHTML = cleanCompose(d.html);
    if (inline || d.to.length) {
      body.current!.focus({ preventScroll: true });
      const sel = getSelection();
      sel?.collapse(body.current!, 0);
    } else box.current!.querySelector<HTMLInputElement>(".to-field input")?.focus();
    if (inline) requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, []);

  const wrote = () => {
    patchDraft(d.id, { html: body.current!.innerHTML });
    if (warn) setWarn(null);
  };
  const now = () => compose.get().drafts[d.id];

  useEffect(() => {
    editor.insert = (html) => {
      body.current!.focus();
      document.execCommand("insertHTML", false, cleanCompose(html));
      wrote();
    };
    editor.assist = () => withAi(() => setAssist(true));
    return () => {
      editor.insert = editor.assist = null;
    };
  });

  const check = (sure: boolean): Draft | null => {
    const x = now();
    if (!x) return null;
    const all = [...x.to, ...x.cc, ...x.bcc];
    if (!all.length) {
      setHeader(true);
      setWarn("Add someone to send this to.");
      setTimeout(() => box.current?.querySelector<HTMLInputElement>(".to-field input")?.focus());
      return null;
    }
    const bad = all.find((a) => !EMAIL.test(a.email));
    if (bad) {
      setHeader(true);
      setWarn(`"${bad.email}" is not a complete address.`);
      return null;
    }
    if (!sure) {
      const text = htmlToPlain(x.html);
      if (!x.files.length && x.mode !== "forward" && /\b(attached|attachment|i.ve attached|enclosed)\b/i.test(text)) {
        setWarn("You mention an attachment, but nothing is attached. Send again to send it anyway.");
        return null;
      }
      if (!x.subject.trim() && x.mode === "new") {
        setWarn("There is no subject. Send again to send it anyway.");
        return null;
      }
    }
    return x;
  };
  const go = (done: boolean) => {
    const x = check(!!warn && /anyway/.test(warn));
    if (!x) return;
    const thread = x.threadId;
    send(x);
    if (done && thread) act(markDone, [thread]);
  };
  const later = () => check(true) && ui.set({ overlay: { kind: "send-later" } });

  const format = (name: string, value?: string) => {
    body.current!.focus();
    document.execCommand(name, false, value);
    wrote();
  };
  const link = () => {
    const sel = getSelection()?.toString() ?? "";
    void navigator.clipboard?.readText?.().catch(() => "").then((clip) => {
      const url = /^https?:\/\/\S+$/.test(clip?.trim() ?? "") ? clip.trim() : /^https?:\/\/\S+$|^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(sel.trim()) ? (sel.startsWith("http") ? sel.trim() : `https://${sel.trim()}`) : null;
      if (url) format(sel ? "createLink" : "insertHTML", sel ? url : `<a href="${url.replace(/"/g, "&quot;")}">${url.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>`);
      else setWarn("Copy a link first, then press this to add it.");
    });
  };
  /** Someone introduced us: thank them, and take them off the thread. */
  const introduced = () => {
    const x = now();
    if (!x || !x.cc.length) return;
    patchDraft(d.id, { to: x.cc, cc: [], bcc: [...x.bcc, ...x.to] });
    setHeader(true);
    setCcOpen(true);
  };
  const field = (name: string) => {
    setHeader(true);
    if (name === "cc" || name === "bcc") setCcOpen(true);
    setTimeout(() => box.current?.querySelector<HTMLElement>(`.${name}-field input, .${name}-field select`)?.focus());
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const keys: Record<string, () => void> = {
      "mod+enter": () => go(false), "mod+shift+enter": () => go(true), "mod+shift+l": later, "mod+shift+h": () => ui.set({ overlay: { kind: "remind-reply" } }), "mod+;": () => ui.set({ overlay: { kind: "snippets" } }), "mod+j": () => aiShown() && editor.assist?.(), "mod+shift+a": () => files.current?.click(),
      "mod+shift+,": () => discardDraft(d.id), "mod+shift+<": () => discardDraft(d.id), "mod+shift+i": introduced, "mod+shift+o": () => field("to"), "mod+shift+c": () => field("cc"), "mod+shift+b": () => field("bcc"), "mod+shift+f": () => field("from"), "mod+shift+s": () => field("subject"),
      "mod+shift+m": () => body.current?.focus(), "mod+shift+7": () => format("insertOrderedList"), "mod+shift+8": () => format("insertUnorderedList"), "mod+shift+9": () => format("formatBlock", "blockquote"), escape: () => closeDraft(d.id),
    };
    const run = keys[combo(e.nativeEvent)];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };

  const paste = (e: React.ClipboardEvent) => {
    const got = [...e.clipboardData.files];
    if (got.length) {
      e.preventDefault();
      return void addFiles(d.id, got);
    }
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    if (/^https?:\/\/\S+$/.test(text.trim()) && getSelection()?.toString()) {
      e.preventDefault();
      return format("createLink", text.trim());
    }
    if (html) {
      e.preventDefault();
      document.execCommand("insertHTML", false, cleanCompose(cleanFragment(html)));
      wrote();
    }
  };

  const names = [...d.to, ...d.cc].map((a) => a.name.split(" ")[0] || a.email).join(", ");
  return (
    <div
      ref={box} className={cx("composer", inline && "inline", drop && "drop")} role={inline ? undefined : "dialog"} aria-label={d.mode === "new" ? "New message" : "Reply"} onKeyDown={onKey}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrop(true); } }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(false)}
      onDrop={(e) => { setDrop(false); if (e.dataTransfer.files.length) { e.preventDefault(); void addFiles(d.id, [...e.dataTransfer.files]); } }}
    >
      {!inline && (
        <div className="composer-top">
          <b>{d.mode === "forward" ? "Forward" : d.mode === "new" ? "New message" : "Reply"}</b>
          <Tool icon="close" label="Close and keep draft" onClick={() => closeDraft(d.id)} />
        </div>
      )}
      {header ? (
        <div className="fields">
          {(accounts.length > 1 || !inline) && (
            <div className="line from-field">
              <span className="line-name">From</span>
              <select value={d.accountId} aria-label="Send from" onChange={(e) => patchDraft(d.id, { accountId: e.target.value })}>
                {profiles.length > 1 ? profiles.map((p) => <optgroup key={p.id} label={p.name}>{accounts.filter((a) => a.profileId === p.id).map(sender)}</optgroup>) : accounts.map(sender)}
              </select>
              <span className="from-shown">{profiles.length > 1 ? <ProfileFace of={profiles.find((p) => p.id === account?.profileId)} size={14} /> : account && <Face email={account.email} size={14} />}{account?.email}<Icon name="down" size={10} /></span>
            </div>
          )}
          <Recipients name="To" value={d.to} onChange={(to) => patchDraft(d.id, { to })} after={!ccOpen && <button type="button" className="link" tabIndex={-1} onClick={() => field("cc")}>Cc and Bcc</button>} />
          {ccOpen && <Recipients name="Cc" value={d.cc} onChange={(cc) => patchDraft(d.id, { cc })} />}
          {ccOpen && <Recipients name="Bcc" value={d.bcc} onChange={(bcc) => patchDraft(d.id, { bcc })} />}
          <div className="line subject-field">
            <input value={d.subject} placeholder="Subject" aria-label="Subject" onChange={(e) => patchDraft(d.id, { subject: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); body.current?.focus(); } }} />
          </div>
        </div>
      ) : (
        <button type="button" className="to-summary" onClick={() => field("to")}>
          <Icon name={d.mode === "reply" ? "reply" : "replyAll"} size={14} />
          <span>To {names}</span>
          <Icon name="down" size={10} />
        </button>
      )}
      <div ref={body} className="write" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message" data-placeholder="Write your message" onInput={wrote} onPaste={paste} spellCheck />
      {d.quote && (
        <div className="quote">
          <button type="button" className="more" aria-label={quote ? "Hide earlier message" : "Show earlier message"} onClick={() => setQuote(!quote)}>···</button>
          {quote && <QuotePreview html={d.quote} />}
        </div>
      )}
      {d.files.length > 0 && (
        <div className="files">
          {d.files.map((f) => (
            <span className="file" key={f.id}>
              <button type="button" className="file-name" onClick={() => showFiles(d.files.map((x) => ({ key: `draft/${x.id}`, name: x.name, type: x.type, size: x.size, load: async () => new Blob([Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0))]) })), d.files.indexOf(f))}><Icon name="attach" size={14} /><span>{f.name}</span><small>{bytes(f.size)}</small></button>
              <Tool icon="close" label="Remove" tip="above" onClick={() => patchDraft(d.id, { files: d.files.filter((x) => x.id !== f.id) })} />
            </span>
          ))}
        </div>
      )}
      {warn && <p className="warn-line" role="alert">{warn}</p>}
      {assist && <WriteBar draft={() => now() ?? d} read={() => body.current!.innerHTML} show={(html) => { body.current!.innerHTML = cleanCompose(html); wrote(); }} onClose={() => { setAssist(false); body.current?.focus(); }} />}
      <div className="composer-foot">
        <Button kind="solid" onClick={() => go(false)} keys="mod+enter">Send</Button>
        <Tool icon="later" label="Send later" tip="above" onClick={later} />
        <button type="button" className={cx("tool above", !!d.remindAt && "on wide")} aria-label="Remind me if nobody replies" onClick={() => ui.set({ overlay: { kind: "remind-reply" } })}>
          <Icon name="clock" />{d.remindAt && <span className="tool-text">{shortDate(d.remindAt)}</span>}<span className="tip" aria-hidden="true">Remind me if nobody replies</span>
        </button>
        <span className="sep" />
        <Tool icon="attach" label="Attach files" tip="above" onClick={() => files.current?.click()} />
        {aiShown() && <Tool icon="assist" label="Write with AI" tip="above" active={assist} onClick={() => (assist ? setAssist(false) : editor.assist?.())} />}
        <Tool icon="snippet" label="Insert a snippet" tip="above" onClick={() => ui.set({ overlay: { kind: "snippets" } })} />
        <span className="formats">
          <Tool icon="bold" label="Bold" tip="above" onClick={() => format("bold")} />
          <Tool icon="list" label="Bulleted list" tip="above" onClick={() => format("insertUnorderedList")} />
          <Tool icon="link" label="Add the copied link" tip="above" onClick={link} />
        </span>
        <span className="grow" />
        <Tool icon="trash" label="Discard draft" tip="above" onClick={() => discardDraft(d.id)} />
      </div>
      <input ref={files} type="file" multiple hidden onChange={(e) => { void addFiles(d.id, [...(e.target.files ?? [])]); e.target.value = ""; }} />
    </div>
  );
}

function QuotePreview({ html }: { html: string }) {
  // Opening this must not tell the sender anything that reading the message did not.
  const images = useStore(session, (s) => s.vault.settings.images) === "load";
  const clean = useMemo(() => (images ? cleanCompose(html) : withoutRemoteImages(cleanCompose(html))), [html, images]);
  return <div className="quoted" dangerouslySetInnerHTML={{ __html: clean }} />;
}

/** Split "Maya <maya@x.com>, theo@x.com" into people. */
function parsePeople(text: string): Address[] {
  return text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(s);
    return m ? { name: m[1].replace(/^"|"$/g, ""), email: m[2].trim() } : { name: "", email: s };
  });
}

function Recipients({ name, value, onChange, after }: { name: "To" | "Cc" | "Bcc"; value: Address[]; onChange: (v: Address[]) => void; after?: React.ReactNode }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const taken = new Set(value.map((a) => a.email.toLowerCase()));
  const q = text.trim().toLowerCase();
  const found = useMemo(() => {
    if (!q) return [];
    const list = people();
    const starts = (s: string) => s.split(/[\s@._-]+/).some((w) => w.startsWith(q)) || s.startsWith(q);
    return [...list.filter((p) => starts(p.name.toLowerCase()) || starts(p.email)), ...list.filter((p) => !starts(p.name.toLowerCase()) && !starts(p.email) && `${p.name} ${p.email}`.toLowerCase().includes(q))].filter((p) => !taken.has(p.email)).slice(0, 6);
  }, [q, value]);
  const add = (list: Address[]) => {
    const fresh = list.filter((a) => !taken.has(a.email.toLowerCase()));
    if (fresh.length) onChange([...value, ...fresh]);
    setText("");
    setAt(0);
  };
  const open = focused && found.length > 0;
  return (
    <div className={cx("line", `${name.toLowerCase()}-field`)} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
      <span className="line-name">{name}</span>
      <div className="people">
        {value.map((a) => (
          <span key={a.email} data-menu="person" data-id={a.email} data-name={a.name} className={cx("person", !EMAIL.test(a.email) && "wrong")} title={a.email}>
            {a.name || a.email}
            <button type="button" aria-label={`Remove ${a.name || a.email}`} tabIndex={-1} onClick={() => onChange(value.filter((x) => x !== a))}><Icon name="close" size={10} /></button>
          </span>
        ))}
        <input
          ref={input} value={text} aria-label={name} role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" autoCapitalize="off" spellCheck={false}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); if (text.trim()) add(parsePeople(text)); }}
          onChange={(e) => { const t = e.target.value; if (/[,;]\s*$/.test(t)) return add(parsePeople(t)); setText(t); setAt(0); }}
          onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[,;\n<]/.test(t) || EMAIL.test(t.trim())) { e.preventDefault(); add(parsePeople(t)); } }}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey) {
              // Sending straight from this field: whoever is typed here counts too.
              if (e.key === "Enter" && text.trim()) add(parsePeople(text));
              return;
            }
            if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setAt((at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length); }
            else if ((e.key === "Enter" || e.key === "Tab" || e.key === "," || e.key === ";") && text.trim()) { if (e.key !== "Tab") e.preventDefault(); add(open ? [{ name: found[at].name, email: found[at].email }] : parsePeople(text)); }
            else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
            else if (e.key === "Escape" && open) { e.stopPropagation(); setText(""); }
          }}
        />
      </div>
      {after}
      {open && (
        <ul className="suggest" role="listbox">
          {found.map((p, i) => (
            <li key={p.email} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); add([{ name: p.name, email: p.email }]); }}>
              <Face email={p.email} size={18} look={false} /><b>{p.name || p.email.split("@")[0]}</b><span>{p.email}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
