import { BIRD_SIZE, bird, calm } from "../src/lib/dither.ts";
import { type Board, EYE, face, glide, hash, LH, LW, letter, noise, smooth, stage } from "./dots.ts";

/**
 * The pictures further down the front page. Each one belongs to the words next to it and shows what they say: mail
 * from everywhere arriving in one app, the sun going down on work, a key that is cut by what you allow. They move
 * once when they are reached, or when something changes, and then stand still.
 */

const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const over = (began: number, t: number, seconds: number) => (calm() ? 1 : between((t - began) / seconds, 0, 1));
const put = ({ w, h, lum }: Board, x: number, y: number, v: number) => {
  if (x >= 0 && y >= 0 && x < w && y < h) lum[y * w + x] = v;
};
/** The moon's face under the light it has in the first picture. */
const lit = (u: number, v: number) => face(u, v) * (1.06 - 0.94 * smooth(0.72, 1.62, Math.hypot(u + 0.36, v + 0.4)));

/* Every provider's mail runs down into the app */

type Post = { lane: number; born: number };
export function streams(canvas: HTMLCanvasElement, from: () => number[]): void {
  const SPEED = 30;
  let key = "";
  /** Every lane as places one cell apart. */
  let lanes: [number, number][][] = [];
  const posts: Post[] = [];
  let next = 0;
  let count = 0;
  let landed = -9;
  const lay = (w: number, h: number) => {
    const starts = from().map((x) => x / 2);
    const now = [w, h, ...starts.map(Math.round)].join();
    if (now === key) return;
    key = now;
    posts.length = 0;
    lanes = starts.map((x0, i) => {
      const x1 = w / 2 + (i - (starts.length - 1) / 2) * 5;
      const out: [number, number][] = [];
      let walked = 0;
      let [px, py] = [x0, 0];
      for (let s = 0; s <= 1; s += 1 / 1600) {
        const x = x0 + (x1 - x0) * smooth(0.06, 0.8, s);
        const y = s * h;
        walked += Math.hypot(x - px, y - py);
        [px, py] = [x, y];
        if (walked >= out.length) out.push([x, y]);
      }
      return out;
    });
  };
  stage(canvas, 2, (b, t) => {
    const { w, h, lum } = b;
    lay(w, h);
    const still = calm();
    const run = still ? 0 : Math.floor(t * 9);
    for (const lane of lanes) for (let i = 0; i < lane.length; i++) if (((i - run) % 5 + 5) % 5 === 0) {
      const [x, y] = lane[i];
      put(b, Math.round(x), Math.round(y), 1);
    }
    if (!still && t > next) {
      // Not the same lane twice in a row, and never two letters on top of each other at the end.
      const lane = (count * 3 + Math.floor(hash(count) * 2)) % lanes.length;
      posts.push({ lane, born: t });
      count++;
      next = t + 1.15 + hash(count + 0.4) * 0.7;
    }
    for (let n = posts.length - 1; n >= 0; n--) {
      const { lane, born } = posts[n];
      const i = Math.floor((t - born) * SPEED * (0.8 + lanes[lane].length / 420));
      if (i >= lanes[lane].length + LH) {
        posts.splice(n, 1);
        landed = t;
        continue;
      }
      const [x, y] = lanes[lane][Math.min(i, lanes[lane].length - 1)];
      letter(b, x, y + Math.max(0, i - lanes[lane].length));
    }
    if (still) for (const [lane, at] of [[1, 0.34], [4, 0.6], [5, 0.2]]) if (lanes[lane]) letter(b, ...lanes[lane][Math.floor(lanes[lane].length * at)]);
    // The top edge of the app lights up for a moment where a letter went in.
    const age = t - landed;
    if (age < 0.9) for (let y = h - 3; y < h; y++) for (let x = 0; x < w; x++) {
      const far = Math.abs(x - w / 2);
      const v = Math.exp(-(((far - age * 210) / 26) ** 2)) * (1 - age / 0.9) * 0.9;
      if (v > lum[y * w + x]) lum[y * w + x] = v;
    }
    return !still;
  });
}

/* Work stops at six */

export type Sky = "work" | "home" | "all";
export function sky(canvas: HTMLCanvasElement): (now: Sky) => void {
  const sun = glide(1, 1.5);
  const moon = glide(0, 1.7);
  let houses: { x: number; w: number; top: number }[] = [];
  let size = 0;
  let asked: Sky | null = null;
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h, lum } = b;
    if (asked) {
      sun.to({ work: 1, home: 0, all: 0.52 }[asked], t);
      moon.to({ work: 0, home: 1, all: 0.9 }[asked], t);
      asked = null;
    }
    if (size !== w) {
      size = w;
      houses = [];
      for (let x = Math.round(w * 0.5), i = 0; x < w; i++) {
        const wide = 11 + Math.floor(hash(i * 3.1 + 2) * 9);
        houses.push({ x, w: wide, top: 0.3 + 0.42 * hash(i * 5.3 + 1) });
        x += wide + (hash(i * 7.7) > 0.6 ? 3 : 1);
      }
    }
    const s = sun.at(t);
    const m = moon.at(t);
    const r = h * 0.25;
    const sx = w * 0.64;
    const sy = h * (1.26 - 0.86 * s);
    const mx = w * 0.27;
    const my = h * (1.34 - 0.96 * m);
    const ground = (x: number) => h * (0.83 + 0.07 * Math.sin(x * 0.045 + 1) + 0.03 * Math.sin(x * 0.13));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - sx;
      const dy = y + 0.5 - sy;
      const d = Math.hypot(dx, dy);
      const low = y / h;
      // Light gathers above the ground, and most of it around the sun. It is gone before the edges of the picture are reached.
      const rim = smooth(0, 0.16, x / w) * smooth(1, 0.86, x / w);
      const sky = smooth(0, 0.3, low);
      let v = rim * ((0.5 * s + 0.3 * m * (1 - s)) * low ** 1.7 + 0.46 * sky * s ** 0.6 * Math.exp(-Math.max(0, d - r) / (h * 0.17)));
      if (d < r) v = 1;
      const u = (x + 0.5 - mx) / r;
      const n = (y + 0.5 - my) / r;
      if (u * u + n * n < 1) v = Math.max(0.1, lit(u, n));
      if (y > ground(x)) v = 0;
      lum[y * w + x] = v;
    }
    // A town that puts its lights out one by one, and a hut where one comes on.
    for (const [i, a] of houses.entries()) {
      const top = Math.round(h * a.top);
      for (let y = top; y < h; y++) for (let x = a.x; x < a.x + a.w; x++) put(b, x, y, 0);
      for (let y = top + 3, j = 0; y < h - 5; y += 5, j++) for (let x = a.x + 2, k = 0; x + 1 < a.x + a.w - 1; x += 4, k++) {
        const own = hash(i * 31.7 + j * 7.3 + k * 3.9);
        if (own > 0.22 && (own > 0.95 || s > 0.16 + own * 0.72)) for (const [p, q] of [[0, 0], [1, 0], [0, 1], [1, 1]]) put(b, x + p, y + q, 1);
      }
    }
    const hut = Math.round(w * 0.1);
    const floor = Math.round(ground(hut + 6));
    for (let y = -13; y <= 2; y++) for (let x = -2; x < 15; x++) if (y > -8 ? x >= 0 && x < 13 : Math.abs(x - 6) < 9 + (y + 7) * 1.5) put(b, hut + x, floor + y, 0);
    if (m > 0.55) for (const [x, y] of [[4, -5], [5, -5], [7, -5], [8, -5], [4, -4], [5, -4], [7, -4], [8, -4], [4, -2], [5, -2], [7, -2], [8, -2]]) put(b, hut + x, floor + y, 1);
    if (m > 0.3) for (const [x, y, k] of [[0.06, 0.2, 0.5], [0.15, 0.08, 0.7], [0.44, 0.16, 0.6], [0.56, 0.34, 0.8], [0.68, 0.1, 0.55], [0.83, 0.2, 0.75], [0.94, 0.07, 0.65]]) if (m > k && s < 0.4) put(b, Math.round(w * x), Math.round(h * y), 1);
    return sun.moving(t) || moon.moving(t);
  });
  return (now) => {
    asked = now;
    wake();
  };
}

/* It comes back when you need it: a moon that is a clock, and a letter that goes round it */

export function clock(canvas: HTMLCanvasElement, minutes: number): (to: number) => void {
  /** Minutes since midnight, always counting on. */
  const time = glide(minutes, 1.9);
  let end = minutes;
  let began = -99;
  let asked: number | null = null;
  let disc: Float32Array | null = null;
  let size = 0;
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h, lum } = b;
    const r = h * 0.43;
    const cx = w / 2;
    const cy = h / 2;
    if (asked !== null) {
      // Forward to that hour, never back.
      end += (((asked - end) % 720) + 720) % 720 || 720;
      time.to(end, t);
      began = t;
      asked = null;
    }
    if (size !== w * h) {
      size = w * h;
      disc = new Float32Array(size);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = (x + 0.5 - cx) / r;
        const v = (y + 0.5 - cy) / r;
        const d = Math.hypot(u, v);
        if (d >= 1) continue;
        const turn = (Math.atan2(v, u) / (Math.PI * 2)) * 12;
        const off = (Math.abs(turn - Math.round(turn)) * Math.PI * 2 * d * r) / 12;
        const long = Math.round(turn) % 3 === 0;
        disc[y * w + x] = d > (long ? 0.78 : 0.85) && d < 0.94 && off < (long ? 1.5 : 0.9) ? 0 : 0.3 + 0.7 * lit(u, v);
      }
    }
    lum.set(disc!);
    const now = time.at(t);
    const hand = (turn: number, long: number, thick: number) => {
      const a = turn * Math.PI * 2 - Math.PI / 2;
      const [ux, uy] = [Math.cos(a), Math.sin(a)];
      for (let y = Math.floor(cy - r); y < cy + r; y++) for (let x = Math.floor(cx - r); x < cx + r; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const along = dx * ux + dy * uy;
        if (along > -r * 0.12 && along < long * r && Math.abs(dx * uy - dy * ux) < thick) put(b, x, y, 0);
      }
    };
    hand(now / 720, 0.5, 2.3);
    hand(now / 60, 0.72, 1.4);
    // The letter leaves to the left, passes behind, and is back when the hands stand still.
    const k = smooth(0, 1, over(began, t, 1.9));
    const a = 0.62 + k * Math.PI * 2;
    const wide = Math.min(r * 1.62, w / 2 - LW / 2 - 1);
    const behind = Math.sin(a) < 0;
    letter(b, cx + Math.cos(a) * wide, cy + Math.sin(a) * r * 0.56 - Math.cos(a) * r * 0.12, (x, y) => !behind || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r + 0.5);
    return time.moving(t);
  });
  return (to) => {
    asked = to;
    wake();
  };
}

/* The long thread: a light passes down the page, and two lines of it stay lit */

export function thread(canvas: HTMLCanvasElement): () => void {
  let began = -1;
  let start = calm();
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h } = b;
    if (start) {
      start = false;
      began = t;
    }
    const k = began < 0 ? 0 : over(began, t, 2.6);
    const beam = k * (h + 16) - 8;
    const rows = Math.floor(h / 5);
    const keep = [Math.round(rows * 0.34), Math.round(rows * 0.71)];
    for (let n = 0; n < rows; n++) {
      const y = n * 5 + 1;
      const first = n % 6 === 0;
      const kept = keep.includes(n) || keep.includes(n - 1);
      const near = k > 0 && k < 1 ? Math.exp(-(((y - beam) / 7) ** 2)) : 0;
      const on = kept && beam > y ? 1 : Math.max(0.3, near);
      if (n % 6 === 5) continue;
      let x = first ? 9 : 0;
      if (first) for (let j = -1; j < 4; j++) for (let i = 0; i < 6; i++) put(b, i, y + j, j === -1 || j === 3 || i === 0 || i === 5 ? 1 : (i + y + j) & 1);
      const end = first ? w * 0.52 : n % 6 === 4 ? w * (0.3 + 0.4 * hash(n)) : w * (0.84 + 0.16 * hash(n * 1.3));
      for (let m = 0; x < end; m++) {
        const word = 4 + Math.floor(hash(n * 13.7 + m * 3.3) * 11);
        for (let i = x; i < Math.min(end, x + word); i++) for (let j = 0; j < 2; j++) put(b, i, y + j, on === 1 || near > 0.4 ? 1 : (i + y + j) & 1);
        x += word + 2;
      }
    }
    return began >= 0 && k < 1;
  });
  return () => {
    start = true;
    wake();
  };
}

/* Ask, then say yes: a pile of letters that stays where it is until somebody does */

export function pile(canvas: HTMLCanvasElement, count: number): (gone: boolean) => void {
  let away = false;
  let asked = false;
  let began = -99;
  const WAVE = 0.045;
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h } = b;
    if (asked) {
      asked = false;
      began = t;
    }
    const perRow = Math.max(1, Math.min(9, Math.floor((w + 7) / (LW + 7))));
    const rows = Math.ceil(count / perRow);
    const [dx, dy] = [(w - LW) / Math.max(1, perRow - 1), Math.min(LH + 9, (h - LH) / Math.max(1, rows - 1))];
    for (let n = 0; n < count; n++) {
      const k = over(began + n * WAVE, t, 0.5);
      // How much of this letter has come apart.
      const loose = began < 0 ? 0 : away ? k : 1 - k;
      if (loose >= 1) continue;
      const x = LW / 2 + (n % perRow) * dx;
      const y = LH / 2 + Math.floor(n / perRow) * dy;
      letter(b, x + Math.round(loose * loose * 10), y, (i, j) => hash(i * 7.3 + j * 31.7 + n) >= loose);
    }
    return began >= 0 && t - began < count * WAVE + 0.6;
  });
  return (gone) => {
    away = gone;
    asked = true;
    wake();
  };
}

/* Mail that sorts itself: letters go into a box, and each comes out on the lane it belongs on */

export function sorter(canvas: HTMLCanvasElement, landed: (lane: number) => void): void {
  const LANES = 3;
  const SPEED = 24;
  const [BW, BH] = [58, 22];
  const posts: { lane: number; born: number }[] = [];
  let [next, count] = [0.4, 0];
  let size = "";
  /** Every lane as places one cell apart, from above the picture to below it. */
  let lanes: [number, number][][] = [];
  let top = 0;
  const lay = (w: number, h: number) => {
    if (size === `${w} ${h}`) return;
    size = `${w} ${h}`;
    posts.length = 0;
    top = Math.round(h * 0.3 - BH / 2);
    const out = top + BH;
    lanes = Array.from({ length: LANES }, (_, lane) => {
      const [x0, x1] = [w / 2 + (lane - 1) * 19, (w * (lane + 0.5)) / LANES];
      const way: [number, number][] = [];
      let [walked, px, py] = [0, w / 2, -LH];
      for (let s = 0; s <= 1; s += 1 / 1600) {
        const y = -LH + s * (h + LH * 1.5);
        const x = y < top + BH / 2 ? w / 2 : x0 + (x1 - x0) * smooth(out, h - 8, y);
        // Inside the box it moves over without anybody seeing it.
        walked += y > out || y < top ? Math.hypot(x - px, y - py) : y - py;
        [px, py] = [x, y];
        if (walked >= way.length) way.push([x, y]);
      }
      return way;
    });
  };
  stage(canvas, 2, (b, t) => {
    const { w, h, lum } = b;
    lay(w, h);
    const still = calm();
    const run = still ? 0 : Math.floor(t * 9);
    for (const way of lanes) for (let i = 0; i < way.length; i++) if (((i - run) % 5 + 5) % 5 === 0) put(b, Math.round(way[i][0]), Math.round(way[i][1]), 1);
    if (!still && t > next) {
      // Not the same lane twice in a row.
      posts.push({ lane: (count * 2 + (hash(Math.floor(count / 3)) > 0.5 ? 1 : 0)) % LANES, born: t });
      count++;
      next = t + 1.7;
    }
    let inside = 0;
    for (let n = posts.length - 1; n >= 0; n--) {
      const { lane, born } = posts[n];
      const i = Math.floor((t - born) * SPEED);
      if (i >= lanes[lane].length) {
        posts.splice(n, 1);
        landed(lane);
        continue;
      }
      const [x, y] = lanes[lane][i];
      inside = Math.max(inside, 1 - Math.abs(y - top - BH / 2) / (BH * 0.7));
      letter(b, x, y);
    }
    if (still) for (const [lane, at] of [[0, 0.8], [1, 0.62], [2, 0.74]]) letter(b, ...lanes[lane][Math.floor(lanes[lane].length * at)]);
    // The box stands in front of what goes through it, and gets lighter while it is reading.
    const left = Math.round(w / 2 - BW / 2);
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
      const edge = x === 0 || y === 0 || x === BW - 1 || y === BH - 1;
      const corner = (x === 0 || x === BW - 1) && (y === 0 || y === BH - 1);
      const beam = Math.exp(-(((x - ((t * 46) % (BW + 20)) + 10) / 5) ** 2));
      lum[(top + y) * w + left + x] = corner ? 0 : edge ? 1 : x === 1 || y === 1 || x === BW - 2 || y === BH - 2 ? 0 : 0.16 + 0.12 * noise(x / 7, y / 7) + 0.75 * inside * beam;
    }
    return !still;
  });
}

/* Know who is writing: a mark holds together or it does not */

export function stamp(canvas: HTMLCanvasElement, path: string, box: number, real: boolean, seed: number): (wait: number) => void {
  let began = calm() ? 0 : -1;
  let start: number | null = null;
  let mask: Uint8ClampedArray | null = null;
  let size = 0;
  const { wake } = stage(canvas, 1, (b, t) => {
    const { w, h, lum } = b;
    if (start !== null) {
      began = t + start;
      start = null;
    }
    if (size !== w) {
      size = w;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      const s = (w * 0.62) / box;
      g.translate((w - box * s) / 2, (h - box * s) / 2);
      g.scale(s, s);
      g.fill(new Path2D(path), "evenodd");
      mask = g.getImageData(0, 0, w, h).data;
    }
    const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask![(y * w + x) * 4 + 3] > 127;
    const k = began < 0 ? 0 : over(began, t, 1.1);
    const edge = k * (h + 6) - 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ground = 0.13 + 0.17 * noise(x / 9 + seed, y / 9);
      const done = y < edge;
      // Before it is checked nobody knows. Afterwards a true one is whole, and a false one has come apart.
      const row = Math.floor(y / 4);
      const slip = real ? 0 : Math.round((hash(row * 3.7 + seed) - 0.5) * 17);
      const loose = hash(x * 1.9 + y * 71.3 + seed);
      let v = done ? (at(x - slip, y) ? (real ? 1 : 0.62) : ground) : at(x, y) ? 0.5 : ground;
      if (!done) v = loose < 0.34 ? 0.5 * hash(loose * 91) : v;
      if (k > 0 && k < 1 && Math.abs(y - edge) < 1) v = 1;
      lum[y * w + x] = v;
    }
    return k < 1 && began >= 0;
  });
  return (wait) => {
    start = wait;
    wake();
  };
}

/* You cut the key */

export type Bits = boolean[];
/** Draws the key and tells where its bits are, so that words can stand below them. */
export function key(canvas: HTMLCanvasElement, now: Bits, placed: (places: number[]) => void): { cut(bits: Bits): void; over(x: number, y: number): number; show(): void } {
  const deep = now.map((on) => glide(calm() ? (on ? 1 : 0) : 1, 0.75));
  let asked: Bits | null = null;
  let glint = calm() ? -99 : -1;
  let shine = false;
  const chips: { x: number; y: number; vx: number; vy: number; born: number }[] = [];
  let places: number[] = [];
  let geo = "";
  let bow: Float32Array | null = null;
  let R = 0;
  let cy = 0;
  let wide = 0;
  let base = 0;
  let long = 0;
  let last = 0;
  /** What is left of a bit at each of its columns: a key that is only blocks would open nothing. */
  const cutout = (n: number, i: number) => 1 - 0.34 * +(hash(n * 9.1 + Math.floor((i / wide) * 3) * 4.7) > 0.52);
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h, lum } = b;
    if (asked) {
      asked.forEach((on, n) => {
        if (!calm() && !on && deep[n].at(t) > 0.5) for (let i = 0; i < 26; i++) chips.push({ x: places[n] + hash(i + n + t) * wide, y: base + long * (0.25 + 0.7 * hash(i * 3.1 + t)), vx: (hash(i * 7.3 + t) - 0.5) * 34, vy: -12 - 22 * hash(i * 1.7 + t), born: t + hash(i * 5.9) * 0.3 });
        deep[n].to(on ? 1 : 0, t);
      });
      asked = null;
    }
    if (shine) {
      shine = false;
      glint = t;
    }
    const thick = Math.max(5, Math.round(h * 0.085));
    if (geo !== `${w},${h}`) {
      geo = `${w},${h}`;
      const small = w < 260;
      R = Math.min(h * 0.47, w * (small ? 0.145 : 0.19));
      cy = Math.round(Math.min(h / 2, R + 2));
      base = cy + thick;
      long = Math.min(h * 0.33, h - base - 3);
      const from = R * 2 + (w - R * 2) * (small ? 0.14 : 0.34);
      const each = (w - from - thick * 2) / now.length;
      wide = Math.round(each * 0.66);
      places = now.map((_, n) => Math.round(from + n * each));
      placed(places.map((x) => ((x + wide / 2) * 2) / (w * 2)));
      bow = new Float32Array(w * h);
      const s = R / 84;
      for (let y = 0; y < h; y++) for (let x = 0; x < R * 2 + 2; x++) {
        const u = (x + 0.5 - R) / R;
        const v = (y + 0.5 - cy) / R;
        if (Math.hypot(u, v) >= 1) continue;
        // The hole for the ring is the koel itself.
        const gx = Math.floor((x + 0.5 - R) / s + 64);
        const gy = Math.floor((y + 0.5 - cy) / s + 62);
        const inside = gx >= 0 && gy >= 0 && gx < BIRD_SIZE && gy < BIRD_SIZE && bird[gy * BIRD_SIZE + gx] >= 0;
        bow[y * w + x] = inside && Math.hypot(gx - EYE.x, gy - EYE.y) > 3.4 ? 0 : lit(u, v);
      }
    }
    lum.set(bow!);
    const metal = (x: number, y: number, k: number) => 0.2 + 0.78 * k + 0.16 * (noise(x / 11, y / 3) - 0.5);
    for (let x = Math.floor(R * 2 - R * 0.04); x < w - 1; x++) for (let y = cy - thick; y < cy + thick; y++) {
      const k = (y - (cy - thick)) / (thick * 2);
      const tip = x > w - thick ? Math.abs(y + 0.5 - cy) < (w - x) * 0.9 + 1 : true;
      if (tip) put(b, x, y, metal(x, y, Math.max(0, 1 - Math.abs(k - 0.3) * 1.55)));
    }
    // Two collars where the bow ends.
    for (const c of [R * 2 + 1, R * 2 + 1 + thick * 1.5]) for (let x = Math.round(c); x < c + thick * 0.7; x++) for (let y = Math.round(cy - thick * 1.75); y < cy + thick * 1.75; y++) put(b, x, y, metal(x, y, Math.max(0.05, 1 - Math.abs((y - cy) / (thick * 3.5) + 0.2) * 1.6)));
    let moving = false;
    places.forEach((x0, n) => {
      const d = deep[n].at(t);
      moving ||= deep[n].moving(t);
      for (let i = 0; i < wide; i++) {
        const end = long * (0.1 + 0.9 * d * cutout(n, i));
        for (let y = base; y < base + end; y++) {
          const side = i < 2 ? 0.25 : i > wide - 3 ? -0.3 : 0;
          put(b, x0 + i, y, metal(x0 + i, y, 0.62 - 0.45 * ((y - base) / long) + side));
        }
      }
    });
    const k = glint === -1 ? 0 : over(glint, t, 1.5);
    if (k > 0 && k < 1) {
      const at = smooth(0, 1, k) * (w + 60) - 30;
      for (let y = 0; y < h; y++) for (let x = Math.max(0, Math.floor(at - 26)); x < Math.min(w, at + 26); x++) {
        const i = y * w + x;
        if (lum[i] > 0.02) lum[i] += 0.75 * Math.exp(-(((x - at + (y - cy) * 0.5) / 9) ** 2));
      }
      moving = true;
    }
    const dt = Math.min(0.05, t - last);
    last = t;
    for (let n = chips.length - 1; n >= 0; n--) {
      const c = chips[n];
      if (t >= c.born) {
        c.vy += 190 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
      }
      if (c.y > h) chips.splice(n, 1);
      else put(b, Math.round(c.x), Math.round(c.y), 1);
    }
    return moving || chips.length > 0;
  });
  return {
    cut(bits) {
      asked = bits;
      wake();
    },
    show() {
      shine = true;
      wake();
    },
    /** Which bit is at this place on the page, or -1. */
    over(x, y) {
      const r = canvas.getBoundingClientRect();
      const gx = (x - r.left) / 2;
      const gy = (y - r.top) / 2;
      return gy < cy - wide ? -1 : places.findIndex((p) => gx >= p - 3 && gx <= p + wide + 3);
    },
  };
}

/* The lock between what you see and what the server has */

export function lock(canvas: HTMLCanvasElement): () => void {
  let began = calm() ? 0 : -1;
  let start = false;
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h } = b;
    if (start) {
      start = false;
      began = t;
    }
    const k = began < 0 ? 0 : over(began, t, 0.5);
    // It falls shut, and gives a little when it lands.
    const open = 1 - smooth(0, 0.6, k);
    const give = k > 0.6 && k < 1 ? Math.round(Math.sin(((k - 0.6) / 0.4) * Math.PI) * 1.4) : 0;
    const wide = Math.round(w * 0.8);
    const x0 = Math.round((w - wide) / 2);
    const top = Math.round(h * 0.46) + give;
    const tall = Math.round(h * 0.4);
    const r = wide * 0.37;
    const up = top - h * 0.12 - open * h * 0.09;
    for (let y = 0; y < top; y++) for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - w / 2;
      const d = y < up ? Math.hypot(dx, y + 0.5 - up) : Math.abs(dx);
      // While it is open, the right leg does not reach the body.
      if (d < r && d > r - 3.2 && !(open > 0.05 && dx > 0 && y > up + 1)) put(b, x, y, dx < 0 || d > r - 1.2 ? 1 : 0.5);
    }
    for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
      const corner = (x < 1 || x > wide - 2) && (y < 1 || y > tall - 2);
      const hole = Math.hypot(x + 0.5 - wide / 2, y - tall * 0.4) < 2.3 || (Math.abs(x + 0.5 - wide / 2) < 1.1 && y > tall * 0.4 && y < tall * 0.74);
      if (!corner) put(b, x0 + x, top + y, hole ? 0 : 1.25 - 0.55 * (y / tall) - 0.25 * (x / wide));
    }
    return began >= 0 && k < 1;
  });
  return () => {
    start = true;
    wake();
  };
}

/* The koel listens next to the questions, and answers the one you open */

export function listener(canvas: HTMLCanvasElement): () => void {
  let called = -9;
  let asked = false;
  let blink = 0;
  const part = (x: number, y: number): number => (x < 0 || y < 0 || x >= BIRD_SIZE || y >= BIRD_SIZE ? -1 : bird[y * BIRD_SIZE + x]);
  const { wake } = stage(canvas, 2, (b, t) => {
    const { w, h } = b;
    if (asked) {
      asked = false;
      called = t;
    }
    if (!blink) blink = t + 2.5;
    const age = t - called;
    const open = !calm() && age < 0.7 ? Math.sin((age / 0.7) * Math.PI) : 0;
    const s = (h - 10) / BIRD_SIZE;
    const top = 2;
    const wood = top + 88 * s;
    // A branch from the left edge, a little thinner where it ends.
    for (let x = 0; x < Math.min(w, 128 * s + 14); x++) {
      const mid = wood + 3 * Math.sin(x * 0.03 + 0.6) + 1;
      const half = 3.4 * (1 - 0.66 * (x / (128 * s + 14)));
      for (let y = Math.floor(mid - half); y <= mid + half; y++) put(b, x, y, 0.62 - 0.14 * (y - mid) + 0.25 * (noise(x / 7, y) - 0.5));
    }
    if (t > blink + 0.14) blink = t + 3.2 + hash(t) * 5;
    for (let y = 0; y < BIRD_SIZE * s + top; y++) for (let x = 0; x < BIRD_SIZE * s; x++) {
      const gx = (x + 0.5) / s;
      const gy = (y - top + 0.5) / s;
      const low = open && gx > 108 && gy > 40 ? open * (gx - 108) * 0.24 : 0;
      if (low && gy - low < 40) continue;
      const v = part(Math.floor(gx), Math.floor(gy - low));
      if (v >= 0) put(b, x, Math.floor(y), t > blink && !calm() && Math.hypot(gx - EYE.x, gy - EYE.y) < 4 ? 0.3 : v);
    }
    if (age < 1.7 && !calm()) {
      const [bx, by] = [123 * s, top + 41 * s];
      for (const late of [0, 0.22, 0.44]) {
        const own = age - late;
        if (own < 0 || own > 1.2) continue;
        const r = 5 + own * (w - bx) * 0.8;
        for (let a = -0.62; a < 0.5; a += 1 / r) put(b, Math.round(bx + Math.cos(a) * r), Math.round(by + Math.sin(a) * r), (1 - own / 1.2) ** 0.8);
      }
    }
    return !calm();
  });
  return () => {
    asked = true;
    wake();
  };
}
