import { useRef, useState } from "react";

/** How wide the side panels are. This belongs to the screen, so it stays on this device. */
const PANELS = {
  side: { name: "--side-w", usual: 232, least: 190, most: 400, share: 0.24, way: 1, label: "Width of the sidebar" },
  chat: { name: "--chat-w", usual: 392, least: 320, most: 640, share: 0.38, way: -1, label: "Width of Ask Koel" },
} as const;
type Panel = keyof typeof PANELS;

const KEEP = "koel:widths";
const root = document.documentElement;
const read = (): Partial<Record<Panel, number>> => {
  try {
    return JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Partial<Record<Panel, number>>;
  } catch {
    return {};
  }
};
/** The mail keeps the larger part of the window. The styles hold the same line when the window shrinks. */
const most = (p: Panel): number => Math.min(PANELS[p].most, Math.max(PANELS[p].usual, Math.floor(innerWidth * PANELS[p].share)));
const fit = (p: Panel, w: number): number => Math.round(Math.min(most(p), Math.max(PANELS[p].least, w)));
const show = (p: Panel, w: number | undefined): void => (w ? root.style.setProperty(PANELS[p].name, `${w}px`) : void root.style.removeProperty(PANELS[p].name));
const keep = (p: Panel, w: number | undefined): void => {
  const all = { ...read(), [p]: w };
  try {
    localStorage.setItem(KEEP, JSON.stringify(all));
  } catch {
    // Private windows can refuse storage. The width then lasts until the page is closed.
  }
};
for (const [p, w] of Object.entries(read())) if (p in PANELS && Number.isFinite(w)) show(p as Panel, w);

/** The edge of a side panel. Drag it, or use the arrow keys. A double click brings back the usual width. */
export function Edge({ panel }: { panel: Panel }) {
  const { label, usual, least, way } = PANELS[panel];
  const from = useRef<{ x: number; w: number } | null>(null);
  const [width, setWidth] = useState(() => read()[panel] ?? usual);
  const now = (el: Element) => el.parentElement!.getBoundingClientRect().width;
  const set = (w: number | undefined) => {
    show(panel, w);
    setWidth(w ?? usual);
  };
  const end = (el: Element) => {
    if (!from.current) return;
    from.current = null;
    delete root.dataset.resizing;
    keep(panel, fit(panel, now(el)));
  };
  return (
    <div
      className={`edge at-${panel}`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={width} aria-valuemin={least} aria-valuemax={PANELS[panel].most} tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, w: now(e.currentTarget) };
        root.dataset.resizing = "";
      }}
      onPointerMove={(e) => from.current && set(fit(panel, from.current.w + (e.clientX - from.current.x) * way))}
      onPointerUp={(e) => end(e.currentTarget)}
      onLostPointerCapture={(e) => end(e.currentTarget)}
      onDoubleClick={() => { set(undefined); keep(panel, undefined); }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        const w = fit(panel, now(e.currentTarget) + step * way);
        set(w);
        keep(panel, w);
      }}
    />
  );
}
