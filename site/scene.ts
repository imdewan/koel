import { BAYER, BIRD_SIZE, bird, calm } from "../src/lib/dither.ts";

/**
 * The front page's picture: a koel on a branch in front of the moon. It blinks, glances at the pointer, and
 * answers a letter every so often with one quiet call. Left alone it hardly moves, and that is on purpose.
 * Everything is one brightness per cell, turned into black and white by the same pattern as the rest of Koel.
 */

const INK = 0xffffffff;
const hash = (n: number): number => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Soft random hills, for the marks on the moon and the shore. */
function noise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(0, 1, x - xi);
  const v = smooth(0, 1, y - yi);
  const at = (i: number, j: number) => hash(i * 1.7 + j * 57.3 + 3.1);
  return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
}

/** The middle of the eye in the bird's own picture. */
const EYE = { x: 95.5, y: 36.5 };

type Letter = { x0: number; y0: number; cx: number; cy: number; born: number; life: number; seed: number };
const LW = 17;
const LH = 12;
/** 1 is the outline, 0 the paper. */
const LETTER = Uint8Array.from({ length: LW * LH }, (_, i) => {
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
function face(u: number, t: number): number {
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

export function scene(canvas: HTMLCanvasElement, words: HTMLElement): void {
  const box = canvas.parentElement!;
  const ctx = canvas.getContext("2d")!;
  /** Fine dots: two pixels each. */
  const cell = 2;
  let w = 0;
  let h = 0;
  let img: ImageData;
  let px: Uint32Array;
  /** Brightness of the moon and the branch, and the same already turned into pixels. */
  let lum: Float32Array;
  let still: Uint32Array;
  let moon = { x: 0, y: 0, r: 0 };
  /** The bird's place and size. */
  let at = { x: 0, y: 0, s: 1 };

  const letters: Letter[] = [];
  const calls: number[] = [];
  let nextLetter = 3;
  let nextBlink = 3.4;
  let count = 0;
  let began = 0;
  /** How far the eye has moved in its socket. */
  const glance = { x: 0, y: 0 };
  let pointer = { x: 0, y: 0, t: -9 };

  const threshold = (x: number, y: number) => BAYER[(y & 7) * 8 + (x & 7)];

  function lay(): void {
    w = Math.ceil(box.clientWidth / cell);
    h = Math.ceil(box.clientHeight / cell);
    const big = w * cell >= 960;
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${w * cell}px`;
    canvas.style.height = `${h * cell}px`;
    img = ctx.createImageData(w, h);
    px = new Uint32Array(img.data.buffer);
    lum = new Float32Array(w * h);
    still = new Uint32Array(w * h);
    letters.length = 0;
    // On a phone the words stand below the moon instead of beside it, so it takes the room they leave.
    const top = 66 / cell;
    const under = (words.getBoundingClientRect().top - box.getBoundingClientRect().top) / cell;
    const r = big ? Math.min(h * 0.385, w * 0.222) : Math.max(36, Math.min(w * 0.4, (under - top) / 2 - 8));
    moon = { x: w * (big ? 0.752 : 0.5), y: big ? h * 0.52 : (top + under) / 2, r };

    // The bird keeps its shape against the moon whatever the size of the screen.
    const s = r / 96;
    at = { x: moon.x - 64 * s, y: moon.y - 60 * s, s };
    const wood = branch(at.x, at.y, s);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = Math.hypot(x - moon.x, y - moon.y);
      let v = 0;
      if (d < r) {
        const u = (x - moon.x) / r;
        const t = (y - moon.y) / r;
        // Lit from the upper left. The far side melts into the sky, without stray dots.
        v = face(u, t) * (1.06 - 0.94 * smooth(0.72, 1.62, Math.hypot(u + 0.36, t + 0.4)));
        if (v < 0.13) v = 0;
      }
      if (wood[i]) v = 0;
      lum[i] = v;
      still[i] = v > threshold(x, y) ? INK : 0;
    }
  }

  /** The branch, its leaves and the feet, drawn with ordinary shapes and read back as cells. */
  function branch(bx: number, by: number, s: number): Uint8Array {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    const at = (x: number, y: number): [number, number] => [bx + x * s, by + y * s];
    const [px0, py0] = at(78, 84);
    const end = w + 12;
    const reach = (end - px0) / s;
    g.fillStyle = "#fff";
    g.beginPath();
    g.moveTo(...at(16, 91));
    g.quadraticCurveTo(px0 - 8 * s, py0 + 3 * s, px0 + reach * 0.4 * s, py0 - 6 * s);
    g.quadraticCurveTo(px0 + reach * 0.7 * s, py0 - 12 * s, end, py0 - 30 * s);
    g.lineTo(end, py0 - 15 * s);
    g.quadraticCurveTo(px0 + reach * 0.7 * s, py0 - 1 * s, px0 + reach * 0.4 * s, py0 + 1 * s);
    g.quadraticCurveTo(px0 - 4 * s, py0 + 8 * s, ...at(16, 92.5));
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = Math.max(1.2, 1.7 * s);
    for (const [a, b, d, e] of [[79, 74, 77, 86], [86, 71, 87, 85]]) {
      g.beginPath();
      g.moveTo(...at(a, b));
      g.lineTo(...at(d, e));
      g.stroke();
    }
    const leaf = (x: number, y: number, long: number, turn: number) => {
      g.save();
      g.translate(...at(x, y));
      g.rotate(turn);
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(long * 0.4 * s, -long * 0.2 * s, long * s, 0);
      g.quadraticCurveTo(long * 0.4 * s, long * 0.2 * s, 0, 0);
      g.fill();
      g.restore();
    };
    for (const [x, y, long, turn] of [[17, 91.5, 17, 2.75], [20, 91.5, 15, 3.6], [24, 91, 16, 2.1], [116, 79, 22, 1.25], [118, 78, 20, 0.75], [113, 80, 17, 1.8], [124, 76, 24, -0.75], [122, 77, 19, -1.2]]) leaf(x, y, long, turn);
    const data = g.getImageData(0, 0, w, h).data;
    return Uint8Array.from({ length: w * h }, (_, i) => (data[i * 4 + 3] > 127 ? 1 : 0));
  }

  const toCells = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / cell, y: (e.clientY - r.top) / cell };
  };
  const bill = () => ({ x: at.x + 122 * at.s, y: at.y + 40 * at.s });

  function post(t: number): void {
    const n = ++count;
    const a = hash(n * 3.3);
    const end = bill();
    // From above or from the right, so that no letter crosses the words.
    const [x0, y0] = n % 2 ? [w + LW, moon.y - moon.r * (0.5 + a)] : [moon.x - moon.r * (0.4 + a * 0.9), -LH];
    const far = Math.hypot(end.x - x0, end.y - y0);
    letters.push({ x0, y0, cx: (x0 + end.x) / 2 + (hash(n * 9.1) - 0.5) * far * 0.3, cy: Math.min(y0, end.y) - far * (0.04 + 0.1 * hash(n * 5.7)), born: t, life: 2.6 + far / 90, seed: n });
  }

  const call = (t: number) => void (calls.length || calls.push(t));

  const place = (l: Letter, t: number) => {
    const k = (t - l.born) / l.life;
    const e = k * k * (3 - 2 * k) * 0.55 + k * 0.45;
    const end = bill();
    return {
      k, e, end,
      x: (1 - e) ** 2 * l.x0 + 2 * e * (1 - e) * l.cx + e * e * end.x,
      y: (1 - e) ** 2 * l.y0 + 2 * e * (1 - e) * l.cy + e * e * end.y + Math.sin(t * 2.2 + l.seed) * 1.5 * (1 - e),
    };
  };

  /** The bird's own picture between its cells, so that its outline stays smooth at any size. */
  const part = (x: number, y: number): number => (x < 0 || y < 0 || x >= BIRD_SIZE || y >= BIRD_SIZE || bird[y * BIRD_SIZE + x] < 0 ? 0 : 1);
  function covers(x: number, y: number): boolean {
    const i = Math.floor(x - 0.5);
    const j = Math.floor(y - 0.5);
    const u = x - 0.5 - i;
    const v = y - 0.5 - j;
    return (part(i, j) * (1 - u) + part(i + 1, j) * u) * (1 - v) + (part(i, j + 1) * (1 - u) + part(i + 1, j + 1) * u) * v > 0.5;
  }

  function drawBird(t: number, k: number): void {
    const { s } = at;
    // It looks at a letter on its way first, then at the pointer, and otherwise straight ahead.
    const aim = letters[0] ? place(letters[0], t) : t - pointer.t < 3 ? pointer : null;
    const dx = aim ? aim.x - (at.x + EYE.x * s) : 0;
    const dy = aim ? aim.y - (at.y + EYE.y * s) : 0;
    const far = Math.max(moon.r * 0.5, Math.hypot(dx, dy));
    glance.x += ((dx / far) * 2.4 - glance.x) * 0.16;
    glance.y += ((dy / far) * 1.6 - glance.y) * 0.16;
    const shut = t > nextBlink;
    if (t > nextBlink + 0.14) nextBlink = t + 3.4 + hash(t) * 4.6;
    const open = calls.length && t - calls[0] < 0.6 ? Math.sin(((t - calls[0]) / 0.6) * Math.PI) : 0;
    for (let y = Math.max(0, Math.floor(at.y)); y < Math.min(h, at.y + BIRD_SIZE * s); y++) for (let x = Math.max(0, Math.floor(at.x)); x < Math.min(w, at.x + BIRD_SIZE * s); x++) {
      const gx = (x + 0.5 - at.x) / s;
      const gy = (y + 0.5 - at.y) / s;
      // The bill opens a little by letting its lower half down.
      const low = open && gx > 108 && gy > 40 ? open * (gx - 108) * 0.22 : 0;
      if (!(low && gy - low < 40) && covers(gx, gy - low)) px[y * w + x] = 0;
      if (!shut && k > 0.5 && Math.hypot(gx - EYE.x - glance.x, gy - EYE.y - glance.y) < 2.7) px[y * w + x] = INK;
    }
  }

  function draw(t: number): void {
    const rise = calm() ? 1 : smooth(0, 1.5, t);
    if (rise < 1) {
      // The moon comes up a little brighter each moment, from below.
      const foot = moon.y + moon.r;
      for (let y = 0; y < h; y++) {
        const k = smooth(0, 0.6, rise * 1.6 - Math.max(0, Math.min(1, (foot - y) / (moon.r * 2))) * 0.95);
        for (let x = 0; x < w; x++) px[y * w + x] = lum[y * w + x] * k > threshold(x, y) ? INK : 0;
      }
    } else px.set(still);

    // The call: one soft ring that fades as it crosses the moon.
    if (calls.length && t - calls[0] > 2.2) calls.shift();
    if (calls.length) {
      const c = bill();
      const age = t - calls[0];
      const R = 4 + age * moon.r * 0.36;
      const thick = moon.r * 0.02;
      const force = (1 - age / 2.2) ** 1.5;
      for (let y = Math.max(0, Math.floor(c.y - R - 9)); y <= Math.min(h - 1, c.y + R + 9); y++) for (let x = Math.floor(c.x); x <= Math.min(w - 1, c.x + R + 9); x++) {
        const off = Math.hypot(x - c.x, y - c.y) - R;
        if (Math.abs(off) > thick * 2.6 || Math.hypot(x - moon.x, y - moon.y) >= moon.r) continue;
        const g = Math.exp(-((off / thick) ** 2)) * smooth(1.05, 0.6, Math.abs(Math.atan2(y - c.y, x - c.x) + 0.25)) * force;
        if (g > 0.05) px[y * w + x] = lum[y * w + x] - 0.7 * g > threshold(x, y) ? INK : 0;
      }
    }

    drawBird(t, smooth(0.4, 1, rise));

    for (let n = letters.length - 1; n >= 0; n--) {
      const l = letters[n];
      const p = place(l, t);
      if (p.k >= 1) {
        letters.splice(n, 1);
        call(t);
        continue;
      }
      const gone = smooth(0.78, 1, p.e);
      for (let j = 0; j < LH; j++) for (let i = 0; i < LW; i++) {
        const loose = hash(i * 7.7 + j * 31.3 + l.seed);
        if (loose < gone * 1.05) continue;
        // The first cells to come off hurry ahead.
        const pull = gone * loose * 0.7;
        const x = Math.round(p.x - LW / 2 + i + (p.end.x - p.x) * pull);
        const y = Math.round(p.y - LH / 2 + j + (p.end.y - p.y) * pull);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const line = !!LETTER[j * LW + i];
        px[y * w + x] = Math.hypot(x - moon.x, y - moon.y) < moon.r === line ? 0 : INK;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  let frame = 0;
  let last = 0;
  let seen = true;
  const now = () => (performance.now() - began) / 1000;
  const step = () => {
    frame = 0;
    if (!seen || document.hidden) return;
    const t = now();
    // Thirty pictures a second is plenty for something this coarse, and easy on the battery.
    if (t - last > 0.03) {
      // After a pause the picture carries on where it was.
      if (t - last > 0.5) began += (t - last - 0.03) * 1000;
      last = now();
      if (last > nextLetter) {
        if (!letters.length) post(last);
        nextLetter = last + 15 + hash(count + 0.1) * 5;
      }
      draw(last);
    }
    frame = requestAnimationFrame(step);
  };
  const start = () => {
    if (calm()) return draw(99);
    if (!frame) frame = requestAnimationFrame(step);
  };
  began = performance.now();
  lay();
  // The words take another height once their typeface is in.
  void document.fonts.ready.then(() => {
    lay();
    if (calm()) draw(99);
  });
  let size = [box.clientWidth, box.clientHeight];
  new ResizeObserver(() => {
    const next = [box.clientWidth, box.clientHeight];
    if (!next[0] || !next[1]) return;
    // Phones change the height by a little whenever the address bar moves. That is not worth a new picture.
    if (next[0] === size[0] && Math.abs(next[1] - size[1]) < (next[0] < 700 ? 90 : 1)) return;
    size = next;
    lay();
    if (calm()) draw(99);
  }).observe(box);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen) start();
  }).observe(box);
  document.addEventListener("visibilitychange", start);

  box.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse") pointer = { ...toCells(e), t: last };
  });
  // Click the bird and it answers.
  box.addEventListener("pointerdown", (e) => {
    const p = toCells(e);
    if (!calm() && Math.hypot(p.x - moon.x, p.y - moon.y) < moon.r) call(last);
  });
  start();
}
