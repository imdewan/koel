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
export function tile(seed: number, cells = 20, dark = false): string {
  const key = `${seed}:${cells}:${dark}`;
  let url = tiles.get(key);
  if (url) return url;
  const c = document.createElement("canvas");
  c.width = c.height = cells;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(cells, cells);
  const px = new Uint32Array(img.data.buffer);
  const f = field(seed);
  const on = dark ? 0xfffafafa : 0xff0a0a0a;
  const off = dark ? 0xff262626 : 0xffe6e6e6;
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) px[y * cells + x] = f((x + 0.5) / cells, (y + 0.5) / cells) > BAYER[(y & 7) * 8 + (x & 7)] ? on : off;
  ctx.putImageData(img, 0, 0);
  url = c.toDataURL();
  tiles.set(key, url);
  return url;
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
