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
  sw.addEventListener("message", (e: MessageEvent<{ open?: string }>) => e.data.open && openFromNotice(e.data.open));
  window.addEventListener("load", async () => {
    const reg = await sw.register("/sw.js").catch(() => null);
    if (!reg) return;
    // A new version downloads quietly and waits. Nothing reloads under someone who is writing.
    const offer = () => reg.waiting && sw.controller && ui.set({
      update: () => { sw.addEventListener("controllerchange", () => location.reload(), { once: true }); reg.waiting?.postMessage("update"); },
    });
    offer();
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", offer));
    setInterval(() => void reg.update().catch(() => {}), 3600_000);
  });
}
