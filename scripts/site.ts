/**
 * The pages around the app: the front page, download, agents, security and so on. They live in `site`, share
 * one header and footer, and are plain HTML, so they show at once and need no script to be read.
 *
 * Someone who runs their own Koel gets the app alone. These pages speak for koel.email, not for them.
 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { MARK_32 } from "../src/brand/bird.ts";
import { MARKS } from "../src/brand/providers.ts";

const DIR = "site";
export const pages = (): string[] => readdirSync(DIR).filter((f) => f.endsWith(".html") && !f.startsWith("_")).map((f) => f.slice(0, -5));
/** Everything that belongs to koel.email and not to the app, as part of an expression on paths. */
export const around = (): string => `(?:${pages().join("|")})\\.html|home\\.js|robots\\.txt|sitemap\\.xml|llms\\.txt|og\\.png|shot[^/]*|assets/site.*`;

const ICONS = readFileSync("src/ui/icons.tsx", "utf8");
const GITHUB = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";
const BANK = "M12 1.5 1.5 8v2h21V8zM4 12h3.2v6H4zM10.4 12h3.2v6h-3.2zM16.8 12H20v6h-3.2zM1.5 20h21v2.5h-21z";
const SEAL = "M8 .6l1.9 1.3 2.3-.1.6 2.2 1.9 1.3-.8 2.2.8 2.1-1.9 1.4-.6 2.2-2.3-.1L8 14.4l-1.9-1.3-2.3.1-.6-2.2-1.9-1.4.8-2.1-.8-2.2 1.9-1.3.6-2.2 2.3.1z";
const svg = (size: number, box: number, inside: string, more = "") => `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" aria-hidden="true"${more}>${inside}</svg>`;

/** The small drawings, taken from the app itself, so both always show the same ones. */
const DRAW: Record<string, (what: string) => string> = {
  mark: (size) => svg(Number(size), 32, `<path d="${MARK_32}"/>`, ' fill="currentColor" shape-rendering="crispEdges"'),
  github: () => svg(16, 24, `<path d="${GITHUB}"/>`, ' fill="currentColor"'),
  path: (what) => (what === "github" ? GITHUB : BANK),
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

const HOME = "https://koel.email";
const hidden = (html: string): boolean => /<meta name="robots" content="noindex"/.test(html);
const plain = (html: string): string => html.replace(/<[^>]+>/g, "").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();

/** What search engines and link previews read. It all comes from the page's own title, description and text, so it cannot say something else. */
const meta = (html: string, page: string): string => {
  if (hidden(html)) return "";
  const title = /<title>(.*?)<\/title>/.exec(html)![1];
  const about = /<meta name="description" content="([^"]*)"/.exec(html)![1];
  const url = page === "index" ? `${HOME}/` : `${HOME}/${page}`;
  const app = {
    "@type": "SoftwareApplication", "@id": `${HOME}/#app`, name: "Koel", url: `${HOME}/`, description: plain(about), applicationCategory: "CommunicationApplication", operatingSystem: "Web, macOS, Windows, Linux",
    softwareVersion: (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version, downloadUrl: `${HOME}/download`, screenshot: `${HOME}/shot.png`, license: "https://www.apache.org/licenses/LICENSE-2.0",
    isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, publisher: { "@id": `${HOME}/#koel` },
  };
  const koel = { "@type": "Organization", "@id": `${HOME}/#koel`, name: "Koel", url: `${HOME}/`, logo: `${HOME}/icon-512.png`, email: "care@koel.email", founder: { "@type": "Person", name: "Dewan Shakil", url: "https://github.com/imdewan" }, contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: "care@koel.email", url: `${HOME}/about` }, sameAs: ["https://github.com/imdewan/koel"] };
  const questions = [...html.matchAll(/<details><summary>(.*?)<\/summary><p>(.*?)<\/p><\/details>/g)].map(([, q, a]) => ({ "@type": "Question", name: plain(q), acceptedAnswer: { "@type": "Answer", text: plain(a) } }));
  const graph: object[] =
    page === "index"
      ? [{ "@type": "WebSite", "@id": `${HOME}/#site`, name: "Koel", alternateName: "koel.email", url: `${HOME}/`, inLanguage: "en", publisher: { "@id": `${HOME}/#koel` } }, koel, app, { "@type": "FAQPage", "@id": `${HOME}/#questions`, mainEntity: questions }]
      : [
          { "@type": page === "about" ? "AboutPage" : "WebPage", "@id": url, url, name: plain(title), description: plain(about), inLanguage: "en", isPartOf: { "@id": `${HOME}/#site` } },
          { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Koel", item: `${HOME}/` }, { "@type": "ListItem", position: 2, name: plain(/<h1>(.*?)<\/h1>/.exec(html)![1]) }] },
          ...(page === "download" ? [koel, app] : page === "about" ? [koel] : []),
        ];
  return [
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="max-image-preview:large" />`,
    ...Object.entries({ type: "website", site_name: "Koel", locale: "en_GB", title, description: about, url, image: `${HOME}/og.png`, "image:width": "1200", "image:height": "630", "image:alt": "Koel: every inbox, one login" }).map(([k, v]) => `<meta property="og:${k}" content="${v}" />`),
    `<meta name="twitter:card" content="summary_large_image" />`,
    // A "<" could end the script early.
    `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c")}</script>`,
  ].join("\n    ");
};

/** Every page that wants to be found. */
const sitemap = (): string => {
  const found = pages().filter((p) => !hidden(readFileSync(join(DIR, `${p}.html`), "utf8"))).map((p) => (p === "index" ? "" : p)).sort();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${found.map((p) => `  <url><loc>${HOME}/${p}</loc></url>\n`).join("")}</urlset>\n`;
};

/** `<!-- include:header -->` becomes site/_header.html, with the current page marked in it. `<!-- icon:clock -->` is drawn. */
const only = (html: string): string => html.replace(/[ \t]*<!-- if:([a-z]+) -->([\s\S]*?)(?:<!-- else -->([\s\S]*?))?<!-- end -->/g, (_, what: string, yes: string, no = "") => (TRUE[what] ? yes : no));
const fill = (source: string, page: string): string => {
  const html = only(source);
  return html
    .replace(/<!-- include:([a-z]+) -->/g, (_, part: string) => readFileSync(join(DIR, `_${part}.html`), "utf8").trimEnd())
    .replace("<!-- meta -->", () => meta(html, page))
    .replace(/<!-- (mark|github|brand|seal|icon|path)(?::([a-z0-9]+))? -->/g, (_, kind: string, what = "") => DRAW[kind](what))
    .replaceAll(`href="/${page}"`, `href="/${page}" aria-current="page"`);
};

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
      writeFileSync(join(out, "sitemap.xml"), sitemap());
    },
  };
};
