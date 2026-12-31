/** Looks up every domain in shared/known.ts: does it take mail, does it guard its name, and whose site is it? */
import { Resolver } from "node:dns/promises";
import { COMPANIES } from "../shared/known.ts";

const [part = 1, parts = 1] = (process.argv[2] ?? "1/1").split("/").map(Number);
const dns = new Resolver({ timeout: 4000, tries: 2 });
const all = COMPANIES.flatMap(({ name, domains }) => domains.map((domain) => ({ name, domain }))).filter((_, i) => i % parts === part - 1);
const flat = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

async function look({ name, domain }: { name: string; domain: string }): Promise<string> {
  const [mx, dmarc, page, icon] = await Promise.all([
    dns.resolveMx(domain).then((r) => r.length > 0, () => false),
    dns.resolveTxt(`_dmarc.${domain}`).then((r) => /p\s*=\s*(\w+)/i.exec(r.map((x) => x.join("")).find((x) => /^v=DMARC1/i.test(x)) ?? "")?.[1] ?? "-", () => "-"),
    fetch(`https://${/\.(com|org|net|io|ai|co|dev|app|tv|so|us|in|eu|fr|de|uk|jp|au|br|ca|es|it|sg|me|club|tech)$/.test(domain) ? "www." : ""}${domain}/`, { headers: { "user-agent": BROWSER, accept: "text/html" }, signal: AbortSignal.timeout(9000) })
      .catch(() => fetch(`https://${domain}/`, { headers: { "user-agent": BROWSER, accept: "text/html" }, signal: AbortSignal.timeout(9000) }))
      .then(async (r) => ({ url: r.url, title: /<title[^>]*>([^<]*)/i.exec((await r.text()).slice(0, 300_000))?.[1].trim() ?? "" }), () => null),
    fetch(`https://icons.duckduckgo.com/ip3/${domain}.ico`, { signal: AbortSignal.timeout(6000) }).then((r) => r.ok, () => false),
  ]);
  const says = !!page && flat(page.title).includes(flat(name));
  const marks = [!mx && "no MX", dmarc === "-" && "no DMARC", !page ? "no page" : !says && `title "${page.title.slice(0, 60)}" at ${new URL(page.url).host}`, !icon && "no icon"].filter(Boolean);
  return `${says && dmarc !== "-" ? "ok  " : "LOOK"} ${name} ${domain} p=${dmarc}${marks.length ? ` [${marks.join(", ")}]` : ""}`;
}

const out: string[] = [];
const next = async (): Promise<void> => {
  for (let x = all.shift(); x; x = all.shift()) out.push(await look(x));
};
await Promise.all(Array.from({ length: 14 }, next));
console.log(out.filter((l) => l.startsWith("LOOK") || l.includes("no icon")).sort().join("\n"));
console.log(`${out.length} looked up, ${out.filter((l) => l.startsWith("ok")).length} fine`);
