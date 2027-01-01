import { lazy, Suspense, useEffect, useState } from "react";
import { openMailLink } from "../lib/boot.ts";
import { handleKey, restart, restartIfQuiet, runCommand } from "../lib/commands.ts";
import { dissolve } from "../lib/dither.ts";
import { compose } from "../lib/outbox.ts";
import { leaveDemo, lock, session, touch } from "../lib/session.ts";
import { setup } from "../lib/setup.ts";
import { useStore } from "../lib/store.ts";
import { fitSidebar, toast, ui } from "../lib/ui.ts";
import { cx, useMedia } from "./bits.tsx";
import { ComposeSheet } from "./Composer.tsx";
import { List } from "./List.tsx";
import { Menu } from "./Menu.tsx";
import { menuAt, menuFrom } from "./menus.ts";
import { Overlays, Toasts } from "./Overlays.tsx";
import { Safe } from "./Safe.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThreadView } from "./Thread.tsx";

// The mail itself loads first. Pages people visit now and then come when asked for.
const Settings = lazy(() => import("./Settings.tsx").then((m) => ({ default: m.Settings })));
const Chat = lazy(() => import("./Chat.tsx").then((m) => ({ default: m.Chat })));
const Welcome = lazy(() => import("./Welcome.tsx").then((m) => ({ default: m.Welcome })));
const Locked = lazy(() => import("./Login.tsx").then((m) => ({ default: m.Locked })));
const Connect = lazy(() => import("./Connect.tsx").then((m) => ({ default: m.Connect })));

/** An agent sent the person here to be approved. */
const connectQuery = (): string | null => (location.hash.startsWith("#/connect?") ? location.hash.slice("#/connect?".length) : null);

/** A tip sits in the middle of what it explains. Where the window or a list would cut it off, it moves over or to the other side. */
function keepInside(e: Event): void {
  const tip = (e.target as Element | null)?.closest?.(".tool, .profile, .verified")?.querySelector<HTMLElement>(":scope > .tip, :scope > .proof");
  if (!tip) return;
  let left = 8, right = innerWidth - 8, top = 0;
  for (let p = tip.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflow === "visible") continue;
    const box = p.getBoundingClientRect();
    left = Math.max(left, box.left + 4);
    right = Math.min(right, box.right - 4);
    top = Math.max(top, box.top);
  }
  tip.style.translate = "none";
  delete tip.dataset.below;
  const r = tip.getBoundingClientRect();
  const over = r.right > right ? Math.max(right - r.right, left - r.left) : Math.max(0, left - r.left);
  tip.style.translate = over ? `${Math.round(over)}px` : "";
  if (r.top < top) tip.dataset.below = "";
}

export function App() {
  const { status, demo } = useStore(session, (s) => s);
  const empty = useStore(session, (s) => !s.vault.profiles.length);
  const { active, step } = useStore(setup, (s) => s);
  const [connect, setConnect] = useState(connectQuery);

  // An update that gets this far is kept. One that breaks the page never does, and the app goes back by itself.
  useEffect(() => {
    if (status === "loading" || !window.koel) return;
    const t = setTimeout(() => window.koel?.version.works(), 1500);
    return () => clearTimeout(t);
  }, [status]);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => { touch(); handleKey(e); };
    const moved = () => touch();
    const hash = () => setConnect(connectQuery());
    window.addEventListener("keydown", keys);
    window.addEventListener("pointerdown", moved, { passive: true });
    window.addEventListener("hashchange", hash);
    const right = (e: MouseEvent) => menuFrom(e);
    window.addEventListener("contextmenu", right);
    window.addEventListener("pointerover", keepInside, { passive: true });
    window.addEventListener("focusin", keepInside);
    const stop = window.koel?.onCommand((name, value) => {
      if (name === "mailto") openMailLink(value ?? "");
      else if (name === "connect") location.hash = `#/connect?${value}`;
      else if (name === "saved") toast(`${value} is in Downloads`);
      else if (name === "rest") restartIfQuiet();
      else if (name === "restart") void restart();
      else runCommand(name);
    });
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("pointerdown", moved);
      window.removeEventListener("hashchange", hash);
      window.removeEventListener("contextmenu", right);
      window.removeEventListener("pointerover", keepInside);
      window.removeEventListener("focusin", keepInside);
      stop?.();
    };
  }, []);

  if (status === "loading") return null;
  if (status === "locked" && !active) return <Suspense><Locked /></Suspense>;
  if (status === "new" || active || (status === "open" && empty && !demo)) return <Suspense><Welcome step={active || status === "new" ? step : "profiles"} /></Suspense>;
  if (connect) return <Suspense><Connect query={connect} onDone={() => { history.replaceState(null, "", location.pathname); setConnect(null); }} /></Suspense>;
  return <Mail />;
}

function Mail() {
  const open = useStore(ui, (s) => s.open);
  const settings = useStore(ui, (s) => s.settings);
  const sidebar = useStore(ui, (s) => s.sidebar);
  const chat = useStore(ui, (s) => s.chat);
  const chatWide = useStore(ui, (s) => s.chat && s.chatWide);
  const { demo, expired } = useStore(session, (s) => s);
  const off = useStore(session, (s) => s.vault.settings.ai === "off");
  const phone = useMedia("(max-width: 760px)");
  useEffect(fitSidebar, [phone]);
  return (
    <div className={cx("app", !sidebar && "wide", chat && !off && "with-chat", chatWide && !off && "chat-wide")}>
      <Sidebar />
      <main className="main">
        {demo && <div className="strip">This is a demo. Nothing here is real mail.<button type="button" className="link" onClick={() => { history.replaceState(null, "", location.pathname); dissolve(() => leaveDemo()); }}>Set up Koel</button></div>}
        {expired && <div className="strip">Your sign-in has ended. New mail will load after you enter your password.<button type="button" className="link" onClick={() => void lock()}>Sign in</button></div>}
        <div className="stage">
          <List covered={!!open || !!settings} />
          {open && !settings && <Safe close={() => ui.set({ open: null })}><ThreadView id={open} /></Safe>}
          {settings && <Safe close={() => ui.set({ settings: null })}><Suspense><Settings page={settings} /></Suspense></Safe>}
          <Safe close={() => compose.set({ active: null })}><ComposeSheet /></Safe>
        </div>
      </main>
      {chat && !off && <Safe close={() => ui.set({ chat: false })}><Suspense><Chat /></Suspense></Safe>}
      <Safe close={() => ui.set({ overlay: null })}><Overlays /></Safe>
      <Toasts />
      <Menu onAgain={menuAt} />
    </div>
  );
}
