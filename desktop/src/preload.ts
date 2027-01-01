import { contextBridge, ipcRenderer } from "electron";

/** The only door between the page and the computer. Everything here is checked again on the other side. */

type Fn = (...args: never[]) => void;
const listen = (channel: string) => (fn: Fn) => {
  const hear = (_: unknown, ...args: unknown[]) => (fn as (...a: unknown[]) => void)(...args);
  ipcRenderer.on(channel, hear);
  return () => void ipcRenderer.off(channel, hear);
};
const ask = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const tell = (channel: string) => (...args: unknown[]) => ipcRenderer.send(channel, ...args);

ipcRenderer.on("full", (_, on: boolean) => document.documentElement.toggleAttribute("data-full", on));

contextBridge.exposeInMainWorld("koel", {
  platform: process.platform,
  focus: tell("focus"),
  setBadge: tell("badge"),
  setTheme: tell("theme"),
  watch: tell("watch"),
  openExternal: tell("open-external"),
  onMail: listen("mail"),
  onSignIn: listen("sign-in"),
  onCommand: (fn: Fn) => {
    const stop = listen("command")(fn);
    // Something may have been asked for while the page was still loading.
    ipcRenderer.send("listening");
    return stop;
  },
  touchId: { available: ask("touch:available"), enabled: ask("touch:enabled"), enable: ask("touch:enable"), disable: ask("touch:disable"), unlock: ask("touch:unlock") },
  getSyncServer: ask("server:get"),
  setSyncServer: ask("server:set"),
  openFile: ask("open-file"),
  backOnline: tell("back-online"),
  version: { get: ask("version:get"), check: ask("version:check"), download: tell("version:download"), restart: tell("version:restart"), works: tell("version:works"), onChange: listen("version") },
  loginItem: { get: ask("login:get"), set: ask("login:set") },
  mailLinks: { get: ask("links:get"), set: ask("links:set") },
});
