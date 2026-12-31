import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

/**
 * For agents that can only start a program and talk to it over standard input and output. It passes each
 * message to the running app, with the key the person made for that agent.
 */
type Message = { id?: unknown; method?: string; params?: { name?: string; uri?: string; _meta?: Record<string, unknown> } };
const file = process.argv[2];
const key = process.env.MAGPIE_KEY ?? "";

async function pass(line: string): Promise<void> {
  let message: Message;
  try {
    message = JSON.parse(line) as Message;
  } catch {
    return;
  }
  const say = (text: string) => {
    if (message.id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: text } })}\n`);
  };
  try {
    const { url } = JSON.parse(readFileSync(file, "utf8")) as { url: string };
    const version = message.params?._meta?.["io.modelcontextprotocol/protocolVersion"];
    const name = message.params?.name ?? message.params?.uri;
    const res = await fetch(url, {
      method: "POST",
      body: line,
      headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`,
        ...(typeof version === "string" ? { "mcp-protocol-version": version, "mcp-method": String(message.method), ...(name ? { "mcp-name": `=?base64?${Buffer.from(name).toString("base64")}?=` } : {}) } : {}),
      },
    });
    if (res.status === 401) return say("Magpie does not accept this key. Create a new one in Magpie, under Settings, Agents.");
    const text = (await res.text()).trim();
    if (text) process.stdout.write(`${text.replace(/\n/g, "")}\n`);
  } catch {
    say("Magpie is not running. Open it and try again.");
  }
}

let open = 0;
let ended = false;
const leave = () => ended && !open && process.exit(0);
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  open++;
  void pass(line).finally(() => { open--; leave(); });
}).on("close", () => { ended = true; leave(); });
