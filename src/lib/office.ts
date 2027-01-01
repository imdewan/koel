/**
 * Reads what is in a Word, Excel or PowerPoint file, without running or fetching anything. These files are
 * zipped XML. What comes out is plain data that the preview draws itself, so nothing in a file can become a page.
 */

const MOST = 64 * 1024 * 1024;

export type Zip = { names: string[]; bytes(name: string): Promise<Uint8Array<ArrayBuffer> | null>; text(name: string): Promise<string | null> };

/** Just enough of the zip format: its list of contents at the end, and each entry when it is asked for. */
export async function unzip(data: ArrayBuffer): Promise<Zip> {
  const view = new DataView(data);
  const utf8 = new TextDecoder();
  let end = data.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This file is damaged, or not what its name says.");
  const entries = new Map<string, { method: number; packed: number; at: number }>();
  let p = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0 && view.getUint32(p, true) === 0x02014b50; i--) {
    const [name, extra, note] = [28, 30, 32].map((o) => view.getUint16(p + o, true));
    entries.set(utf8.decode(new Uint8Array(data, p + 46, name)), { method: view.getUint16(p + 10, true), packed: view.getUint32(p + 20, true), at: view.getUint32(p + 42, true) });
    p += 46 + name + extra + note;
  }
  const bytes = async (name: string) => {
    const e = entries.get(name);
    if (!e) return null;
    const from = e.at + 30 + view.getUint16(e.at + 26, true) + view.getUint16(e.at + 28, true);
    const raw = new Uint8Array(data, from, e.packed);
    if (e.method === 0) return raw.slice();
    if (e.method !== 8) throw new Error("This file is packed in a way Koel cannot read.");
    // A tiny file can unpack into gigabytes. Stop long before that.
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")) as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > MOST) throw new Error("This file is too large to preview.");
      parts.push(part);
    }
    const out = new Uint8Array(size);
    let n = 0;
    for (const part of parts) { out.set(part, n); n += part.length; }
    return out;
  };
  return { names: [...entries.keys()], bytes, text: async (name) => { const b = await bytes(name); return b && utf8.decode(b); } };
}

/* XML, by local name. The prefixes differ between programs. */

const parse = (text: string | null): Element | null => (text ? new DOMParser().parseFromString(text, "application/xml").documentElement : null);
const kids = (el: Element | null | undefined, name?: string): Element[] => (el ? [...el.children].filter((x) => !name || x.localName === name) : []);
const kid = (el: Element | null | undefined, name: string): Element | undefined => kids(el, name)[0];
const all = (el: Element | null | undefined, name: string): Element[] => (el ? [...el.getElementsByTagNameNS("*", name)] : []);
const attr = (el: Element | null | undefined, name: string): string | null => (el ? ([...el.attributes].find((a) => a.localName === name)?.value ?? null) : null);

/** What a part refers to: its pictures, its sheets, its slides. */
async function links(zip: Zip, part: string): Promise<Map<string, string>> {
  const cut = part.lastIndexOf("/") + 1;
  const rels = parse(await zip.text(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`));
  return new Map(kids(rels).filter((r) => r.getAttribute("TargetMode") !== "External").map((r) => {
    const to = r.getAttribute("Target") ?? "";
    return [r.getAttribute("Id") ?? "", to.startsWith("/") ? to.slice(1) : new URL(to, `file:///${part}`).pathname.slice(1)];
  }));
}

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
async function picture(zip: Zip, path: string | undefined): Promise<Blob | null> {
  const type = IMAGES[path?.split(".").pop()?.toLowerCase() ?? ""];
  const bytes = type && (await zip.bytes(path!));
  return bytes ? new Blob([bytes], { type }) : null;
}

/* Word */

export type Run = { text: string; bold?: boolean; italic?: boolean; under?: boolean; strike?: boolean };
export type Block =
  | { kind: "text"; level: number; runs: Run[]; list?: { depth: number; mark: string }; align?: "center" | "right" }
  | { kind: "image"; blob: Blob }
  | { kind: "table"; rows: { span: number; blocks: Block[] }[][] };

export async function readWord(data: ArrayBuffer): Promise<Block[]> {
  const zip = await unzip(data);
  const main = "word/document.xml";
  const body = kid(parse(await zip.text(main)), "body");
  if (!body) throw new Error("This file is damaged, or not what its name says.");
  const rels = await links(zip, main);
  // Which styles are headings. The names are the same in every language, the ids are not.
  const level = new Map<string, number>();
  // A style can make a list too, and passes that on to the styles built on it.
  const listed = new Map<string, { num?: Element; from: string | null }>();
  for (const s of all(parse(await zip.text("word/styles.xml")), "style")) {
    const name = attr(kid(s, "name"), "val")?.toLowerCase() ?? "";
    const n = name === "title" ? 1 : Number(/^heading (\d)/.exec(name)?.[1] ?? 0);
    if (n) level.set(attr(s, "styleId") ?? "", n);
    listed.set(attr(s, "styleId") ?? "", { num: kid(kid(s, "pPr"), "numPr"), from: attr(kid(s, "basedOn"), "val") });
  }
  const styled = (id: string | null, depth = 0): Element | undefined => { const s = id ? listed.get(id) : undefined; return s && (s.num ?? (depth < 9 ? styled(s.from, depth + 1) : undefined)); };
  const numbering = parse(await zip.text("word/numbering.xml"));
  const shapes = new Map(kids(numbering, "abstractNum").map((a) => [attr(a, "abstractNumId"), kids(a, "lvl").map((l) => attr(kid(l, "numFmt"), "val") ?? "bullet")]));
  const lists = new Map(kids(numbering, "num").map((n) => [attr(n, "numId"), shapes.get(attr(kid(n, "abstractNumId"), "val")) ?? []]));
  const counts = new Map<string, number[]>();

  const on = (el: Element | undefined) => !!el && !["0", "false", "none"].includes(attr(el, "val") ?? "1");
  const paragraph = async (p: Element): Promise<Block[]> => {
    const props = kid(p, "pPr");
    const runs: Run[] = [];
    const images: Blob[] = [];
    const walk = async (el: Element): Promise<void> => {
      for (const c of kids(el)) {
        // Text somebody deleted while changes were being tracked is not part of the document.
        if (["del", "moveFrom", "pPr", "fldData", "instrText", "Fallback"].includes(c.localName)) continue;
        if (c.localName !== "r") { await walk(c); continue; }
        const r = kid(c, "rPr");
        const style = { bold: on(kid(r, "b")), italic: on(kid(r, "i")), under: on(kid(r, "u")), strike: on(kid(r, "strike")) };
        for (const x of kids(c)) {
          if (x.localName === "t") runs.push({ text: x.textContent ?? "", ...style });
          else if (x.localName === "tab") runs.push({ text: "\t" });
          else if (x.localName === "br" || x.localName === "cr") runs.push({ text: "\n" });
          else for (const b of all(x, "blip")) { const img = await picture(zip, rels.get(attr(b, "embed") ?? "")); if (img) images.push(img); }
        }
      }
    };
    await walk(p);
    const num = kid(props, "numPr") ?? styled(attr(kid(props, "pStyle"), "val"));
    let list: { depth: number; mark: string } | undefined;
    const id = attr(kid(num, "numId"), "val");
    if (id && id !== "0") {
      const depth = Number(attr(kid(num, "ilvl"), "val") ?? 0);
      const n = counts.get(id) ?? [];
      n[depth] = (n[depth] ?? 0) + 1;
      n.length = depth + 1;
      counts.set(id, n);
      const shape = lists.get(id)?.[depth] ?? "bullet";
      const letter = String.fromCharCode(96 + (((n[depth] - 1) % 26) + 1));
      list = { depth, mark: shape === "bullet" || shape === "none" ? "•" : shape === "lowerLetter" ? `${letter}.` : shape === "upperLetter" ? `${letter.toUpperCase()}.` : `${n[depth]}.` };
    }
    const jc = attr(kid(props, "jc"), "val");
    const own = Number(attr(kid(props, "outlineLvl"), "val") ?? -1) + 1;
    const text: Block = { kind: "text", level: level.get(attr(kid(props, "pStyle"), "val") ?? "") ?? own, runs, list, align: jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : undefined };
    return [...(runs.length || !images.length ? [text] : []), ...images.map((blob): Block => ({ kind: "image", blob }))];
  };
  const read = async (el: Element): Promise<Block[]> => {
    const out: Block[] = [];
    for (const c of kids(el)) {
      if (c.localName === "p") out.push(...(await paragraph(c)));
      else if (c.localName === "tbl") {
        const rows = [];
        for (const tr of kids(c, "tr")) {
          const cells = [];
          for (const tc of kids(tr, "tc")) cells.push({ span: Number(attr(kid(kid(tc, "tcPr"), "gridSpan"), "val") ?? 1), blocks: await read(tc) });
          rows.push(cells);
        }
        out.push({ kind: "table", rows });
      } else if (c.localName === "sdt") out.push(...(await read(kid(c, "sdtContent") ?? c)));
      if (out.length > 4000) break;
    }
    return out;
  };
  return read(body);
}

/* Excel */

export type Sheet = { name: string; rows: string[][]; /** There is more in the file than is shown. */ cut: boolean };
const ROWS = 1000, COLS = 80;

/** Excel counts days from the end of 1899. */
const day = (serial: number, format: string, from1904: boolean): string => {
  const d = new Date(Math.round(((from1904 ? serial + 1462 : serial) - 25569) * 86400) * 1000);
  const date = /[dy]/i.test(format) || !/[hs]/i.test(format), time = /[hs]/i.test(format);
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...(date ? { year: "numeric", month: "short", day: "numeric" } : {}), ...(time ? { hour: "2-digit", minute: "2-digit" } : {}) } as Intl.DateTimeFormatOptions).format(d);
};
const BUILT_IN: Record<number, string> = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 14: "d/m/yy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm", 19: "h:mm:ss", 20: "h:mm", 21: "h:mm:ss", 22: "d/m/yy h:mm", 37: "#,##0", 38: "#,##0", 39: "#,##0.00", 40: "#,##0.00", 45: "mm:ss", 46: "h:mm:ss", 47: "mm:ss" };

export function shown(value: number, code: string, from1904 = false): string {
  // Text in quotes and colors in brackets say nothing about the kind of number.
  const format = code.split(";")[0].replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");
  if (/[dyhs]|mm/i.test(format) && !/[#0?]{1}/.test(format.replace(/ss\.0+/i, ""))) return day(value, format, from1904);
  const digits = /\.(0+)/.exec(format)?.[1].length ?? 0;
  const fixed = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: format.includes(",") });
  if (format.includes("%")) return `${fixed(value * 100)}%`;
  if (!/[#0]/.test(format)) return String(Number(value.toPrecision(12)));
  const sign = /^[^#0]*?([$€£¥₹])/.exec(code.replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1").replace(/"/g, ""))?.[1] ?? "";
  return value < 0 ? `-${sign}${fixed(-value)}` : sign + fixed(value);
}

export async function readSheets(data: ArrayBuffer): Promise<Sheet[]> {
  const zip = await unzip(data);
  const main = "xl/workbook.xml";
  const book = parse(await zip.text(main));
  if (!book) throw new Error("This file is damaged, or not what its name says.");
  const rels = await links(zip, main);
  const from1904 = ["1", "true"].includes(attr(kid(book, "workbookPr"), "date1904") ?? "");
  const said = (el: Element): string => all(el, "t").filter((t) => t.parentElement?.localName !== "rPh").map((t) => t.textContent).join("");
  const words = kids(parse(await zip.text("xl/sharedStrings.xml")), "si").map(said);
  const styles = parse(await zip.text("xl/styles.xml"));
  const own = new Map(kids(kid(styles, "numFmts")).map((f) => [attr(f, "numFmtId"), attr(f, "formatCode") ?? ""]));
  const formats = kids(kid(styles, "cellXfs")).map((x) => { const id = attr(x, "numFmtId") ?? "0"; return own.get(id) ?? BUILT_IN[Number(id)] ?? ""; });
  const out: Sheet[] = [];
  for (const s of kids(kid(book, "sheets"), "sheet")) {
    if (attr(s, "state") === "hidden" || attr(s, "state") === "veryHidden") continue;
    const path = rels.get([...s.attributes].find((a) => a.localName === "id" && a.prefix)?.value ?? "");
    const rows: string[][] = [];
    let cut = false;
    for (const r of kids(kid(parse(path ? await zip.text(path) : null), "sheetData"), "row")) {
      const y = Number(attr(r, "r") ?? rows.length + 1) - 1;
      if (y >= ROWS) { cut = true; break; }
      const row: string[] = [];
      for (const c of kids(r, "c")) {
        const letters = /^[A-Z]+/.exec(attr(c, "r") ?? "")?.[0];
        const x = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : row.length;
        if (x >= COLS) { cut = true; break; }
        const v = kid(c, "v")?.textContent ?? "";
        const t = attr(c, "t");
        row[x] = t === "s" ? (words[Number(v)] ?? "") : t === "inlineStr" ? said(c) : t === "b" ? (v === "1" ? "TRUE" : "FALSE") : t === "str" || t === "e" || v === "" ? v : shown(Number(v), formats[Number(attr(c, "s") ?? 0)] ?? "", from1904);
      }
      rows[y] = row;
    }
    out.push({ name: attr(s, "name") ?? "", rows: Array.from(rows, (r) => Array.from(r ?? [], (c) => c ?? "")), cut });
  }
  return out;
}

/** Text with commas, semicolons or tabs between its values, whichever there are most of on the first line. */
export function readTable(text: string, name = ""): Sheet {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const by = [",", ";", "\t"].map((d) => [first.split(d).length, d] as const).sort((a, b) => b[0] - a[0])[0][1];
  const rows: string[][] = [[]];
  let cell = "", quoted = false, i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length && rows.length <= ROWS; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === by) { rows.at(-1)!.push(cell); cell = ""; }
    else if (c === "\n") { rows.at(-1)!.push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
    else cell += c;
  }
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell);
  const full = rows.filter((r) => r.length);
  return { name, rows: full.slice(0, ROWS).map((r) => r.slice(0, COLS)), cut: full.length > ROWS || i < text.length || full.some((r) => r.length > COLS) };
}

/* PowerPoint */

export type Slide = { title: string; lines: { text: string; depth: number }[]; images: Blob[] };

export async function readSlides(data: ArrayBuffer): Promise<Slide[]> {
  const zip = await unzip(data);
  const main = "ppt/presentation.xml";
  const deck = parse(await zip.text(main));
  if (!deck) throw new Error("This file is damaged, or not what its name says.");
  const rels = await links(zip, main);
  const out: Slide[] = [];
  for (const s of kids(kid(deck, "sldIdLst")).slice(0, 200)) {
    const path = rels.get([...s.attributes].find((a) => a.localName === "id" && a.prefix)?.value ?? "");
    const slide = parse(path ? await zip.text(path) : null);
    if (!slide || attr(slide, "show") === "0") continue;
    const own = await links(zip, path!);
    const item: Slide = { title: "", lines: [], images: [] };
    for (const sp of all(slide, "sp")) {
      const role = attr(all(kid(sp, "nvSpPr"), "ph")[0], "type");
      if (role === "sldNum" || role === "dt" || role === "ftr") continue;
      const lines = all(sp, "p").map((p) => ({ text: kids(p).map((r) => (r.localName === "br" ? "\n" : all(r, "t").map((t) => t.textContent).join(""))).join(""), depth: Number(attr(kid(p, "pPr"), "lvl") ?? 0) })).filter((l) => l.text.trim());
      if (!item.title && (role === "title" || role === "ctrTitle")) item.title = lines.map((l) => l.text).join(" ");
      else item.lines.push(...lines);
    }
    for (const row of all(slide, "tr")) item.lines.push({ text: kids(row, "tc").map((c) => all(c, "t").map((t) => t.textContent).join("")).join("   "), depth: 0 });
    for (const b of all(slide, "blip")) { const img = await picture(zip, own.get(attr(b, "embed") ?? "")); if (img) item.images.push(img); }
    out.push(item);
  }
  return out;
}
