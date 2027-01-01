/** Builds the desktop app's code into desktop/build: `node scripts/desktop.ts`. Needs `dist`, from `npm run build`. */
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const { around } = await import("./site.ts");
const out = "desktop/build";
if (!existsSync("dist/app.html")) throw new Error("Run `npm run build` first.");
rmSync(out, { recursive: true, force: true });

const { env } = process;
const clients = {
  ...(env.GOOGLE_DESKTOP_CLIENT_ID ? { google: { id: env.GOOGLE_DESKTOP_CLIENT_ID, secret: env.GOOGLE_DESKTOP_CLIENT_SECRET } } : {}),
  ...(env.MICROSOFT_DESKTOP_CLIENT_ID ? { microsoft: { id: env.MICROSOFT_DESKTOP_CLIENT_ID } } : {}),
};
const code: BuildOptions = { absWorkingDir: process.cwd(), bundle: true, platform: "node", format: "cjs", target: "node24", minify: true, legalComments: "none", logLevel: "warning", external: ["electron", "postgres"] };
await Promise.all([
  // Starts the newest version on the computer. The key that tells real updates from others is part of it.
  build({ ...code, entryPoints: ["desktop/src/loader.ts"], outfile: join(out, "loader.cjs"), define: { UPDATE_PUB: JSON.stringify(env.KOEL_TEST_PUB ?? readFileSync("desktop/update.pub", "utf8").trim()) } }),
  build({ ...code, entryPoints: ["desktop/src/main.ts"], outfile: join(out, "main.cjs"), define: { CLIENTS: JSON.stringify(clients) } }),
  build({ ...code, entryPoints: ["desktop/src/preload.ts"], outfile: join(out, "preload.cjs") }),
  build({ ...code, entryPoints: ["desktop/src/bridge.ts"], outfile: join(out, "bridge.cjs") }),
]);
// The page is served by the app itself, so the parts that only matter in a browser stay out.
const web = new RegExp(`(sw\\.js|manifest\\.webmanifest|\\.map)$|^dist/(mail(/.*)?|${around()}|favicon\\.ico)$`);
cpSync("dist", join(out, "ui"), { recursive: true, filter: (f) => !web.test(f.replaceAll("\\", "/")) });
cpSync("drizzle/sqlite", join(out, "drizzle/sqlite"), { recursive: true });
for (const f of ["trayTemplate.png", "trayTemplate@2x.png", "icon.png"]) copyFileSync(join("brand", f), join(out, f));
copyFileSync("brand/icon.png", join(out, "tray.png"));
console.log("desktop/build is ready");
