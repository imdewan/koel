import { BAYER, calm, field } from "../src/lib/dither.ts";
import * as piece from "./pieces.ts";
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
for (const el of all("main > section:not(.hero, .demo) > *, .demo > *")) {
  // What is already on screen when the page opens stays put.
  if (el.getBoundingClientRect().top < innerHeight) continue;
  el.classList.add("soon");
  near(el, () => el.classList.add("here"));
}

// The large headings come out of the same dots as the pictures.
if (!calm()) {
  const steps = 12;
  let frames = "";
  for (let n = 0; n <= steps; n++) {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const g = c.getContext("2d")!;
    for (let i = 0; i < 64; i++) if (BAYER[i] < n / steps) g.fillRect(i & 7, i >> 3, 1, 1);
    frames += `${((n / steps) * 100).toFixed(2)}%{-webkit-mask-image:url(${c.toDataURL()});mask-image:url(${c.toDataURL()})}`;
  }
  const style = document.createElement("style");
  style.textContent = `@keyframes dots{${frames}}.js .dotted{opacity:0}.js .dotted.here{opacity:1;-webkit-mask-size:16px 16px;mask-size:16px 16px;image-rendering:pixelated;animation:dots .75s linear both}`;
  document.head.append(style);
  for (const h of all("main > section h2")) {
    if (h.getBoundingClientRect().top < innerHeight) continue;
    h.classList.replace("soon", "dotted") || h.classList.add("dotted");
    near(h, () => h.classList.add("here"));
    h.addEventListener("animationend", () => h.classList.remove("dotted", "here"), { once: true });
  }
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

// Three bars against one frame of the screen, 16.7 milliseconds. They run side by side, 130 times slower than they are.
const SPAN = 18.6;
const FRAME = 16.7;
const bars = $(".bars");
if (bars) {
  /** Milliseconds since the key was pressed. */
  let ms = calm() ? SPAN : 0;
  const rows = all<HTMLCanvasElement>("[data-bar]", bars).map((c) => {
    const takes = Number(c.dataset.bar);
    const said = $("b", c.parentElement!)!;
    const draw = pixels(c, 2, (x, y, w) => {
      const t = (x / w) * SPAN;
      const line = Math.round((FRAME / SPAN) * w);
      // The line gives a short knock when the frame is over.
      if (Math.abs(x - line) < (ms > FRAME && ms < FRAME + 1.2 ? 2.5 : 0.5)) return 1;
      if (t > Math.min(ms, takes)) return 0;
      const end = ms < takes ? 0.8 * Math.max(0, 1 - (ms - t) / 1.4) : 0;
      return 0.16 + 0.95 * (t / takes) ** 1.6 + end * (0.5 + 0.5 * Math.sin(y * 2.1 + ms * 9));
    });
    return () => {
      draw();
      said.textContent = `${Math.min(takes, Math.floor(ms))} ms`;
    };
  });
  let running = false;
  const play = () => {
    if (running || calm()) return;
    running = true;
    const from = performance.now();
    const step = () => {
      ms = (performance.now() - from) / 130;
      if (ms > SPAN) ms = SPAN;
      for (const r of rows) r();
      if (ms < SPAN) requestAnimationFrame(step);
      else running = false;
    };
    step();
  };
  if (!calm()) {
    for (const r of rows) r();
    near(bars, play, "0px 0px -30% 0px");
    bars.addEventListener("pointerenter", (e) => e.pointerType === "mouse" && ms >= SPAN && play());
  }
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
    if (!frame.isConnected) $("picture", screen)!.after(frame);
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

const streams = $<HTMLCanvasElement>(".streams");
if (streams) piece.streams(streams, () => {
  const left = streams.getBoundingClientRect().left;
  const boxes = all(".works li").map((li) => li.getBoundingClientRect());
  // On a phone the names stand in rows, and the lanes start under the lowest full one.
  const low = innerWidth < 720 ? boxes.slice(3, 6) : boxes;
  return low.map((b) => b.left - left + b.width / 2);
});

for (const box of all("[data-profiles]")) {
  const sky = piece.sky($<HTMLCanvasElement>(".sky", box)!);
  box.dataset.now = "work";
  const buttons = all<HTMLButtonElement>("[data-p]", box);
  let touched = false;
  const pick = (p: string) => {
    box.dataset.now = p;
    sky(p as piece.Sky);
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
    setTimeout(() => !touched && pick("all"), 3600);
  }, 1500));
}

for (const box of all("[data-type]")) {
  const today = new Date();
  // It starts at the time it is, and the first answer in the box is 3 in the afternoon.
  const clock = piece.clock($<HTMLCanvasElement>(".clock", box.parentElement!)!, calm() ? 900 : today.getHours() * 60 + today.getMinutes());
  if (calm()) continue;
  const turn = (to: string) => {
    const now = new Date();
    clock(to.startsWith("+") ? now.getHours() * 60 + now.getMinutes() + Number(to) : Number(to));
  };
  near(box, () => turn("900"));
  const lines = box.dataset.type!.split(";").map((l) => l.split("|"));
  const typed = $(".typed", box)!;
  const answer = $(".answer span", box)!;
  let seen = false;
  new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(box);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void (async () => {
    for (let n = 1; ; n = (n + 1) % lines.length) {
      await wait(3400);
      while (!seen || document.hidden) await wait(400);
      const [text, means, at] = lines[(n + 1) % lines.length];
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
      turn(at);
    }
  })();
}

for (const c of all<HTMLCanvasElement>(".thread")) {
  const play = piece.thread(c);
  const box = c.parentElement!;
  const brief = $(".brief", box)!;
  if (calm()) continue;
  brief.classList.add("later");
  near(box, () => {
    play();
    setTimeout(() => brief.classList.remove("later"), 1500);
  }, "0px 0px -25% 0px");
}

// Nothing happens here until somebody presses the button, which is how the app does it too.
for (const box of all("[data-ask]")) {
  const clear = piece.pile($<HTMLCanvasElement>(".pile", box)!, 27);
  const line = $("[aria-live]", box)!;
  const button = $("button", box)!;
  const before = [line.textContent!, button.textContent!];
  let gone = false;
  button.addEventListener("click", () => {
    gone = !gone;
    clear(gone);
    button.classList.toggle("solid", !gone);
    button.classList.toggle("line", gone);
    [line.textContent, button.textContent] = gone ? ["Done. 27 newsletters are out of your inbox.", "Undo"] : before;
  });
}

for (const box of all("[data-sort]")) {
  const bins = all(".bins li", box);
  piece.sorter($<HTMLCanvasElement>(".sorter", box)!, (lane) => bins[lane].animate([{ background: "#333" }, { background: "transparent" }], { duration: 900, easing: "ease-out" }));
}

for (const list of all(".senders")) {
  const marks = all<HTMLCanvasElement>("[data-stamp]", list).map((c, n) => piece.stamp(c, c.dataset.stamp!, 24, c.dataset.false === undefined, n * 7 + 3));
  if (calm()) continue;
  const rows = all("li", list);
  for (const li of rows) li.classList.add("unchecked");
  near(list, () => marks.forEach((check, n) => {
    check(n * 0.55);
    setTimeout(() => rows[n].classList.remove("unchecked"), n * 550 + 1000);
  }), "0px 0px -25% 0px");
}

// The boxes you tick are the bits of the key.
for (const box of all(".key")) {
  const canvas = $<HTMLCanvasElement>("canvas", box)!;
  const words = all("span", box);
  const ticks = all<HTMLInputElement>("[data-bit]");
  const bits = () => ticks.map((x) => x.checked);
  const say = () => ticks.forEach((x, n) => words[n].classList.toggle("off", !x.checked));
  const key = piece.key(canvas, bits(), (places) => places.forEach((x, n) => (words[n].style.left = `${x * 100}%`)));
  const cut = () => {
    say();
    key.cut(bits());
  };
  say();
  for (const x of ticks) x.addEventListener("change", cut);
  if (!calm()) near(box, () => {
    key.show();
    setTimeout(cut, 900);
  }, "0px 0px -20% 0px");
  // The same boxes, ticked on the key itself.
  const at = (e: PointerEvent | MouseEvent) => ticks[key.over(e.clientX, e.clientY)];
  canvas.addEventListener("pointermove", (e) => (canvas.style.cursor = at(e) && !at(e).disabled ? "pointer" : ""));
  canvas.addEventListener("click", (e) => at(e)?.click());
}

for (const c of all<HTMLCanvasElement>(".listener")) {
  const answer = piece.listener(c);
  for (const d of all<HTMLDetailsElement>(".faq details")) d.addEventListener("toggle", () => d.open && answer());
}

// Five commands, typed in front of you. The whole text is there from the start, for copying and for reading aloud.
for (const box of all("[data-run]")) {
  if (calm()) continue;
  const pre = $("pre", box)!;
  const text = pre.textContent!;
  const shown = document.createElement("span");
  const rest = document.createElement("span");
  const caret = document.createElement("i");
  rest.className = "unseen";
  pre.replaceChildren(shown, caret, rest);
  const show = (n: number) => {
    shown.textContent = text.slice(0, n);
    rest.textContent = text.slice(n);
  };
  show(0);
  box.classList.add("typing");
  near(box, () => {
    let n = 0;
    const step = () => {
      show(++n);
      if (n < text.length) return void setTimeout(step, text[n - 1] === "\n" ? 340 : 20 + Math.random() * 26);
      setTimeout(() => {
        pre.textContent = text;
        box.classList.remove("typing");
      }, 700);
    };
    setTimeout(step, 500);
  }, "0px 0px -25% 0px");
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
      out += k <= 0 ? (l[x] ?? " ") : k < 7 ? pick() : secret[y][x];
    }
    return out.trimEnd();
  }).join("\n"));
  const end = long + lines.length * 2 + 8;
  const shut = piece.lock($<HTMLCanvasElement>(".lock", pre.parentElement!)!);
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
      else shut();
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
