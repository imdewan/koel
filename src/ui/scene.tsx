import { useEffect, useRef } from "react";
import { BAYER, BIRD_SIZE, bird, calm } from "../lib/dither.ts";
import { isDark } from "../lib/theme.ts";

/** Pictures made of small black and white pixels. Drawn one cell per pixel, then scaled up by the browser. */

type Paint = (px: Uint32Array, w: number, h: number, t: number, ink: number) => boolean | void;

/** Runs a painter while it is on screen, and not a frame longer. */
function usePixels(cell: number, paint: React.RefObject<Paint>, still = false) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    let img: ImageData | null = null;
    let px: Uint32Array;
    let frame = 0;
    let seen = true;
    const began = performance.now();
    const draw = (now: number) => {
      frame = 0;
      if (!img) return;
      px.fill(0);
      const more = paint.current(px, img.width, img.height, (now - began) / 1000, isDark() ? 0xffffffff : 0xff0a0a0a);
      ctx.putImageData(img, 0, 0);
      if (more !== false && seen && !document.hidden && !still && !calm()) frame = requestAnimationFrame(draw);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const size = new ResizeObserver(([entry]) => {
      const w = Math.max(1, Math.ceil(entry.contentRect.width / cell));
      const h = Math.max(1, Math.ceil(entry.contentRect.height / cell));
      if (img && img.width === w && img.height === h) return;
      canvas.width = w;
      canvas.height = h;
      img = ctx.createImageData(w, h);
      px = new Uint32Array(img.data.buffer);
      draw(performance.now());
    });
    size.observe(canvas.parentElement!);
    const visible = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen) wake();
    });
    visible.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("magpie:theme", wake);
    canvas.addEventListener("magpie:draw", wake);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      visible.disconnect();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("magpie:theme", wake);
      canvas.removeEventListener("magpie:draw", wake);
    };
  }, [cell, paint, still]);
  return ref;
}

/* The bird */

const cells = (() => {
  const out: { x: number; y: number; v: number; along: number; order: number; rnd: number }[] = [];
  for (let y = 0; y < BIRD_SIZE; y++) for (let x = 0; x < BIRD_SIZE; x++) {
    const v = bird[y * BIRD_SIZE + x];
    if (v < 0) continue;
    const rnd = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
    const r = Math.abs(rnd);
    const along = (x + (BIRD_SIZE - y)) / (BIRD_SIZE * 2);
    // Fills from the tail to the head, with a ragged edge.
    out.push({ x, y, v, along, order: Math.min(1, Math.max(0, (along - 0.08) / 0.84 + (r - 0.5) * 0.22)), rnd: r });
  }
  return out;
})();

const ease = (t: number) => 1 - (1 - t) ** 4;

/** The magpie, gathering itself out of loose pixels. `progress` says how much of it has arrived. */
export function Bird({ progress = 1, cell = 3, from = "around", horizon = true }: { progress?: number; cell?: number; from?: "around" | "right"; horizon?: boolean }) {
  const born = useRef<Float32Array>(new Float32Array(cells.length).fill(-1));
  const target = useRef({ p: 0, shown: 0 });
  const pointer = useRef({ x: -999, y: -999, on: 0 });
  const paint = useRef<Paint>(() => {});
  paint.current = (px, w, h, t, ink) => {
    const at = born.current;
    const still = calm();
    // The edge of the bird moves smoothly towards its target, so pixels stream in and drain out.
    const goal = target.current;
    goal.shown = still ? goal.p : goal.shown + (goal.p - goal.shown) * 0.055;
    if (Math.abs(goal.p - goal.shown) < 0.002) goal.shown = goal.p;
    const p = goal.shown;
    const ghost = (ink & 0x00ffffff) | (isDark() ? 0x2e000000 : 0x24000000);
    if (horizon) {
      const start = Math.floor(h * 0.62);
      for (let y = start; y < h; y++) {
        const d = (y - start) / (h - start);
        for (let x = 0; x < w; x++) {
          const v = d * d * 0.55 + 0.1 * d * Math.sin(x * 0.035 + t * 0.5 + d * 4) + 0.05 * d * Math.sin(x * 0.09 - t * 0.35);
          if (v > BAYER[(y & 7) * 8 + (x & 7)]) px[y * w + x] = ink;
        }
      }
    }
    const scale = Math.min(1, w / (BIRD_SIZE * 1.12), h / (BIRD_SIZE * 1.12));
    const step = scale < 0.98 ? Math.max(1, Math.round(1 / scale)) : 1;
    const ox = Math.round((w - BIRD_SIZE / step) / 2);
    const oy = Math.round((h - BIRD_SIZE / step) / 2 - (horizon ? h * 0.03 : 0));
    const bob = still ? 0 : Math.round(Math.sin(t * 0.9) * 1.2);
    const sweep = ((t * 0.16) % 1.9) - 0.4;
    const m = pointer.current;
    m.on += ((m.x > -900 ? 1 : 0) - m.on) * 0.12;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (step > 1 && (c.x % step || c.y % step)) continue;
      const gx = c.x / step;
      const gy = c.y / step;
      const glow = still ? 0 : 0.34 * Math.exp(-(((c.along - sweep) / 0.09) ** 2));
      const lit = c.v + glow > BAYER[((gy & 7) * 8 + (gx & 7)) | 0];
      if (!lit) continue;
      const arrived = c.order <= p && p > 0;
      if (!arrived) {
        at[i] = -1;
        const x = (ox + gx) | 0;
        const y = (oy + gy + bob) | 0;
        if (x >= 0 && y >= 0 && x < w && y < h && !px[y * w + x]) px[y * w + x] = ghost;
        continue;
      }
      if (at[i] < 0) at[i] = still ? t - 9 : t + c.rnd * 0.35;
      const k = ease(Math.max(0, Math.min(1, (t - at[i]) / 0.95)));
      if (k <= 0) continue;
      let x = ox + gx;
      let y = oy + gy + bob;
      if (k < 1) {
        const a = c.rnd * 40;
        const sx = from === "right" ? w + 10 + c.rnd * 60 : w / 2 + Math.cos(a) * w * (0.5 + c.rnd * 0.4);
        const sy = from === "right" ? h * (0.25 + 0.5 * ((c.rnd * 7.13) % 1)) : h / 2 + Math.sin(a) * h * (0.5 + c.rnd * 0.4);
        x = sx + (x - sx) * k + Math.sin(k * 5 + a) * (1 - k) * 10;
        y = sy + (y - sy) * k + Math.cos(k * 5 + a) * (1 - k) * 10;
      }
      if (m.on > 0.01) {
        const dx = x - m.x;
        const dy = y - m.y;
        const d = Math.hypot(dx, dy);
        if (d < 16 && d > 0.1) {
          const push = ((16 - d) / 16) ** 2 * 9 * m.on;
          x += (dx / d) * push;
          y += (dy / d) * push;
        }
      }
      const X = Math.round(x);
      const Y = Math.round(y);
      if (X >= 0 && Y >= 0 && X < w && Y < h) px[Y * w + X] = ink;
    }
  };
  const ref = usePixels(cell, paint);
  useEffect(() => {
    target.current.p = progress;
    ref.current?.dispatchEvent(new Event("magpie:draw"));
  }, [progress, ref]);
  return (
    <div
      className="pixels"
      aria-hidden="true"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        pointer.current.x = (e.clientX - r.left) / cell;
        pointer.current.y = (e.clientY - r.top) / cell;
      }}
      onPointerLeave={() => {
        pointer.current.x = pointer.current.y = -999;
      }}
    >
      <canvas ref={ref} />
    </div>
  );
}

/** What an empty inbox looks like: a sun over still water in the day, a moon at night. */
export function Horizon({ cell = 3 }: { cell?: number }) {
  const paint = useRef<Paint>((px, w, h, t, ink) => {
    const dark = isDark();
    const hour = new Date().getHours() + new Date().getMinutes() / 60;
    const day = hour >= 6 && hour < 19;
    // The disc climbs until the middle of its watch, then sinks again.
    const arc = Math.sin(Math.PI * (day ? (hour - 6) / 13 : ((hour + 5) % 24) / 11));
    const line = Math.round(h * 0.62);
    const rise = Math.min(1, t / 1.4);
    const r = Math.min(w, h) * 0.17;
    const cx = w / 2;
    const cy = line + r * 0.4 - (r * 0.5 + arc * h * 0.26) * (1 - (1 - rise) ** 3);
    const page = dark ? 0 : 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v: number;
        if (y < line) {
          const d = Math.hypot(x - cx, y - cy);
          const sky = dark ? 0.02 + 0.3 * (y / line) ** 3 : 1 - 0.42 * (y / line) ** 2.4;
          const halo = Math.max(0, 1 - (d - r) / (r * 2.2)) * 0.2;
          if (d < r) {
            v = dark ? 1 - 0.25 * ((y - cy + r) / (2 * r)) : 0.02 + 0.6 * ((y - cy + r) / (2 * r)) ** 2;
            // The moon keeps a shadowed edge.
            if (!day && Math.hypot(x - cx - r * 0.5, y - cy + r * 0.2) < r * 0.86) v = dark ? 0.12 : 0.86;
          } else v = dark ? sky + halo : sky - halo * 0.6;
        } else {
          const d = (y - line) / (h - line);
          const wave = Math.sin(y * 1.9 + t * 1.3 + Math.sin(x * 0.05 + t * 0.4) * 1.4);
          const spread = r * (0.55 + d * 1.5) + wave * r * 0.35;
          const glint = Math.max(0, 1 - Math.abs(x - cx) / spread);
          v = dark ? 0.24 - 0.2 * d + glint * (0.5 + 0.35 * wave) * (1 - d * 0.6) : 0.66 + 0.3 * d - glint * (0.42 + 0.3 * wave) * (1 - d * 0.6);
        }
        // Everything melts into the page towards the edges.
        const ex = Math.abs(x / w - 0.5) * 2;
        const ey = Math.max(0, (y / h - 0.72) / 0.28, (0.25 - y / h) / 0.25);
        const fade = Math.min(1, Math.max(0, (Math.hypot(ex, ey * 0.9) - 0.45) / 0.55));
        v = v + (page - v) * fade * fade * (3 - 2 * fade);
        const b = BAYER[(y & 7) * 8 + (x & 7)];
        if (dark ? v > b : v < b) px[y * w + x] = ink;
      }
    }
  });
  const ref = usePixels(cell, paint);
  return (
    <div className="pixels" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
