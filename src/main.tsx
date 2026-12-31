import { createRoot } from "react-dom/client";
import "./app.css";
import { boot } from "./lib/boot.ts";
import { App } from "./ui/App.tsx";

void boot();
createRoot(document.getElementById("root")!).render(<App />);

if ("serviceWorker" in navigator && import.meta.env.PROD && !window.magpie) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
