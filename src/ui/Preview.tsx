import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { canOpen, type Kind, kindOf, openOutside, save, type Shown, typeOf } from "../lib/files.ts";
import { type Block, readSheets, readSlides, readTable, readWord, type Sheet as SheetData, type Slide } from "../lib/office.ts";
import type { Pdf, PdfPage } from "../lib/pdf.ts";
import { ui } from "../lib/ui.ts";
import { Button, bytes, cx, Dots, PasswordField, Tool } from "./bits.tsx";
import { Icon } from "./icons.tsx";

const WHAT: Record<Kind, string> = { image: "Picture", pdf: "PDF", text: "Text", table: "Table", word: "Word document", sheet: "Spreadsheet", slides: "Slides", audio: "Sound", video: "Video" };
const ROUGH = "Text, tables and pictures, without the exact layout. Download the file to see it as it was made.";

/** Attachments open here, over the mail. Nothing in a file runs: it is drawn, or read as plain data. */
export function Preview({ files, at }: { files: Shown[]; at: number }) {
  const f = files[at];
  const kind = kindOf(f);
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const go = (step: number) => { const next = at + step; if (next >= 0 && next < files.length) ui.set({ overlay: { kind: "files", files, at: next } }); };
  const close = () => ui.set({ overlay: null });
  const size = (by: number) => setZoom((z) => Math.min(4, Math.max(0.5, Math.round((z + by) * 4) / 4)));
  useEffect(() => setZoom(1), [f.key]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  const zooms = kind === "pdf" || kind === "image";
  return (
    <div
      className="preview" role="dialog" aria-modal="true" aria-label={f.name} tabIndex={-1} ref={box}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input, video, audio") || e.metaKey || e.ctrlKey || e.altKey) return;
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (step) { e.preventDefault(); go(step); } else if (zooms && (e.key === "+" || e.key === "=")) size(0.25);
        else if (zooms && e.key === "-") size(-0.25);
        else if (e.key === "Tab") {
          const all = [...box.current!.querySelectorAll<HTMLElement>("button:not([disabled]), input, audio, video, [tabindex='0']")].filter((x) => x.offsetParent);
          const edge = e.shiftKey ? all[0] : all.at(-1);
          if (document.activeElement === edge || document.activeElement === box.current) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
        }
      }}
    >
      <header className="bar drag">
        <span className="preview-name"><b>{f.name}</b><small>{kind ? WHAT[kind] : "File"}, {bytes(f.size)}{files.length > 1 ? `, ${at + 1} of ${files.length}` : ""}</small></span>
        <span className="bar-tools">
          {zooms && <><button type="button" className="tool sign" aria-label="Smaller" disabled={zoom <= 0.5} onClick={() => size(-0.25)}>−</button><span className="zoom" aria-live="polite">{Math.round(zoom * 100)}%</span><button type="button" className="tool sign" aria-label="Larger" disabled={zoom >= 4} onClick={() => size(0.25)}>+</button></>}
          {files.length > 1 && <><Tool icon="back" label="Previous file" disabled={at === 0} onClick={() => go(-1)} /><Tool icon="next" label="Next file" disabled={at === files.length - 1} onClick={() => go(1)} /></>}
          {canOpen(f) && <Tool icon="outside" label={window.koel ? "Open in its own app" : "Open in a new tab"} onClick={() => void openOutside(f)} />}
          <Button size="s" icon="download" onClick={() => void save(f)}><span className="word">Download</span></Button>
          <button type="button" className="tool close" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </span>
      </header>
      <div className={cx("preview-body", kind && `is-${kind}`)} key={f.key} onMouseDown={(e) => e.target === e.currentTarget && close()}><Body f={f} kind={kind} zoom={zoom} /></div>
    </div>
  );
}

const Say = ({ title, children }: { title: string; children?: React.ReactNode }) => <div className="preview-say"><Icon name="attach" size={22} /><h2>{title}</h2>{children}</div>;

type Ready =
  | { as: "url"; url: string } | { as: "text"; text: string; cut: boolean } | { as: "pdf"; pdf: Pdf }
  | { as: "word"; blocks: Block[] } | { as: "sheets"; sheets: SheetData[] } | { as: "slides"; slides: Slide[] };
const LONGEST = 400_000;

function Body({ f, kind, zoom }: { f: Shown; kind: Kind | null; zoom: number }) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ wrong: boolean; answer: (p: string) => void } | null>(null);
  const [tries, again] = useState(0);
  useEffect(() => {
    if (!kind) return;
    let on = true;
    const undo: (() => void)[] = [];
    setReady(null);
    setError(null);
    (async (): Promise<Ready> => {
      const blob = await f.load();
      switch (kind) {
        case "image": case "audio": case "video": {
          const url = URL.createObjectURL(new Blob([blob], { type: typeOf(f, kind) }));
          undo.push(() => URL.revokeObjectURL(url));
          return { as: "url", url };
        }
        case "pdf": {
          const { openPdf } = await import("../lib/pdf.ts");
          if (!on) throw new Error();
          const job = openPdf(await blob.arrayBuffer(), (wrong) => new Promise((answer) => on && setAsking({ wrong, answer: (p) => { setAsking(null); answer(p); } })));
          undo.push(job.close);
          return { as: "pdf", pdf: await job.pdf };
        }
        case "word": return { as: "word", blocks: await readWord(await blob.arrayBuffer()) };
        case "sheet": return { as: "sheets", sheets: await readSheets(await blob.arrayBuffer()) };
        case "slides": return { as: "slides", slides: await readSlides(await blob.arrayBuffer()) };
        case "table": return { as: "sheets", sheets: [readTable(await blob.text())] };
        default: return { as: "text", text: await blob.slice(0, LONGEST).text(), cut: blob.size > LONGEST };
      }
    })().then((r) => on && setReady(r), (err: Error) => on && setError(/^Invalid PDF|Missing PDF/i.test(err.message) ? "This file is damaged, or not what its name says." : err.message || "This file could not be read."));
    return () => { on = false; undo.forEach((fn) => fn()); };
  }, [f.key, kind, tries]);

  if (!kind) return <Say title="Koel cannot show this kind of file"><p>Download it to open it on your {window.koel ? "computer" : "device"}. Only do that if you know who sent it.</p><Button kind="solid" icon="download" onClick={() => void save(f)}>Download</Button></Say>;
  if (error) return <Say title="No preview of this file"><p>{error}</p><div className="sheet-foot"><Button onClick={() => again(tries + 1)}>Try again</Button><Button kind="solid" icon="download" onClick={() => void save(f)}>Download</Button></div></Say>;
  if (asking) return <Locked key={String(asking.wrong)} wrong={asking.wrong} answer={asking.answer} />;
  if (!ready) return <div className="preview-wait"><Dots /></div>;
  switch (ready.as) {
    case "url":
      if (kind === "video") return <video src={ready.url} controls onError={() => setError("This browser cannot play it.")} />;
      if (kind === "audio") return <audio src={ready.url} controls onError={() => setError("This browser cannot play it.")} />;
      return <img src={ready.url} alt={f.name} className={cx(zoom !== 1 && "zoomed")} style={zoom !== 1 ? { width: `${zoom * 100}%` } : undefined} onError={() => setError("This picture is damaged, or of a kind this browser cannot show.")} />;
    case "pdf": return <Pages pdf={ready.pdf} zoom={zoom} />;
    case "text": return <pre className="paper">{ready.text}{ready.cut && "\n\nThe rest is not shown. Download the file to read all of it."}</pre>;
    case "word": return <><p className="preview-note">{ROUGH}</p><article className="paper word"><Blocks blocks={ready.blocks} /></article></>;
    case "sheets": return <Sheets sheets={ready.sheets} />;
    case "slides": return <><p className="preview-note">{ROUGH}</p>{ready.slides.map((s, i) => <section key={i} className="paper slide"><small>{i + 1}</small>{s.title && <h2>{s.title}</h2>}{s.lines.map((l, j) => <p key={j} style={{ paddingLeft: l.depth * 20 }}>{l.text}</p>)}{s.images.length > 0 && <div className="slide-images">{s.images.map((b, j) => <Picture key={j} blob={b} />)}</div>}</section>)}</>;
  }
}

function Locked({ wrong, answer }: { wrong: boolean; answer: (p: string) => void }) {
  const [pass, setPass] = useState("");
  return (
    <form noValidate className="preview-say" onSubmit={(e) => { e.preventDefault(); if (pass) answer(pass); }}>
      <Icon name="lock" size={22} /><h2>This PDF has a password</h2>
      <p>Whoever sent it set one. Koel uses it once, to open the file here.</p>
      <PasswordField label="Password of the file" value={pass} onChange={setPass} autoComplete="off" autoFocus error={wrong && !pass ? "That was not it. Try again." : null} />
      <Button kind="solid" type="submit">Open</Button>
    </form>
  );
}

/* PDF: a page is drawn when it comes near the screen, and let go when it is far away. */

function Pages({ pdf, zoom }: { pdf: Pdf; zoom: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [shape, setShape] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const fit = () => setRoom(Math.min(box.current!.clientWidth, 920));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let on = true;
    void pdf.getPage(1).then((p) => { const v = p.getViewport({ scale: 1 }); if (on) setShape({ w: v.width, h: v.height }); });
    return () => { on = false; };
  }, [pdf]);
  return <div className="pages" ref={box}>{shape && room > 0 && Array.from({ length: pdf.numPages }, (_, i) => <Page key={i} pdf={pdf} n={i + 1} width={room * zoom} guess={shape} />)}</div>;
}

function Page({ pdf, n, width, guess }: { pdf: Pdf; n: number; width: number; guess: { w: number; h: number } }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(n <= 2);
  const [page, setPage] = useState<PdfPage | null>(null);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: box.current!.closest(".preview-body"), rootMargin: "120% 0px" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near || page) return;
    let on = true;
    void pdf.getPage(n).then((p) => on && setPage(p), () => {});
    return () => { on = false; };
  }, [near, page]);
  const own = page?.getViewport({ scale: 1 });
  const w = own?.width ?? guess.w, h = own?.height ?? guess.h;
  const scale = width / w;
  useEffect(() => {
    if (!near || !page) return;
    const host = box.current!;
    const canvas = document.createElement("canvas");
    const text = document.createElement("div");
    text.className = "textLayer";
    const viewport = page.getViewport({ scale });
    // Sharp on dense screens, without asking for a picture larger than browsers can hold.
    const dense = Math.min(devicePixelRatio || 1, 2, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
    canvas.width = Math.floor(viewport.width * dense);
    canvas.height = Math.floor(viewport.height * dense);
    const job = page.render({ canvas, viewport, transform: dense === 1 ? undefined : [dense, 0, 0, dense, 0, 0] });
    let layer: { cancel(): void } | null = null;
    let on = true;
    job.promise.then(async () => {
      if (!on) return;
      host.replaceChildren(canvas, text);
      const { TextLayer } = await import("../lib/pdf.ts");
      if (!on) return;
      const l = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      layer = l;
      await l.render();
    }).catch(() => {});
    return () => { on = false; job.cancel(); layer?.cancel(); };
  }, [near, page, scale]);
  useEffect(() => { if (!near) box.current!.replaceChildren(); }, [near]);
  return <div className="pdf-page" ref={box} role="img" aria-label={`Page ${n}`} style={{ width, height: h * scale, "--total-scale-factor": scale } as CSSProperties} />;
}

/* Word */

function Picture({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url ? <img src={url} alt="" /> : null;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((b, i) => {
    if (b.kind === "image") return <Picture key={i} blob={b.blob} />;
    if (b.kind === "table") return <div key={i} className="grid"><table><tbody>{b.rows.map((r, y) => <tr key={y}>{r.map((c, x) => <td key={x} colSpan={c.span > 1 ? c.span : undefined}><Blocks blocks={c.blocks} /></td>)}</tr>)}</tbody></table></div>;
    const text = b.runs.map((r, j) => <span key={j} style={{ fontWeight: r.bold ? 600 : undefined, fontStyle: r.italic ? "italic" : undefined, textDecoration: [r.under && "underline", r.strike && "line-through"].filter(Boolean).join(" ") || undefined }}>{r.text}</span>);
    const Tag = (b.level > 0 && !b.list ? `h${Math.min(b.level, 4)}` : "p") as "p";
    return <Tag key={i} style={{ textAlign: b.align, paddingLeft: b.list ? 24 + b.list.depth * 24 : undefined }}>{b.list && <i className="mark">{b.list.mark}</i>}{text}</Tag>;
  });
}

/* Sheets */

const letters = (n: number): string => (n < 26 ? "" : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
const number = /^[-+(]?[$€£¥₹]?[\d.,\s]+%?\)?$/;

function Sheets({ sheets }: { sheets: SheetData[] }) {
  const [at, setAt] = useState(0);
  const s = sheets[at];
  if (!s) return <Say title="This file has no sheets" />;
  const wide = Math.max(1, ...s.rows.map((r) => r.length));
  return (
    <div className="sheets">
      {sheets.length > 1 && <div className="sheet-tabs" role="tablist" aria-label="Sheets">{sheets.map((x, i) => <button key={i} type="button" role="tab" aria-selected={i === at} className={cx("chip", i === at && "on")} onClick={() => setAt(i)}>{x.name}</button>)}</div>}
      <div className="grid cells" tabIndex={0} role="region" aria-label={s.name || "Table"}>
        <table>
          <thead><tr><th />{Array.from({ length: wide }, (_, x) => <th key={x}>{letters(x)}</th>)}</tr></thead>
          <tbody>{s.rows.map((r, y) => <tr key={y}><th>{y + 1}</th>{Array.from({ length: wide }, (_, x) => <td key={x} className={r[x] && number.test(r[x]) ? "num" : undefined}>{r[x]}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!s.rows.length && <p className="preview-note">This sheet is empty.</p>}
      {s.cut && <p className="preview-note">The rest is not shown. Download the file to see all of it.</p>}
    </div>
  );
}
