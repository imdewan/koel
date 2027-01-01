import { createRoot } from "react-dom/client";
import "./app.css";
import { boot } from "./lib/boot.ts";
import { openFromNotice } from "./lib/sync.ts";
import { ui } from "./lib/ui.ts";
import { App } from "./ui/App.tsx";
import { Safe } from "./ui/Safe.tsx";

void boot();
createRoot(document.getElementById("root")!).render(<Safe><App /></Safe>);

// Only for people who use it, not for the demo on the front page.
if ("serviceWorker" in navigator && import.meta.env.PROD && !window.koel && window.top === window && !location.search.includes("demo")) {
  const sw = navigator.serviceWorker;
  let touched = false;
  for (const e of ["keydown", "pointerdown"]) window.addEventListener(e, () => { touched = true; }, { once: true, capture: true });
  sw.addEventListener("message", (e: MessageEvent<{ open?: string }>) => e.data.open && openFromNotice(e.data.open));
  window.addEventListener("load", async () => {
    const reg = await sw.register("/sw.js").catch(() => null);
    if (!reg) return;
    const take = () => { sw.addEventListener("controllerchange", () => location.reload(), { once: true }); reg.waiting?.postMessage("update"); };
    // A page that was only just opened, and not touched yet, simply becomes the new version: that is what people reload for.
    // Later on it waits for a press. Nothing reloads under someone who is writing.
    const offer = () => {
      if (!reg.waiting || !sw.controller) return;
      if (touched || performance.now() > 20_000 || Date.now() - Number(sessionStorage.getItem("koel:switched")) < 60_000) return ui.set({ update: take });
      sessionStorage.setItem("koel:switched", String(Date.now()));
      take();
    };
    offer();
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", offer));
    setInterval(() => void reg.update().catch(() => {}), 3600_000);
  });
}
