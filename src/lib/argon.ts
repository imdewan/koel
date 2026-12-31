import { setArgon } from "../../shared/crypto.ts";

/**
 * Turning a password into keys takes a few hundred milliseconds on purpose. In a worker, the
 * window keeps moving meanwhile. The worker is thrown away afterwards, and its 64 MB with it.
 */
setArgon((input) => new Promise((resolve, reject) => {
  const w = new Worker(new URL("./argon.worker.ts", import.meta.url), { type: "module" });
  const end = (fn: () => void) => { w.terminate(); fn(); };
  w.onmessage = (e: MessageEvent<{ out?: Uint8Array<ArrayBuffer>; error?: string }>) => end(() => (e.data.out ? resolve(e.data.out) : reject(new Error(e.data.error))));
  w.onerror = () => end(() => reject(new Error("Your password could not be checked. Reload Magpie and try again.")));
  w.postMessage(input);
}));
