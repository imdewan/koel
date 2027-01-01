import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { access } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, Menu, type MenuItemConstructorOptions, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell, systemPreferences, Tray } from "electron";
import type { MailAccess } from "../../shared/types.ts";
import { VERSION } from "../../server/app.ts";
import { SECURITY_HEADERS } from "../../server/env.ts";
import { closeAll } from "../../server/mail/pool.ts";
import { Host } from "./host.ts";
import type { Starter } from "./starter.ts";
import { Updates } from "./update.ts";
import { Watcher } from "./watch.ts";

/** Filled in by the build, from the person who builds it. Empty is fine: app passwords work without them. */
declare const CLIENTS: import("../../server/mail/oauth-token.ts").OAuthClients;

const NAME = "Koel";
const HOME = "app://mail/";
const PORT = 47150;
const mac = process.platform === "darwin";
/** Tests run the real app without ever showing a window or taking the focus. */
const unseen = process.env.KOEL_UNSEEN === "1";

/** The part that started this one. It is older than this file when Koel has updated itself. */
const starter = (globalThis as unknown as { koelStarter: Starter }).koelStarter;
/** Started again by itself after an update, while nobody was looking. The window stays away until it is asked for. */
const quiet = process.argv.includes("--quiet");
if (mac && (unseen || quiet)) app.setActivationPolicy(unseen ? "prohibited" : "accessory");
if (process.platform === "win32") app.setAppUserModelId("email.koel.desktop");
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

const file = (name: string) => join(app.getPath("userData"), name);
const load = <T>(name: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(file(name), "utf8")) as T;
  } catch {
    return fallback;
  }
};
const save = (name: string, value: unknown) => writeFileSync(file(name), JSON.stringify(value), { mode: 0o600 });

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let unread = 0;

/* Talking to the page */

let ready = false;
const later: unknown[][] = [];
/** Held back until the page listens, so a mail link clicked before the app was open is not lost. */
function command(name: string, value?: string): void {
  if (ready) win?.webContents.send("command", name, value);
  else later.push([name, value]);
}
const send = (channel: string, value: unknown) => win?.webContents.send(channel, value);

const watcher = new Watcher((id) => send("mail", id));
const updates = new Updates(VERSION, (v) => send("version", v), starter, process.env.KOEL_RELEASES);
const getUpdate = () => openLink("https://koel.email/download");

/** Where an agent waits for its answer. Only these may be opened besides ordinary links. */
const returns = new Set<string>();
const host = new Host({
  dir: app.getPath("userData"),
  migrations: join(__dirname, "drizzle"),
  port: Number(process.env.KOEL_PORT) || PORT,
  online: () => net.isOnline(),
  clients: CLIENTS,
  // The bridge is started by other programs, so it has to be a plain file outside the app's archive, and always in the same place.
  bridge: { command: process.execPath, args: [join(starter.home, "bridge.cjs").replace("app.asar", "app.asar.unpacked"), file("agents.json")], env: { ELECTRON_RUN_AS_NODE: "1" } },
  onSignIn: (result) => { show(); send("sign-in", result); },
  onConnect: (query, returnsTo) => { returns.add(returnsTo); show(); command("connect", query); },
});

/* The window */

type Place = { x?: number; y?: number; width: number; height: number; max?: boolean };

function show(): void {
  if (unseen || !win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openLink(url: string): void {
  if (/^(https?|mailto):/i.test(url)) {
    if (/^mailto:/i.test(url)) return command("mailto", url);
    if (!unseen) void shell.openExternal(url);
    return;
  }
  for (const r of returns) {
    if (url === r || url.startsWith(`${r}${r.includes("?") ? "&" : "?"}`)) {
      returns.delete(r);
      // Another app is only opened for an agent that was let in.
      if (!/[?&]code=/.test(url)) return;
      if (!unseen) void shell.openExternal(url);
      return;
    }
  }
}

function createWindow(): void {
  const place = load<Place>("window.json", { width: 1280, height: 820 });
  const seen = place.x !== undefined && screen.getAllDisplays().some((d) => place.x! < d.workArea.x + d.workArea.width - 80 && place.x! + place.width > d.workArea.x + 80 && place.y! >= d.workArea.y - 20 && place.y! < d.workArea.y + d.workArea.height - 60);
  const light = load("look.json", { light: false }).light;
  nativeTheme.themeSource = light ? "light" : "dark";
  win = new BrowserWindow({
    width: place.width, height: place.height, ...(seen ? { x: place.x, y: place.y } : {}),
    minWidth: 400, minHeight: 480, show: false, title: NAME, backgroundColor: light ? "#ffffff" : "#0a0a0a",
    ...(mac ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 19 } } : { autoHideMenuBar: true, icon: join(__dirname, "icon.png") }),
    webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: false },
  });
  if (place.max) win.maximize();
  const { webContents } = win;
  if (mac) {
    // The page leaves room for the window's buttons, which are not there in full screen.
    const full = () => { if (win) webContents.send("full", win.isFullScreen()); };
    win.on("enter-full-screen", full);
    win.on("leave-full-screen", full);
    webContents.on("dom-ready", full);
  }
  // Shown once there is something to see, so it never opens as an empty box.
  win.once("ready-to-show", () => { if (!quiet && !(mac && app.getLoginItemSettings().wasOpenedAtLogin)) show(); });
  win.on("close", (e) => {
    save("window.json", { ...win!.getNormalBounds(), max: win!.isMaximized() });
    // Closing puts the window away. Mail keeps arriving, and scheduled mail still goes out.
    if (quitting) return;
    e.preventDefault();
    if (win!.isFullScreen()) win!.once("leave-full-screen", () => win?.hide()).setFullScreen(false);
    else win!.hide();
  });
  win.on("closed", () => { win = null; });
  webContents.on("did-start-navigation", (e) => { if (e.isMainFrame && !e.isSameDocument) ready = false; });
  webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: "deny" }; });
  webContents.on("will-navigate", (e) => {
    if (e.url.startsWith(HOME)) return;
    e.preventDefault();
    openLink(e.url);
  });
  webContents.on("will-frame-navigate", (e) => {
    // Messages are shown in frames. A link in one must never replace the message.
    if (e.isMainFrame || /^(about:srcdoc|blob:app:)/.test(e.url)) return;
    e.preventDefault();
  });
  webContents.on("render-process-gone", (_e, why) => { if (why.reason !== "clean-exit" && !quitting) webContents.reload(); });
  webContents.on("context-menu", (_e, p) => {
    // The page draws its own menus. Text fields get the ones everybody knows.
    const items: MenuItemConstructorOptions[] = [];
    if (p.isEditable) {
      for (const word of p.dictionarySuggestions) items.push({ label: word, click: () => webContents.replaceMisspelling(word) });
      if (p.misspelledWord) items.push({ label: "Learn Spelling", click: () => void webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: "separator" });
      items.push({ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut", enabled: p.editFlags.canCut }, { role: "copy", enabled: p.editFlags.canCopy }, { role: "paste" }, { role: "pasteAndMatchStyle" }, { role: "selectAll" });
    } else if (p.selectionText) items.push({ role: "copy" });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win! });
  });
  void win.loadURL(HOME);
}

/* The page's files and its server */

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };
const root = join(__dirname, "ui");
const { "Strict-Transport-Security": _web, ...HEADERS } = SECURITY_HEADERS;

async function serve(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.host !== "mail") return new Response("Not found.", { status: 404 });
  if (url.pathname.startsWith("/api/")) return host.handle(req);
  const path = normalize(decodeURIComponent(url.pathname));
  let target = join(root, path === "/" ? "app.html" : path);
  if (!target.startsWith(root)) return new Response("Not found.", { status: 404 });
  try {
    await access(target);
  } catch {
    if (extname(path)) return new Response("Not found.", { status: 404 });
    target = join(root, "app.html");
  }
  const res = await net.fetch(pathToFileURL(target).toString());
  return new Response(res.body, { headers: { ...HEADERS, "content-type": TYPES[extname(target)] ?? "application/octet-stream", "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
}

/* What the page may ask for */

const ours = (e: { senderFrame: Electron.WebFrameMain | null; sender: Electron.WebContents }) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.startsWith(HOME);
const on = (channel: string, fn: (...args: never[]) => void) => ipcMain.on(channel, (e, ...args) => { if (ours(e)) (fn as (...a: unknown[]) => void)(...args); });
const answer = (channel: string, fn: (...args: never[]) => unknown) => ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args) => {
  if (!ours(e)) throw new Error("Not allowed.");
  return (fn as (...a: unknown[]) => unknown)(...args);
});

on("listening", () => {
  ready = true;
  for (const [name, value] of later.splice(0)) send2(name as string, value as string | undefined);
});
const send2 = (name: string, value?: string) => win?.webContents.send("command", name, value);
on("focus", show);
on("theme", (theme: string) => {
  const light = theme === "light";
  nativeTheme.themeSource = light ? "light" : "dark";
  win?.setBackgroundColor(light ? "#ffffff" : "#0a0a0a");
  save("look.json", { light });
});
on("badge", (count: number) => {
  unread = Math.max(0, Number(count) || 0);
  if (mac) app.dock?.setBadge(unread ? (unread > 999 ? "999+" : String(unread)) : "");
  else app.setBadgeCount(unread);
  tray?.setToolTip(unread ? `${NAME}, ${unread} unread` : NAME);
});
on("watch", (accounts: { id: string; access: MailAccess }[]) => watcher.set(Array.isArray(accounts) ? accounts : []));
on("open-external", (url: string) => openLink(String(url)));
answer("server:get", () => host.syncServer);
answer("server:set", (url: string) => host.setSyncServer(String(url)));
answer("login:get", () => app.getLoginItemSettings().openAtLogin);
answer("login:set", (open: boolean) => app.setLoginItemSettings({ openAtLogin: !!open }));
answer("version:get", () => updates.now);
answer("version:check", () => updates.check());
on("version:download", getUpdate);
on("version:restart", () => { if (updates.now.ready) startAgain(!asked && !win?.isVisible()); });
on("version:works", () => starter.good());
answer("links:get", () => app.isDefaultProtocolClient("mailto"));
answer("links:set", () => app.setAsDefaultProtocolClient("mailto") && app.isDefaultProtocolClient("mailto"));

/* Touch ID. The master password is locked with a key from the keychain, and given back only after a finger. */

const touch = async () => {
  try {
    return mac && systemPreferences.canPromptTouchID() && (await safeStorage.isAsyncEncryptionAvailable());
  } catch {
    return false;
  }
};
const sealed = () => load<{ secret?: string }>("touch.json", {}).secret;
answer("touch:available", touch);
answer("touch:enabled", async () => !!sealed() && (await touch()));
answer("touch:enable", async (secret: string) => {
  if (!(await touch()) || typeof secret !== "string" || !secret) return false;
  try {
    await systemPreferences.promptTouchID("turn on Touch ID for your mail");
  } catch {
    return false;
  }
  save("touch.json", { secret: (await safeStorage.encryptStringAsync(secret)).toString("base64") });
  return true;
});
answer("touch:disable", () => rmSync(file("touch.json"), { force: true }));
answer("touch:unlock", async () => {
  const secret = sealed();
  if (!secret || !(await touch())) return null;
  try {
    await systemPreferences.promptTouchID("unlock your mail");
    return (await safeStorage.decryptStringAsync(Buffer.from(secret, "base64"))).result;
  } catch {
    return null;
  }
});

/* Attachments. Only kinds that cannot run anything open directly, under an ending that matches their kind. */

const ENDINGS: Record<string, string[]> = { "image/png": [".png"], "image/jpeg": [".jpg", ".jpeg"], "image/gif": [".gif"], "image/webp": [".webp"], "image/avif": [".avif"], "application/pdf": [".pdf"], "text/plain": [".txt", ".log", ".md"], "audio/mpeg": [".mp3"], "audio/mp4": [".m4a"], "audio/wav": [".wav"], "video/mp4": [".mp4"], "video/quicktime": [".mov"], "video/webm": [".webm"] };
const temp = join(app.getPath("temp"), "koel-files");
const cleanName = (name: string) => basename(String(name)).replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\:*?"<>|]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";

function free(dir: string, name: string): string {
  const end = extname(name);
  for (let i = 0; ; i++) {
    const path = join(dir, i ? `${basename(name, end)} ${i + 1}${end}` : name);
    try {
      readFileSync(path, { flag: "r" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return path;
    }
  }
}

answer("open-file", async (name: string, type: string, data: ArrayBuffer) => {
  const endings = ENDINGS[String(type).toLowerCase().split(";")[0]];
  let safe = cleanName(name);
  if (!endings || !(data instanceof ArrayBuffer)) {
    const path = free(app.getPath("downloads"), safe);
    writeFileSync(path, Buffer.from(data));
    return command("saved", basename(path));
  }
  if (!endings.includes(extname(safe).toLowerCase())) safe += endings[0];
  const dir = join(temp, randomUUID());
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, safe), Buffer.from(data), { mode: 0o600 });
  if (!unseen) await shell.openPath(join(dir, safe));
});

/* Menus */

function menus(): void {
  app.setAboutPanelOptions({ applicationName: NAME, applicationVersion: VERSION });
  const item = (label: string, name: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => { show(); command(name); } });
  const line: MenuItemConstructorOptions = { type: "separator" };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: NAME, submenu: [{ role: "about" }, item("Check for Updates…", "updates"), line, item("Settings…", "settings", "Cmd+,"), item("Lock", "lock", "Cmd+Shift+L"), line, { role: "services" }, line, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, line, { role: "quit" }] } as MenuItemConstructorOptions] : []),
    { label: "File", submenu: [item("New Message", "compose", "CmdOrCtrl+N"), item("Add an Email Account…", "add-account"), item("New Profile…", "new-profile"), line, mac ? { role: "close" } : { role: "quit" }] },
    { role: "editMenu" },
    { label: "Mail", submenu: [item("Check for New Mail", "refresh", "CmdOrCtrl+R"), item("Search", "search", "CmdOrCtrl+F"), item("Command Palette", "palette", "CmdOrCtrl+K"), line, item("Inbox", "go-inbox"), item("Starred", "go-starred"), item("Reminders", "go-reminders"), item("Scheduled", "go-scheduled"), item("Drafts", "go-drafts"), item("Sent", "go-sent"), item("Done", "go-done"), line, item("Next Profile", "next-profile"), item("Everything", "all-profiles")] },
    { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, line, { role: "togglefullscreen" }, ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } as MenuItemConstructorOptions])] },
    { role: "windowMenu" },
    { role: "help", submenu: [item("Keyboard Shortcuts", "shortcuts"), item("Connect an AI Agent", "agents"), ...(mac ? [] : [line, item("Check for Updates…", "updates")])] },
  ]));
}

function makeTray(): void {
  const image = nativeImage.createFromPath(join(__dirname, mac ? "trayTemplate.png" : "tray.png"));
  if (mac) image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip(NAME);
  const menu = () => Menu.buildFromTemplate([
    { label: unread ? `${unread} unread` : "No unread mail", enabled: false },
    { type: "separator" },
    { label: `Open ${NAME}`, click: show },
    { label: "New Message", click: () => { show(); command("compose"); } },
    ...(updates.now.ready ? [{ label: `Restart for ${NAME} ${updates.now.next}`, click: restartFromTray }] : updates.now.next ? [{ label: `Get ${NAME} ${updates.now.next}…`, click: getUpdate }] : []),
    { type: "separator" },
    { label: `Quit ${NAME}`, click: () => app.quit() },
  ]);
  if (mac) {
    tray.on("click", () => tray?.popUpContextMenu(menu()));
  } else {
    tray.on("click", show);
    tray.on("right-click", () => tray?.popUpContextMenu(menu()));
  }
}

/* Closing the window leaves Koel running, so an update would wait for days. Once the window has been away for a while, the page is asked whether anything is going on. If not, it starts again without one. */

const REST = Number(process.env.KOEL_REST) || 5 * 60_000;
let away = 0;
function rest(): void {
  const gone = !win || unseen || !win.isVisible();
  away = gone ? away + 1 : 0;
  // Two looks in a row, so that the window was away for at least that long.
  if (away > 1 && updates.now.ready && ready) win?.webContents.send("command", "rest");
}

let asked = false;
let leaving = false;
function startAgain(quietly: boolean): void {
  if (leaving) return;
  leaving = true;
  starter.restart(quietly);
}
/** The page first puts away what somebody is writing. If it does not answer, Koel starts again all the same. */
function restartFromTray(): void {
  asked = true;
  command("restart");
  setTimeout(() => startAgain(false), 2000);
}

/* Start and stop */

const mailLink = (args: string[]) => args.find((a) => /^mailto:/i.test(a));

app.on("second-instance", (_e, args) => {
  show();
  const link = mailLink(args);
  if (link) command("mailto", link);
});
app.on("open-url", (e, url) => {
  e.preventDefault();
  if (!/^mailto:/i.test(url)) return;
  show();
  command("mailto", url);
});
app.on("activate", show);
app.on("before-quit", () => { quitting = true; });
// Everything runs in the one window, which is only ever hidden.
app.on("window-all-closed", () => app.quit());
app.on("web-contents-created", (_e, contents) => contents.on("will-attach-webview", (e) => e.preventDefault()));

// Everything here finishes at once, so quitting never has to be held up and asked for again.
app.on("will-quit", () => {
  watcher.set([]);
  updates.stop();
  closeAll();
  rmSync(temp, { recursive: true, force: true });
  host.stop();
});

void app.whenReady().then(async () => {
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
  try {
    await host.start();
  } catch (err) {
    if (starter.failed((err as Error).message)) return;
    if (!unseen) dialog.showErrorBox(`${NAME} could not start`, (err as Error).message);
    console.error(err);
    return app.exit(1);
  }
  const s = session.defaultSession;
  s.protocol.handle("app", serve);
  const ALLOWED = new Set(["notifications", "clipboard-sanitized-write", "fullscreen"]);
  s.setPermissionRequestHandler((_w, what, done, details) => done(ALLOWED.has(what) && details.requestingUrl.startsWith(HOME)));
  s.setPermissionCheckHandler((_w, what, origin) => ALLOWED.has(what) && `${origin}/`.startsWith(HOME));
  s.on("will-download", (_e, item) => {
    const path = free(app.getPath("downloads"), cleanName(item.getFilename()));
    item.setSavePath(path);
    item.once("done", (_x, state) => {
      if (state !== "completed") return;
      if (mac && !unseen) app.dock?.downloadFinished(path);
      command("saved", basename(path));
    });
  });
  menus();
  if (!unseen) makeTray();
  createWindow();
  if (quiet && !unseen && mac) app.setActivationPolicy("regular");
  updates.start();
  // A page that is not up by now will not come up at all. Only an update can be undone, see `loader.ts`.
  setTimeout(() => starter.failed("the page stayed empty"), 60_000);
  setInterval(rest, REST);
  const link = mailLink(process.argv);
  if (link) command("mailto", link);
  // After sleep the old connections look alive but are not.
  const back = () => { closeAll(); setTimeout(() => { watcher.restart(); updates.again(); }, 1500); };
  powerMonitor.on("resume", back);
  // The page hears from the system when there is a connection again.
  on("back-online", back);
});
