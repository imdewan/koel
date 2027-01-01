import { BAYER, calm } from "../src/lib/dither.ts";

/** What every picture around the app is made of: one brightness per cell, turned into black and white by one pattern. */

export const INK = 0xffffffff;
/** The same a little softer, next to text. */
const SOFT = 0xffededed;
export const hash = (n: number): number => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Soft random hills, for the marks on the moon and the shore. */
export function noise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(0, 1, x - xi);
  const v = smooth(0, 1, y - yi);
  const at = (i: number, j: number) => hash(i * 1.7 + j * 57.3 + 3.1);
  return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
}

/** The middle of the eye in the bird's own picture. */
export const EYE = { x: 95.5, y: 36.5 };

export const LW = 17;
export const LH = 12;
/** 1 is the outline, 0 the paper. */
export const LETTER = Uint8Array.from({ length: LW * LH }, (_, i) => {
  const x = i % LW;
  const y = (i / LW) | 0;
  const m = (LW - 1) / 2;
  return x === 0 || y === 0 || x === LW - 1 || y === LH - 1 || (y <= 6 && Math.ceil((m - Math.abs(x - m)) / 1.5) === y) ? 1 : 0;
});

/**
 * The near side of the moon, on a disc from -1 to 1. The dark seas: middle, half width, half height, depth.
 * From the top left: Imbrium, Procellarum, Humorum, Nubium, then Serenitatis, Tranquillitatis, Crisium,
 * Fecunditatis, Nectaris, Frigoris and Vaporum.
 */
const SEAS = [
  [-0.27, -0.5, 0.31, 0.27, 1], [-0.64, -0.12, 0.24, 0.44, 0.85], [-0.57, 0.42, 0.12, 0.12, 0.95], [-0.24, 0.38, 0.24, 0.17, 0.8],
  [0.26, -0.44, 0.19, 0.17, 1], [0.43, -0.15, 0.23, 0.18, 1], [0.77, -0.29, 0.085, 0.125, 1.1], [0.7, 0.1, 0.13, 0.2, 0.85],
  [0.5, 0.25, 0.1, 0.1, 0.85], [0.02, -0.83, 0.44, 0.045, 0.6], [0.04, -0.2, 0.11, 0.08, 0.6],
];
/** Craters: middle, size, and how far their bright dust was thrown. */
const CRATERS: number[][] = [
  [-0.13, 0.7, 0.05, 0.9], [-0.33, -0.15, 0.052, 0.32], [-0.6, -0.13, 0.03, 0.2], [-0.67, -0.4, 0.026, 0.14], [-0.1, -0.8, 0.045, 0],
  [0.05, 0.13, 0.055, 0], [0.04, 0.24, 0.045, 0], [-0.08, 0.86, 0.075, 0], [0.34, 0.47, 0.05, 0], [0.45, -0.72, 0.04, 0], [0.62, -0.55, 0.045, 0],
  ...Array.from({ length: 70 }, (_, n) => {
    const a = hash(n + 0.7) * Math.PI * 2;
    const d = Math.sqrt(hash(n + 41.3)) * 0.93;
    return [Math.cos(a) * d, Math.sin(a) * d, 0.012 + 0.032 * hash(n + 9.9) ** 2.4, 0];
  }),
];

/** Brightness of the full moon's face at one place, before any light falls on it. */
export function face(u: number, t: number): number {
  // The coasts are ragged, so the place is nudged about before the seas are looked up.
  const x = u + (noise(u * 7 + 3, t * 7 + 8) - 0.5) * 0.15 + (noise(u * 17, t * 17 + 5) - 0.5) * 0.06;
  const y = t + (noise(u * 7 + 13, t * 7 + 1) - 0.5) * 0.15 + (noise(u * 17 + 7, t * 17) - 0.5) * 0.06;
  let sea = 0;
  for (const [sx, sy, sw, sh, deep] of SEAS) sea = Math.max(sea, deep * (1 - smooth(0.72, 1.12, Math.hypot((x - sx) / sw, (y - sy) / sh))));
  let v = 0.97 - 0.43 * sea - 0.12 * noise(u * 11 + 5, t * 11 + 2) - 0.07 * noise(u * 27, t * 27 + 9);
  for (const [cx, cy, size, rays] of CRATERS) {
    const dx = u - cx;
    const dy = t - cy;
    const d = Math.hypot(dx, dy) / size;
    if (rays && d < rays / size) {
      const a = Math.atan2(dy, dx);
      const beam = Math.max(0, Math.sin(a * 5 + cx * 40) * 0.6 + Math.sin(a * 11 + cy * 30) * 0.5) ** 1.5;
      v += 0.32 * beam * (1 - (d * size) / rays) ** 1.4;
    }
    if (d > 1.35) continue;
    // Light comes from the upper left: the wall nearest to it lies in shade and the far one is lit.
    const slope = (dx + dy) / (Math.SQRT2 * size);
    v += d < 1 ? -0.2 * (1 - d * d) + 0.34 * slope * d : -0.26 * slope * (1 - smooth(1, 1.35, d));
  }
  return v;
}

/* One small picture that moves */

export type Board = {
  w: number;
  h: number;
  /** Brightness of every cell, from 0 to 1. Empty before each picture. */
  lum: Float32Array;
};

/**
 * Runs a picture in a canvas, `cell` page pixels to a cell. `paint` says whether there is more to come. When there
 * is not, when nobody can see it, or when the tab is hidden, nothing runs at all. `wake` starts it again.
 */
export function stage(canvas: HTMLCanvasElement, cell: number, paint: (b: Board, t: number) => boolean | void): { wake(): void } {
  const ctx = canvas.getContext("2d")!;
  const board: Board = { w: 0, h: 0, lum: new Float32Array(0) };
  let img: ImageData | null = null;
  let frame = 0;
  let last = 0;
  let seen = false;
  let dirty = true;
  const draw = (t: number): boolean => {
    const { w, h, lum } = board;
    if (!img) return false;
    lum.fill(0);
    const more = !!paint(board, t);
    const px = new Uint32Array(img.data.buffer);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = lum[y * w + x] > BAYER[(y & 7) * 8 + (x & 7)] ? SOFT : 0;
    ctx.putImageData(img, 0, 0);
    return more;
  };
  const step = () => {
    frame = 0;
    if (!seen || document.hidden) return void (dirty = true);
    const t = performance.now() / 1000;
    // Thirty pictures a second is plenty for something this coarse.
    if (t - last > 0.03) {
      last = t;
      dirty = draw(t);
    }
    if (dirty) frame = requestAnimationFrame(step);
  };
  const wake = () => {
    dirty = true;
    if (!frame) frame = requestAnimationFrame(step);
  };
  new ResizeObserver(() => {
    const w = Math.round(canvas.clientWidth / cell);
    const h = Math.round(canvas.clientHeight / cell);
    if (!w || !h || (w === board.w && h === board.h)) return;
    canvas.width = board.w = w;
    canvas.height = board.h = h;
    board.lum = new Float32Array(w * h);
    img = ctx.createImageData(w, h);
    // At once, so that a new size never shows an empty picture.
    dirty = draw(performance.now() / 1000);
    if (dirty) wake();
  }).observe(canvas);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen && dirty) wake();
  }, { rootMargin: "40px" }).observe(canvas);
  document.addEventListener("visibilitychange", () => dirty && wake());
  return { wake };
}

/** A value on its way to another one. Without motion it is there at once. */
export function glide(value: number, seconds: number): { to(next: number, t: number): void; at(t: number): number; moving(t: number): boolean } {
  let from = value;
  let end = value;
  let began = -99;
  const at = (t: number) => (calm() ? end : from + (end - from) * smooth(0, 1, (t - began) / seconds));
  return {
    at,
    to(next, t) {
      if (next === end) return;
      from = at(t);
      end = next;
      began = t;
    },
    moving: (t) => !calm() && t - began < seconds,
  };
}

/** Lays one letter down, its middle at this place. Its paper hides what is behind it. */
export function letter({ w, h, lum }: Board, cx: number, cy: number, keep = (_x: number, _y: number): boolean => true): void {
  const x0 = Math.round(cx - LW / 2);
  const y0 = Math.round(cy - LH / 2);
  for (let j = 0; j < LH; j++) for (let i = 0; i < LW; i++) {
    const x = x0 + i;
    const y = y0 + j;
    if (x >= 0 && y >= 0 && x < w && y < h && keep(x, y)) lum[y * w + x] = LETTER[j * LW + i];
  }
}
