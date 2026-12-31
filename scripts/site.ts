/**
 * The pages around the app: the front page, download, agents, security and so on. They live in `site`, share
 * one header and footer, and are plain HTML, so they show at once and need no script to be read.
 *
 * Someone who runs their own Koel gets the app alone. These pages speak for koel.email, not for them.
 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { MARK_32 } from "../src/brand/bird.ts";
import { MARKS } from "../src/brand/providers.ts";

const DIR = "site";
export const pages = (): string[] => readdirSync(DIR).filter((f) => f.endsWith(".html") && !f.startsWith("_")).map((f) => f.slice(0, -5));

const ICONS = readFileSync("src/ui/icons.tsx", "utf8");
const GITHUB = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";
const SEAL = "M8 .6l1.9 1.3 2.3-.1.6 2.2 1.9 1.3-.8 2.2.8 2.1-1.9 1.4-.6 2.2-2.3-.1L8 14.4l-1.9-1.3-2.3.1-.6-2.2-1.9-1.4.8-2.1-.8-2.2 1.9-1.3.6-2.2 2.3.1z";
const svg = (size: number, box: number, inside: string, more = "") => `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" aria-hidden="true"${more}>${inside}</svg>`;

/** The small drawings, taken from the app itself, so both always show the same ones. */
const DRAW: Record<string, (what: string) => string> = {
  mark: (size) => svg(Number(size), 32, `<path d="${MARK_32}"/>`, ' fill="currentColor" shape-rendering="crispEdges"'),
  github: () => svg(16, 24, `<path d="${GITHUB}"/>`, ' fill="currentColor"'),
  // Zoho's mark is wide and low, so it needs more room to look as large as the others.
  brand: (id) => (MARKS[id] ? svg(id === "zoho" ? 30 : 18, 24, `<path d="${MARKS[id]}"/>`, ' fill="currentColor"') : ""),
  seal: (kind) => svg(15, 16, `<path class="seal" d="${SEAL}"/><path class="tick" d="M5.2 7.7l2 2 3.7-4"/>`, ` class="verified${kind ? ` ${kind}` : ""}"`),
  icon: (name) => {
    const d = new RegExp(`^  ${name}: "([^"]+)"`, "m").exec(ICONS)?.[1];
    if (!d) throw new Error(`There is no icon called ${name}`);
    return svg(16, 16, `<path d="${d}"/>`, ' fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"');
  },
};

/** Parts that are only true for a server that is set up for them: `<!-- if:codes -->…<!-- else -->…<!-- end -->`. */
const TRUE: Record<string, boolean> = { codes: !!(process.env.KOEL_SMTP_URL && process.env.KOEL_MAIL_FROM) };

/** `<!-- include:header -->` becomes site/_header.html, with the current page marked in it. `<!-- icon:clock -->` is drawn. */
const fill = (html: string, page: string): string =>
  html
    .replace(/[ \t]*<!-- if:([a-z]+) -->([\s\S]*?)(?:<!-- else -->([\s\S]*?))?<!-- end -->/g, (_, what: string, yes: string, no = "") => (TRUE[what] ? yes : no))
    .replace(/<!-- include:([a-z]+) -->/g, (_, part: string) => readFileSync(join(DIR, `_${part}.html`), "utf8").trimEnd())
    .replace(/<!-- (mark|github|brand|seal|icon)(?::([a-z0-9]+))? -->/g, (_, kind: string, what = "") => DRAW[kind](what))
    .replaceAll(`href="/${page}"`, `href="/${page}" aria-current="page"`);

export const inputs = (): Record<string, string> => ({ app: resolve("app.html"), ...Object.fromEntries(pages().map((p) => [`site-${p}`, resolve(DIR, `${p}.html`)])) });

export const site = (): Plugin => {
  let out = "dist";
  return {
    name: "koel-site",
    configResolved: (c) => void (out = c.build.outDir),
    transformIndexHtml: { order: "pre", handler: (html, ctx) => fill(html, /site\/([\w-]+)\.html$/.exec(ctx.filename)?.[1] ?? "") },
    // The same addresses while working on it as when it is live.
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path, query] = (req.url ?? "/").split("?");
        const name = path === "/" ? "index" : path.slice(1);
        const file = path === "/app" ? "/app.html" : existsSync(`${DIR}/${name}.html`) ? `/${DIR}/${name}.html` : null;
        if (file) req.url = file + (query ? `?${query}` : "");
        next();
      });
    },
    closeBundle() {
      if (!existsSync(join(out, DIR))) return;
      for (const f of readdirSync(join(out, DIR))) renameSync(join(out, DIR, f), join(out, f));
      rmSync(join(out, DIR), { recursive: true });
    },
  };
};
