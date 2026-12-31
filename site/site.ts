import { BAYER, calm, field } from "../src/lib/dither.ts";
import { scene } from "./scene.ts";

/** What moves on the pages around the app. Every page reads fine without it. */

const $ = <T extends Element = HTMLElement>(q: string, root: ParentNode = document): T | null => root.querySelector<T>(q);
const all = <T extends Element = HTMLElement>(q: string, root: ParentNode = document): T[] => [...root.querySelectorAll<T>(q)];
const root = document.documentElement;
root.classList.add("js");

const top = $(".top");
const moved = () => top?.classList.toggle("moved", scrollY > 12);
addEventListener("scroll", moved, { passive: true });
moved();

/** The computer this page is open on. Phones and tablets have no desktop app, and an iPad calls itself a Mac. */
const agent = navigator.userAgent;
const computer = /Android|iPhone|iPad|Mobile|CrOS/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) ? null
  : /Macintosh/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux|X11/.test(agent) ? "Linux" : null;
const get = $(".get span");
if (get && computer) get.textContent = `Download for ${computer}`;
if (computer && $(".gets")) {
  // Only some browsers tell which chip a Mac has. The others get the one that every Mac since 2020 is sold with.
  const chips = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(what: string[]): Promise<{ architecture?: string }> } }).userAgentData;
  const chip = computer === "Mac" ? await chips?.getHighEntropyValues(["architecture"]).then((v) => v.architecture, () => "") : "";
  const mine = computer === "Mac" ? (chip === "x86" ? "mac-x86" : "mac-arm") : computer.toLowerCase();
  $(`[data-for="${mine}"]`)?.classList.replace("line", "solid");
}

/** Runs once, when the element is about to be seen. */
function near(el: Element, run: () => void, margin = "0px 0px -12% 0px"): void {
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    run();
  }, { rootMargin: margin });
  io.observe(el);
}
for (const el of all("main > section:not(.hero, .last, .demo) > *, .demo-head, .screen, .last > :not(canvas)")) {
  // What is already on screen when the page opens stays put.
  if (el.getBoundingClientRect().top < innerHeight) continue;
  el.classList.add("soon");
  near(el, () => el.classList.add("here"));
}

/* Pixels */

/** Fills a canvas with a pattern, one cell per pixel. Drawn again when its width changes. */
function pixels(canvas: HTMLCanvasElement, cell: number, at: (x: number, y: number, w: number, h: number) => number): () => void {
  let width = 0;
  const draw = () => {
    const w = Math.max(1, Math.round(canvas.clientWidth / cell));
    const h = Math.max(1, Math.round(canvas.clientHeight / cell));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(w, h);
    const px = new Uint32Array(img.data.buffer);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y, w, h) > BAYER[(y & 7) * 8 + (x & 7)]) px[y * w + x] = 0xffededed;
    ctx.putImageData(img, 0, 0);
  };
  new ResizeObserver(() => {
    if (width === canvas.clientWidth) return;
    width = canvas.clientWidth;
    draw();
  }).observe(canvas);
  return draw;
}

for (const c of all<HTMLCanvasElement>("[data-tile]")) {
  const f = field(Number(c.dataset.tile));
  pixels(c, 1, (x, y, w, h) => f((x + 0.5) / w, (y + 0.5) / h) * 0.9 + 0.08);
}

// Three bars against one frame of the screen, 16.7 milliseconds.
const SPAN = 18.6;
for (const c of all<HTMLCanvasElement>("[data-bar]")) {
  const ms = Number(c.dataset.bar);
  let shown = calm() ? 1 : 0;
  const draw = pixels(c, 2, (x, _y, w) => {
    const t = (x / w) * SPAN;
    if (Math.abs(x - Math.round((16.7 / SPAN) * w)) < 0.5) return 1;
    if (t > ms * shown) return 0;
    return 0.16 + 0.95 * (t / ms) ** 1.6;
  });
  if (shown) continue;
  near(c, () => {
    const from = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - from) / (420 + ms * 45));
      shown = 1 - (1 - t) ** 3;
      draw();
      if (t < 1) requestAnimationFrame(step);
    };
    step();
  }, "0px 0px -20% 0px");
}

// The name at the foot of every page, setting like the moon: its last bit is already below the edge.
const word = $<HTMLCanvasElement>("canvas.word");
if (word) void document.fonts.load('100px "Geist Pixel"').then(() => {
  const draw = () => {
    const cell = innerWidth < 720 ? 2 : 3;
    const w = Math.round(word.clientWidth / cell);
    // Nothing to draw on while it is hidden. It is drawn once it has a width again.
    if (!w) return;
    const c = document.createElement("canvas");
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const font = (size: number) => `${size}px "Geist Pixel"`;
    g.font = font(100);
    const box = g.measureText(word.dataset.word!);
    const wide = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
    const size = (100 * w) / wide;
    const up = (box.actualBoundingBoxAscent * size) / 100;
    const h = Math.round(up * 0.83);
    c.width = word.width = w;
    c.height = word.height = h;
    word.style.height = `${h * cell}px`;
    g.font = font(size);
    g.fillText(word.dataset.word!, (box.actualBoundingBoxLeft * size) / 100, up);
    const mask = g.getImageData(0, 0, w, h).data;
    const ctx = word.getContext("2d")!;
    const img = ctx.createImageData(w, h);
    const px = new Uint32Array(img.data.buffer);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (mask[(y * w + x) * 4 + 3] > 127 && 0.95 - 0.78 * (y / h) ** 0.85 > BAYER[(y & 7) * 8 + (x & 7)]) px[y * w + x] = 0xffededed;
    }
    ctx.putImageData(img, 0, 0);
  };
  let width = 0;
  new ResizeObserver(() => {
    if (width !== word.clientWidth) {
      width = word.clientWidth;
      draw();
    }
  }).observe(word);
});

/* The front page */

const first = $<HTMLCanvasElement>("#scene");
if (first) scene(first, $(".hero-text")!);

// The app, running on this page with the demo's mail.
const screen = $("#screen");
if (screen && innerWidth >= 720) {
  const start = $<HTMLButtonElement>(".screen-start", screen)!;
  const frame = document.createElement("iframe");
  frame.title = "Koel with made-up mail";
  frame.src = "/app?demo";
  // Not before it is asked for: the app takes the keyboard as soon as it opens, and would pull the page to itself.
  const focus = () => {
    frame.focus({ preventScroll: true });
    frame.contentWindow?.focus();
  };
  frame.addEventListener("load", () => setTimeout(() => {
    screen.classList.add("ready");
    focus();
  }, 350));
  start.addEventListener("click", () => {
    if (!frame.isConnected) $("img", screen)!.after(frame);
    screen.classList.add("live");
    focus();
  });
  // Leaving it gives the page its scrolling back.
  screen.addEventListener("pointerleave", () => {
    if (!screen.classList.contains("live")) return;
    screen.classList.remove("live");
    if (document.activeElement === frame) frame.blur();
    start.querySelector("span")!.textContent = "Carry on";
  });
}

for (const box of all("[data-profiles]")) {
  box.dataset.now = "work";
  const buttons = all<HTMLButtonElement>("[data-p]", box);
  let touched = false;
  const pick = (p: string) => {
    box.dataset.now = p;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.p === p));
  };
  for (const b of buttons) b.addEventListener("click", () => {
    touched = true;
    pick(b.dataset.p!);
  });
  // Shows once by itself that there is something to switch.
  if (!calm()) near(box, () => setTimeout(() => {
    if (touched) return;
    pick("home");
    setTimeout(() => !touched && pick("all"), 1900);
  }, 1500));
}

for (const box of all("[data-type]")) {
  if (calm()) continue;
  const lines = box.dataset.type!.split(";").map((l) => l.split("|"));
  const typed = $(".typed", box)!;
  const answer = $(".answer span", box)!;
  let seen = false;
  new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(box);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void (async () => {
    for (let n = 1; ; n = (n + 1) % lines.length) {
      await wait(2600);
      while (!seen || document.hidden) await wait(400);
      const [text, means] = lines[(n + 1) % lines.length];
      for (let i = typed.textContent!.length; i >= 0; i--) {
        typed.textContent = typed.textContent!.slice(0, i);
        await wait(16);
      }
      answer.textContent = "When?";
      await wait(260);
      for (let i = 1; i <= text.length; i++) {
        typed.textContent = text.slice(0, i);
        await wait(38 + Math.random() * 55);
      }
      answer.textContent = means;
    }
  })();
}

// The same vault twice: as you see it, and as the server does.
for (const pre of all("[data-cipher]")) {
  const lines = $("[data-plain]")!.textContent!.split("\n");
  const SET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const pick = () => SET[Math.floor(Math.random() * SET.length)];
  const ruler = document.createElement("span");
  ruler.textContent = "0".repeat(20);
  pre.append(ruler);
  const fits = Math.floor((pre.clientWidth * 20) / ruler.getBoundingClientRect().width);
  const long = Math.max(24, Math.min(200, fits || 60));
  const secret = lines.map(() => Array.from({ length: long }, pick).join(""));
  const show = (edge: number) => (pre.textContent = lines.map((l, y) => {
    let out = "";
    for (let x = 0; x < long; x++) {
      const k = edge - x - y * 2;
      out += k < 0 ? (l[x] ?? " ") : k < 7 ? pick() : secret[y][x];
    }
    return out.trimEnd();
  }).join("\n"));
  const end = long + lines.length * 2 + 8;
  if (calm()) {
    show(end);
    continue;
  }
  show(0);
  near(pre, () => {
    const from = performance.now() + 700;
    const step = () => {
      const edge = Math.max(0, (performance.now() - from) / 26);
      show(edge);
      if (edge < end) setTimeout(step, 33);
    };
    step();
  }, "0px 0px -25% 0px");
}

/* Tabs and copying */

for (const box of all("[data-tabs]")) {
  const tabs = all<HTMLButtonElement>("[role=tab]", box);
  const pick = (t: HTMLButtonElement, focus = false) => {
    for (const x of tabs) {
      const on = x === t;
      x.setAttribute("aria-selected", String(on));
      x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute("aria-controls")!)!.hidden = !on;
    }
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pick(t));
    t.addEventListener("keydown", (e) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (by) pick(tabs[(i + by + tabs.length) % tabs.length], true);
    });
  });
}

for (const box of all(".code")) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "Copy";
  b.addEventListener("click", () => void navigator.clipboard.writeText($("pre", box)!.textContent!).then(() => {
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = "Copy"), 1600);
  }));
  box.classList.add("copy");
  box.append(b);
}
