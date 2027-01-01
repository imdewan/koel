/**
 * Draws the pictures at the top of Koel's own emails, from the same dots as the pages. Run it after changing one:
 * `node scripts/letters.ts`. Mail programs scale pictures as they like, so every dot is eight pixels wide.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { type Board, EYE, face, hash, letter, noise, smooth } from "../site/dots.ts";
import { BAYER, BIRD_SIZE, bird } from "../src/lib/dither.ts";

const [W, H, DOT] = [280, 112, 8];

function png({ w, h, lum }: Board): Buffer {
  const long = (w * DOT) / 8 + 1;
  const rows = Buffer.alloc(long * h * DOT);
  for (let y = 0; y < h * DOT; y++) for (let x = 0; x < w * DOT; x++) {
    const [cx, cy] = [(x / DOT) | 0, (y / DOT) | 0];
    if (lum[cy * w + cx] > BAYER[(cy & 7) * 8 + (cx & 7)]) rows[y * long + 1 + (x >> 3)] |= 128 >> (x & 7);
  }
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w * DOT, 0);
  head.writeUInt32BE(h * DOT, 4);
  // One bit for each pixel, and two colours to choose from.
  head.set([1, 3, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("PLTE", Buffer.from([10, 10, 10, 237, 237, 237])), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const put = ({ w, h, lum }: Board, x: number, y: number, v: number) => {
  if (x >= 0 && y >= 0 && x < w && y < h) lum[y * w + x] = v;
};
const each = (b: Board, paint: (x: number, y: number) => number | null) => {
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
    const v = paint(x, y);
    if (v !== null) b.lum[y * b.w + x] = v;
  }
};
const lit = (u: number, v: number) => face(u, v) * (1.06 - 0.94 * smooth(0.72, 1.62, Math.hypot(u + 0.36, v + 0.4)));

function moon(b: Board, cx: number, cy: number, r: number, glow: number): void {
  each(b, (x, y) => {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d < r) return Math.max(0.1, lit((x + 0.5 - cx) / r, (y + 0.5 - cy) / r));
    return glow * Math.exp(-(d - r) / (r * 0.24));
  });
}
function stars(b: Board, many: number): void {
  for (let n = 0; n < many; n++) {
    const [x, y] = [Math.floor(hash(n * 3.7 + 1) * b.w), Math.floor(hash(n * 9.1 + 4) * b.h * 0.74)];
    if (b.lum[y * b.w + x] < 0.02) put(b, x, y, 1);
  }
}
/** A branch that comes in from the left. */
function branch(b: Board, end: number, height: number): void {
  for (let x = 0; x < end; x++) {
    const mid = height + 3 * Math.sin(x * 0.03 + 0.6);
    const half = 3.6 * (1 - 0.7 * (x / end));
    for (let y = Math.floor(mid - half); y <= mid + half; y++) put(b, x, y, 0.62 - 0.14 * (y - mid) + 0.25 * (noise(x / 7, y) - 0.5));
  }
}
function koel(b: Board, left: number, top: number, s: number): void {
  for (let y = 0; y < BIRD_SIZE * s; y++) for (let x = 0; x < BIRD_SIZE * s; x++) {
    const v = bird[Math.floor((y + 0.5) / s) * BIRD_SIZE + Math.floor((x + 0.5) / s)];
    if (v >= 0) put(b, left + x, top + y, v);
  }
}

const pictures: Record<string, (b: Board) => void> = {
  /** The koel looks out for mail that comes to it across the moon. */
  moon(b) {
    moon(b, 204, 54, 42, 0.3);
    stars(b, 30);
    const at = (k: number): [number, number] => [112 + k * 172, 50 - 26 * Math.sin(k * 2.5) + k * 20];
    for (let k = 0.02; k < 1; k += 0.0292) {
      const [x, y] = at(k).map(Math.round);
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) put(b, x + i, y + j, b.lum[y * b.w + x] > 0.3 ? 0 : 1);
    }
    branch(b, 128, 86);
    koel(b, 22, 8, 0.88);
    for (const k of [0.2, 0.56, 0.9]) letter(b, ...at(k));
  },
  /** A key with a koel for a hole. */
  key(b) {
    const [r, cx, cy, thick] = [44, 62, 56, 8];
    const metal = (x: number, y: number, k: number) => 0.2 + 0.78 * k + 0.16 * (noise(x / 11, y / 3) - 0.5);
    const shaft = (x: number, y: number) => metal(x, y, Math.max(0, 1 - Math.abs((y - cy + thick) / (thick * 2) - 0.3) * 1.55));
    each(b, (x, y) => {
      const [u, v] = [(x + 0.5 - cx) / r, (y + 0.5 - cy) / r];
      if (Math.hypot(u, v) < 1) {
        const s = r / 84;
        const [gx, gy] = [Math.floor((x + 0.5 - cx) / s + 64), Math.floor((y + 0.5 - cy) / s + 62)];
        const inside = gx >= 0 && gy >= 0 && gx < BIRD_SIZE && gy < BIRD_SIZE && bird[gy * BIRD_SIZE + gx] >= 0;
        return inside && Math.hypot(gx - EYE.x, gy - EYE.y) > 3.4 ? 0 : lit(u, v);
      }
      if (x > cx && x < 262 && y >= cy - thick && y < cy + thick && (x < 254 || Math.abs(y + 0.5 - cy) < 262 - x)) return shaft(x, y);
      for (const c of [cx + r + 2, cx + r + 13]) if (x >= c && x < c + 6 && Math.abs(y + 0.5 - cy) < 14) return metal(x, y, Math.max(0.05, 1 - Math.abs((y - cy) / 28 + 0.2) * 1.6));
      for (const [n, c] of [156, 190, 224].entries()) if (x >= c && x < c + 22 && y >= cy + thick) {
        const long = 30 * (1 - 0.34 * +(Math.floor((x - c) / 7.4) === [2, 0, 1][n]));
        if (y < cy + thick + long) return metal(x, y, 0.62 - 0.45 * ((y - cy - thick) / 30) + (x < c + 2 ? 0.25 : x > c + 19 ? -0.3 : 0));
      }
      return null;
    });
  },
  /** A closed lock in front of the moon. */
  lock(b) {
    moon(b, 140, 56, 50, 0.3);
    for (let i = 0; i < b.lum.length; i++) b.lum[i] *= 0.42;
    stars(b, 34);
    const [cx, top, wide, tall, r] = [140, 50, 50, 38, 18];
    each(b, (x, y) => {
      const dx = x + 0.5 - cx;
      const arch = (grow: number) => {
        const d = y < top - 12 ? Math.hypot(dx, y + 0.5 - (top - 12)) : Math.abs(dx);
        return y < top && d < r + grow && d > r - 7 - grow;
      };
      const body = (grow: number) => Math.abs(dx) < wide / 2 + grow && y >= top - grow && y < top + tall + grow && !(Math.abs(dx) > wide / 2 + grow - 2 && (y < top - grow + 2 || y >= top + tall + grow - 2));
      if (body(0)) {
        const hole = Math.hypot(dx, y - top - 14) < 5 || (Math.abs(dx) < 2.2 && y > top + 14 && y < top + 28);
        return hole ? 0 : 1.2 - 0.5 * ((y - top) / tall) - 0.3 * ((dx + wide / 2) / wide);
      }
      if (arch(0)) return dx < 0 ? 1.1 - 0.3 * (Math.abs(dx) / r) : 0.72;
      // A dark line all around keeps it apart from the moon.
      return body(3) || arch(3) ? 0 : null;
    });
  },
  /** The branch without the koel. */
  gone(b) {
    moon(b, 204, 70, 34, 0.26);
    each(b, (x, y) => (y > 92 + 5 * Math.sin(x * 0.03 + 1) + 2 * Math.sin(x * 0.11) ? 0 : null));
    stars(b, 30);
    branch(b, 128, 64);
  },
};

mkdirSync("public/mail", { recursive: true });
for (const [name, paint] of Object.entries(pictures)) {
  const b: Board = { w: W, h: H, lum: new Float32Array(W * H) };
  paint(b);
  const file = png(b);
  writeFileSync(`public/mail/${name}.png`, file);
  console.log(`public/mail/${name}.png`, `${(file.length / 1024).toFixed(1)} KB`);
}
