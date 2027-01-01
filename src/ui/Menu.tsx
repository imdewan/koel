import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createStore, useStore } from "../lib/store.ts";
import { cx, Faces, Keys } from "./bits.tsx";
import { Icon, type IconName } from "./icons.tsx";

/** The app's own right-click menus: what they look like and how they behave. What they say is in menus.ts. */

export type MenuItem = { label: string; icon?: IconName; keys?: string; detail?: string; checked?: boolean; /** An account, or several, shown by their pictures. */ faces?: string[]; /** A button at the end of the row, for something else than the row itself. */ act?: { label: string; title?: string; run: () => void }; run?: () => void; sub?: MenuEntry[] };
/** null draws a line. */
export type MenuEntry = MenuItem | null;
export type MenuContent = { title?: string; items: MenuEntry[]; /** At least as wide as what it hangs from. */ width?: number };

type Open = MenuContent & { id: number; x: number; y: number; held: HTMLElement | null };
const menu = createStore<{ open: Open | null }>({ open: null });

let count = 0;
let before: HTMLElement | null = null;

export function openMenu(content: MenuContent, x: number, y: number, held: HTMLElement | null = null): void {
  // Lines only make sense between things.
  const items = content.items.filter((e, i, all) => e || (all.slice(0, i).some(Boolean) && all.slice(i + 1).some(Boolean) && all[i + 1] !== null));
  if (!items.length) return;
  const old = menu.get().open;
  if (old) old.held?.removeAttribute("data-held");
  else before = document.activeElement as HTMLElement | null;
  held?.setAttribute("data-held", "");
  menu.set({ open: { ...content, items, id: ++count, x, y, held } });
}

export function closeMenu(refocus = true): void {
  const { open } = menu.get();
  if (!open) return;
  open.held?.removeAttribute("data-held");
  menu.set({ open: null });
  if (refocus) before?.focus?.({ preventScroll: true });
  before = null;
}

const EDGE = 8;

export function Menu({ onAgain }: { onAgain: (x: number, y: number) => void }) {
  const { open } = useStore(menu, (s) => s);
  const [leaving, setLeaving] = useState<Open | null>(null);
  const last = useRef<Open | null>(null);
  useEffect(() => {
    if (open) {
      last.current = open;
      const shut = () => closeMenu();
      window.addEventListener("blur", shut);
      window.addEventListener("resize", shut);
      return () => {
        window.removeEventListener("blur", shut);
        window.removeEventListener("resize", shut);
      };
    }
    if (!last.current) return;
    setLeaving(last.current);
    last.current = null;
    const timer = setTimeout(() => setLeaving(null), 110);
    return () => clearTimeout(timer);
  }, [open]);
  const shown = open ?? leaving;
  if (!shown) return null;
  return (
    <div
      className={cx("menu-layer", !open && "out")}
      onPointerDown={(e) => { if (e.target === e.currentTarget && e.button === 0) { e.preventDefault(); closeMenu(); } }}
      onWheel={(e) => e.target === e.currentTarget && closeMenu()}
      onContextMenu={(e) => {
        e.preventDefault();
        if (e.target !== e.currentTarget) return;
        // A second right click means "this instead". Look at what is under the layer.
        const { clientX, clientY, currentTarget } = e;
        closeMenu();
        currentTarget.style.pointerEvents = "none";
        onAgain(clientX, clientY);
        currentTarget.style.pointerEvents = "";
      }}
    >
      <Panel key={shown.id} content={shown} x={shown.x} y={shown.y} root onBack={() => closeMenu()} />
    </div>
  );
}

function pick(item: MenuItem): void {
  // Focus goes back first, so whatever runs next can move it where it belongs.
  closeMenu();
  item.run?.();
}

type PanelProps = { content: MenuContent; x: number; y: number; root?: boolean; beside?: DOMRect; keyboard?: boolean; onBack: () => void; onEnter?: () => void };

function Panel({ content, x, y, root, beside, keyboard, onBack, onEnter }: PanelProps) {
  const { title, items } = content;
  const box = useRef<HTMLDivElement>(null);
  const first = items.findIndex(Boolean);
  const [at, setAt] = useState(keyboard ? first : -1);
  const [sub, setSub] = useState<{ i: number; rect: DOMRect; keyboard: boolean } | null>(null);
  const [place, setPlace] = useState<{ x: number; y: number; from: string } | null>(null);
  const timer = useRef(0);
  const typed = useRef({ text: "", t: 0 });

  useLayoutEffect(() => {
    const el = box.current!;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = beside ? (beside.right + w + EDGE > innerWidth ? beside.left - w + 4 : beside.right - 4) : x + w + EDGE > innerWidth ? x - w : x;
    const up = y + h + EDGE > innerHeight;
    // A menu opened near the bottom grows upwards. A side menu slides up only as far as it must.
    const top = up ? (beside ? innerHeight - h - EDGE : y - h) : y;
    setPlace({ x: Math.max(EDGE, left), y: Math.max(EDGE, top), from: `${beside && left < beside.left ? "right" : !beside && left < x ? "right" : "left"} ${up && !beside ? "bottom" : "top"}` });
    if (root || keyboard) el.focus({ preventScroll: true });
    return () => clearTimeout(timer.current);
  }, []);

  const rectOf = (i: number) => box.current!.querySelector(`[data-i="${i}"]`)!.getBoundingClientRect();
  const enter = (i: number, byKey: boolean) => {
    const item = items[i];
    if (!item) return;
    if (item.sub) setSub({ i, rect: rectOf(i), keyboard: byKey });
    else pick(item);
  };
  const step = (by: number) => {
    let i = at < 0 && by < 0 ? items.length : at;
    do i = (i + by + items.length) % items.length;
    while (!items[i]);
    setAt(i);
  };
  const onKey = (e: React.KeyboardEvent) => {
    // Shortcuts for the mail behind must not fire while a menu is up.
    e.stopPropagation();
    const k = e.key;
    if (k === "ArrowDown") step(1);
    else if (k === "ArrowUp") step(-1);
    else if (k === "Home") setAt(first);
    else if (k === "End") setAt(items.findLastIndex(Boolean));
    else if (k === "Enter" || k === " ") { if (at >= 0) enter(at, true); }
    else if (k === "ArrowRight") { const on = items[at]; if (on?.sub) enter(at, true); else if (on?.act) { closeMenu(); on.act.run(); } }
    else if (k === "ArrowLeft") { if (!root) onBack(); }
    else if (k === "Escape" || k === "Tab") closeMenu();
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.t < 700 ? typed.current.text : "") + k.toLowerCase(), t: now };
      const hit = items.findIndex((x) => x?.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) setAt(hit);
    } else return;
    e.preventDefault();
  };
  const hover = (i: number) => {
    if (at !== i) setAt(i);
    clearTimeout(timer.current);
    if (sub?.i === i) return;
    // Opening is quick. Closing waits a little, because the way to a side menu often crosses another row.
    if (items[i]?.sub) timer.current = window.setTimeout(() => setSub({ i, rect: rectOf(i), keyboard: false }), sub ? 180 : 70);
    else if (sub) timer.current = window.setTimeout(() => setSub(null), 220);
  };
  const inner = sub && items[sub.i];
  return (
    <>
      <div
        ref={box} className={cx("menu", !place && "unplaced")} role="menu" tabIndex={-1} aria-label={title} aria-activedescendant={at >= 0 ? `menu-${root ? "a" : "b"}-${at}` : undefined}
        style={{ minWidth: content.width, ...(place ? { left: place.x, top: place.y, transformOrigin: place.from } : { left: 0, top: 0 }) }}
        onKeyDown={onKey} onMouseEnter={onEnter} onMouseLeave={() => { if (!sub) setAt(-1); }}
        onMouseDown={(e) => e.preventDefault()}
      >
        {!root && <button type="button" tabIndex={-1} className="menu-back" onClick={onBack}><Icon name="back" size={14} />{title}</button>}
        {root && title && <p className="menu-title" title={title}>{title}</p>}
        {items.map((item, i) => item ? (
          <div
            key={i} id={`menu-${root ? "a" : "b"}-${i}`} data-i={i} role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} aria-haspopup={item.sub ? "menu" : undefined} aria-expanded={item.sub ? sub?.i === i : undefined}
            className={cx("menu-item", (at === i || sub?.i === i) && "on")} onMouseMove={() => hover(i)} onClick={() => enter(i, false)}
          >
            {item.faces ? <Faces of={item.faces} /> : item.checked !== undefined ? <span className="menu-check">{item.checked && <Icon name="done" size={14} />}</span> : item.icon && <Icon name={item.icon} size={14} />}
            <span className="menu-label">{item.label}</span>
            {item.detail && <span className="menu-detail">{item.detail}</span>}
            {item.act && <button type="button" tabIndex={-1} className="warn" title={item.act.title} onClick={(e) => { e.stopPropagation(); closeMenu(); item.act!.run(); }}>{item.act.label}</button>}
            {item.faces && item.checked ? <Icon name="done" size={14} /> : item.keys && <Keys keys={item.keys} />}
            {item.sub && <Icon name="next" size={11} />}
          </div>
        ) : <hr key={i} />)}
      </div>
      {inner?.sub && <Panel key={sub!.i} content={{ title: inner.label, items: inner.sub }} x={0} y={sub!.rect.top - 5} beside={sub!.rect} keyboard={sub!.keyboard} onEnter={() => { clearTimeout(timer.current); setAt(sub!.i); }} onBack={() => { setSub(null); box.current?.focus({ preventScroll: true }); }} />}
    </>
  );
}
