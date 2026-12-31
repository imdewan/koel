/** Builds for Vercel into .vercel/output: `npm run build:vercel`. The page is static, everything else is one function. */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { openPostgres } from "../server/db/index.ts";
import { SECURITY_HEADERS } from "../server/env.ts";

const out = ".vercel/output";
const fn = `${out}/functions/server.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync("dist", `${out}/static`, { recursive: true });

await build({
  entryPoints: ["server/vercel.ts"], outfile: `${fn}/index.cjs`, bundle: true, platform: "node", format: "cjs", target: "node24", minify: true, legalComments: "none", logLevel: "warning",
  // Vercel calls the module itself.
  footer: { js: "module.exports=module.exports.default;" },
});
const json = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2));
json(`${fn}/.vc-config.json`, {
  runtime: "nodejs24.x", handler: "index.cjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 60, memory: 1024,
  // Next to the database: every request talks to it, some of them a few times.
  regions: [process.env.MAGPIE_REGION ?? "fra1"],
});
json(`${out}/config.json`, {
  version: 3,
  routes: [
    // These answer with headers of their own.
    { src: "^/(api|mcp|oauth|openapi\\.json|\\.well-known)(/.*)?$", dest: "/server" },
    { src: "^/assets/.*$", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    { src: "^/.*$", headers: SECURITY_HEADERS, continue: true },
    { handle: "filesystem" },
    { src: "^/.*$", dest: "/index.html" },
  ],
});

// A preview must not change the database people are using.
if (process.env.DATABASE_URL && (!process.env.VERCEL || process.env.VERCEL_ENV === "production")) {
  await (await openPostgres(process.env.DATABASE_URL)).close();
  console.log("The database is up to date");
}
console.log(`${out} is ready`);
