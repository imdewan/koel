import { BIRD, BIRD_SIZE } from "../brand/bird.ts";

/** Ordered dithering: a grey level becomes a pattern of black and white cells. The look of the whole app. */
export const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

const CODE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Brightness per cell, or -1 outside the bird. */
export const bird = Float32Array.from(BIRD, (c) => (c === "." ? -1 : CODE.indexOf(c) / 63));
export { BIRD_SIZE };

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A grey field that is different for every seed: a slope, a glow, a wave or a horizon. */
export function field(seed: number): (x: number, y: number, t?: number) => number {
  const r = rng(seed);
  const kind = Math.floor(r() * 4);
  const a = r() * Math.PI * 2;
  const cx = 0.25 + r() * 0.5;
  const cy = 0.25 + r() * 0.5;
  const f = 1 + r() * 1.6;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return (x, y, t = 0) => {
    const u = (x - 0.5) * cos + (y - 0.5) * sin;
    if (kind === 0) return 0.5 + u * 1.15 + Math.sin(t) * 0.08;
    if (kind === 1) return 1.12 - Math.hypot(x - cx, y - cy) * (1.7 + Math.sin(t) * 0.15);
    if (kind === 2) return 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * f + a + t);
    const hill = cy + 0.16 * Math.sin(x * 5 * f + a + t * 0.6);
    return y > hill ? 0.12 + (y - hill) * 0.9 : 0.95 - (hill - y) * 0.9;
  };
}

const tiles = new Map<string, string>();

/** A small dithered square that stands for a profile, an account or a person. */
export function tile(seed: number, cells = 20, dark = false, color = ""): string {
  const key = `${seed}:${cells}:${dark}:${color}`;
  let url = tiles.get(key);
  if (url) return url;
  const c = document.createElement("canvas");
  c.width = c.height = cells;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(cells, cells);
  const px = new Uint32Array(img.data.buffer);
  const f = field(seed);
  const on = color ? bytes(color) : dark ? 0xfffafafa : 0xff0a0a0a;
  const off = dark ? 0xff262626 : 0xffe6e6e6;
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) px[y * cells + x] = f((x + 0.5) / cells, (y + 0.5) / cells) > BAYER[(y & 7) * 8 + (x & 7)] ? on : off;
  ctx.putImageData(img, 0, 0);
  url = c.toDataURL();
  tiles.set(key, url);
  return url;
}

/* A letter, an icon or a photo in the same dots */

/** The bytes of a pixel are in the opposite order of a CSS color. */
const bytes = (color: string): number => (0xff000000 | (parseInt(color.slice(5, 7), 16) << 16) | (parseInt(color.slice(3, 5), 16) << 8) | parseInt(color.slice(1, 3), 16)) >>> 0;

/** Two canvas pixels for every pixel on the page, so that a small one can use finer dots. */
const dotOf = (size: number): number => (size < 18 ? 1 : size < 40 ? 2 : 3);

function sheet(cells: number): CanvasRenderingContext2D {
  const c = document.createElement("canvas");
  c.width = c.height = cells;
  return c.getContext("2d", { willReadFrequently: true })!;
}
function printed(key: string, n: number, color: (x: number, y: number) => number): string {
  const ctx = sheet(n);
  const img = ctx.createImageData(n, n);
  const px = new Uint32Array(img.data.buffer);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) px[y * n + x] = color(x, y);
  ctx.putImageData(img, 0, 0);
  const url = ctx.canvas.toDataURL();
  tiles.set(key, url);
  return url;
}

export type Glyph = { letter: string } | { path: string };

/** A letter or a 16 pixel icon, cut out of a tile of dots. The dots keep clear of it, so it can be read when it is small. */
export function glyphTile(glyph: Glyph, seed: number, size: number, dark: boolean, color = ""): string {
  const what = "path" in glyph ? glyph.path : glyph.letter;
  const ready = "path" in glyph || document.fonts.check("650 20px Geist");
  const key = `glyph:${what}:${seed}:${size}:${dark}:${color}:${ready}`;
  const had = tiles.get(key);
  if (had) return had;
  const n = size * 2;
  const dot = dotOf(size);
  const cells = Math.ceil(n / dot);
  const m = sheet(cells);
  if ("path" in glyph) {
    const s = (cells * (size < 30 ? 0.74 : 0.6)) / 16;
    m.translate((cells - 16 * s) / 2, (cells - 16 * s) / 2);
    m.scale(s, s);
    m.lineWidth = size < 30 ? 1.7 : 1.5;
    m.lineCap = m.lineJoin = "round";
    m.stroke(new Path2D(glyph.path));
  } else if (what) {
    m.font = `650 ${Math.round(cells * 0.66)}px Geist, sans-serif`;
    m.textAlign = "center";
    const box = m.measureText(what);
    m.fillText(what, cells / 2, (cells + box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2);
  }
  const alpha = m.getImageData(0, 0, cells, cells).data;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < cells && y < cells && alpha[(y * cells + x) * 4 + 3] > 118;
  const halo = Math.max(1, Math.round(3 / dot));
  const near = (x: number, y: number) => {
    for (let j = -halo; j <= halo; j++) for (let i = -halo; i <= halo; i++) if (at(x + i, y + j)) return true;
    return false;
  };
  const ink = color ? bytes(color) : dark ? 0xfffafafa : 0xff0a0a0a;
  const off = dark ? 0xff262626 : 0xffe6e6e6;
  const over = color || !dark ? 0xffffffff : 0xff0a0a0a;
  const f = field(seed);
  const least = size < 18 ? 0.66 : 0.4;
  return printed(key, n, (x, y) => {
    const gx = Math.floor(x / dot), gy = Math.floor(y / dot);
    if (at(gx, gy)) return over;
    const bx = Math.floor(x / 3), by = Math.floor(y / 3);
    return near(gx, gy) || least + 0.75 * f((bx * 3 + 1.5) / n, (by * 3 + 1.5) / n) > BAYER[(by & 7) * 8 + (bx & 7)] ? ink : off;
  });
}

const photoKey = (src: string, size: number, dark: boolean, color: string) => `photo:${src.length}:${hashSeed(src)}:${size}:${dark}:${color}`;
/** The same photo again, without waiting for it. */
export const photoReady = (src: string, size: number, dark: boolean, color = ""): string | undefined => tiles.get(photoKey(src, size, dark, color));

/** A photo in dots: light parts are dots on a dark tile, or dark parts on a light one. */
export async function photoTile(src: string, size: number, dark: boolean, color = "", whole = false): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const n = size * 2;
  const dot = size < 40 ? 1 : 2;
  const cells = Math.ceil(n / dot);
  const m = sheet(cells);
  m.fillStyle = "#fff";
  m.fillRect(0, 0, cells, cells);
  m.imageSmoothingQuality = "high";
  // A face fills the tile. A logo is shown whole, with room around it.
  const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
  const s = whole ? (cells * 0.76) / Math.max(w, h) : cells / Math.min(w, h);
  m.drawImage(img, (cells - w * s) / 2, (cells - h * s) / 2, w * s, h * s);
  const data = m.getImageData(0, 0, cells, cells).data;
  const light = new Float32Array(cells * cells);
  for (let i = 0; i < light.length; i++) light[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
  // Spread it from black to white. A dull photo would otherwise be an even grey.
  const sorted = Float32Array.from(light).sort();
  const lo = sorted[Math.floor(sorted.length * 0.03)], hi = sorted[Math.floor(sorted.length * 0.97)];
  const ink = color ? bytes(color) : dark ? 0xfffafafa : 0xff0a0a0a;
  const off = dark ? 0xff262626 : 0xffe6e6e6;
  return printed(photoKey(src, size, dark, color), n, (x, y) => {
    const gx = Math.floor(x / dot), gy = Math.floor(y / dot);
    const v = hi - lo > 0.05 ? (light[gy * cells + gx] - lo) / (hi - lo) : light[gy * cells + gx];
    return (dark ? v : 1 - v) > BAYER[(gy & 7) * 8 + (gx & 7)] ? ink : off;
  });
}

/* Moving between profiles, or in and out of the vault, dissolves through the same pattern. */

let ready = false;
function prepareDissolve(): void {
  if (ready) return;
  ready = true;
  const steps = 16;
  let frames = "";
  for (let s = 0; s <= steps; s++) {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const ctx = c.getContext("2d")!;
    for (let i = 0; i < 64; i++) if (BAYER[i] < s / steps) ctx.fillRect(i & 7, i >> 3, 1, 1);
    frames += `${((s / steps) * 100).toFixed(2)}%{-webkit-mask-image:url(${c.toDataURL()});mask-image:url(${c.toDataURL()})}`;
  }
  const style = document.createElement("style");
  style.textContent = `@keyframes dissolve{${frames}}
::view-transition{pointer-events:none}
::view-transition-group(root){animation:none}
::view-transition-image-pair(root){isolation:auto}
::view-transition-old(root){animation:none;mix-blend-mode:normal}
::view-transition-new(root){mix-blend-mode:normal;-webkit-mask-size:16px 16px;mask-size:16px 16px;image-rendering:pixelated;animation:dissolve .3s linear both}`;
  document.head.append(style);
}

export const calm = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function dissolve(change: () => void): void {
  const doc = document as Document & { startViewTransition?: (fn: () => void | Promise<void>) => { finished: Promise<void> } };
  if (!doc.startViewTransition || calm() || document.hidden) return change();
  prepareDissolve();
  doc.startViewTransition(async () => {
    change();
    // Give React one turn to draw the new state before the browser takes its picture.
    await new Promise((r) => setTimeout(r, 0));
  }).finished.catch(() => {});
}
