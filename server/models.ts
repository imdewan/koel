import { AI_SOURCES, type AiProvider, isModel } from "../shared/ai.ts";
import type { Json } from "./http.ts";

/** One way to ask, whichever company answers. Nothing that passes through is stored or logged. */

export type Ask = { system: string; user: string; schema?: object; max: number };
export type Using = { by: AiProvider; model: string; key: string };
export type Spent = { tokens: number };
export type Answer = { model: string; chunks: AsyncGenerator<string>; /** Filled in once the answer is complete. */ spent: Spent };

export class AiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const nameOf = (by: AiProvider): string => AI_SOURCES[by].name;
export const busy = (by: AiProvider): string => `${nameOf(by)} is busy right now. Try again in a minute.`;
export const refusedKey = (by: AiProvider): string => `${nameOf(by)} did not accept the key.`;

/** Two of them insist that every field is named as required, and that there are no others. */
function strict(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strict);
  if (!schema || typeof schema !== "object") return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strict(v)])) as Json;
  if (out.type === "object" && out.properties) Object.assign(out, { required: Object.keys(out.properties as object), additionalProperties: false });
  return out;
}

/* How each of them wants to be asked. `plain` leaves out everything a model might not know. */

type Call = { url: string; headers: Record<string, string>; body: object };
type Way = { call: (u: Using, ask: Ask, plain: boolean) => Call; read: (e: Json, spent: Spent) => string; list: (key: string) => { url: string; headers: Record<string, string> } };

/** Models think before they write, and that counts too. */
const ROOM = 2000;
const inJson = (ask: Ask): string => (ask.schema ? `${ask.system}\n\nAnswer with one JSON object and nothing else. It has to fit this JSON schema:\n${JSON.stringify(strict(ask.schema))}` : ask.system);

const google: Way = {
  call: ({ model, key }, ask, plain) => ({
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    headers: { "x-goog-api-key": key },
    body: {
      systemInstruction: { parts: [{ text: plain ? inJson(ask) : ask.system }] }, contents: [{ role: "user", parts: [{ text: ask.user }] }],
      generationConfig: { maxOutputTokens: ask.max + ROOM, ...(plain ? {} : { thinkingConfig: { thinkingLevel: "low" } }), ...(ask.schema ? { responseMimeType: "application/json", ...(plain ? {} : { responseJsonSchema: ask.schema }) } : {}) },
    },
  }),
  read: (e, spent) => {
    if (e.usageMetadata?.totalTokenCount) spent.tokens = Number(e.usageMetadata.totalTokenCount);
    return (e.candidates?.[0]?.content?.parts ?? []).filter((p: Json) => p.text && !p.thought).map((p: Json) => p.text).join("");
  },
  list: (key) => ({ url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", headers: { "x-goog-api-key": key } }),
};

const CLAUDE = { "anthropic-version": "2026-10-21" };
const anthropic: Way = {
  call: ({ model, key }, ask, plain) => ({
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": key, ...CLAUDE },
    body: {
      model, max_tokens: ask.max + ROOM, stream: true, system: plain ? inJson(ask) : ask.system, messages: [{ role: "user", content: ask.user }],
      ...(plain ? {} : { output_config: { effort: "low", ...(ask.schema ? { format: { type: "json_schema", schema: strict(ask.schema) } } : {}) } }),
    },
  }),
  read: (e, spent) => {
    const u = e.message?.usage ?? e.usage;
    // The start says what went in, the end what came out.
    if (e.type === "message_start" && u) spent.tokens = Number(u.input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0);
    else if (e.type === "message_delta" && u) spent.tokens += Number(u.output_tokens ?? 0);
    if (e.type === "error") throw new AiError(503, busy("anthropic"));
    return e.type === "content_block_delta" && e.delta?.type === "text_delta" ? String(e.delta.text) : "";
  },
  list: (key) => ({ url: "https://api.anthropic.com/v1/models?limit=1000", headers: { "x-api-key": key, ...CLAUDE } }),
};

type Dialect = { base: string; /** What the field for the longest answer is called. */ max: "max_tokens" | "max_completion_tokens"; /** Whether it can be held to a schema, or only to JSON. */ schema: boolean; extra?: object; usage?: boolean };
const DIALECTS: Record<Exclude<AiProvider, "google" | "anthropic">, Dialect> = {
  openai: { base: "https://api.openai.com/v1", max: "max_completion_tokens", schema: true, extra: { reasoning_effort: "low", store: false }, usage: true },
  mistral: { base: "https://api.mistral.ai/v1", max: "max_tokens", schema: true },
  xai: { base: "https://api.x.ai/v1", max: "max_completion_tokens", schema: true, usage: true },
  deepseek: { base: "https://api.deepseek.com", max: "max_tokens", schema: false, extra: { thinking: { type: "disabled" } }, usage: true },
  qwen: { base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", max: "max_tokens", schema: true, extra: { enable_thinking: false }, usage: true },
  kimi: { base: "https://api.moonshot.ai/v1", max: "max_completion_tokens", schema: true, extra: { reasoning_effort: "low" }, usage: true },
  zai: { base: "https://api.z.ai/api/paas/v4", max: "max_tokens", schema: false, extra: { reasoning_effort: "low" } },
  openrouter: { base: "https://openrouter.ai/api/v1", max: "max_tokens", schema: true, extra: { reasoning: { effort: "low" } }, usage: true },
};
const compatible = (by: keyof typeof DIALECTS): Way => {
  const d = DIALECTS[by];
  return {
    call: ({ model, key }, ask, plain) => ({
      url: `${d.base}/chat/completions`,
      headers: { authorization: `Bearer ${key}` },
      body: {
        model, stream: true, [d.max]: ask.max + ROOM,
        messages: [{ role: "system", content: plain || !d.schema ? inJson(ask) : ask.system }, { role: "user", content: ask.user }],
        // Also when everything else is left out: only companies that do not keep what they are sent.
        ...(by === "openrouter" ? { provider: { data_collection: "deny" } } : {}),
        ...(plain ? {} : { ...d.extra, ...(d.usage ? { stream_options: { include_usage: true } } : {}), ...(ask.schema ? { response_format: d.schema ? { type: "json_schema", json_schema: { name: "answer", strict: true, schema: strict(ask.schema) } } : { type: "json_object" } } : {}) }),
      },
    }),
    read: (e, spent) => {
      if (e.usage?.total_tokens) spent.tokens = Number(e.usage.total_tokens);
      if (e.error) throw new AiError(503, busy(by));
      const said = e.choices?.[0]?.delta?.content;
      // Mistral sends pieces of a list when a model thinks first.
      return typeof said === "string" ? said : Array.isArray(said) ? said.filter((p: Json) => p.type === "text").map((p: Json) => p.text).join("") : "";
    },
    list: (key) => ({ url: `${d.base}/models`, headers: { authorization: `Bearer ${key}` } }),
  };
};
const WAYS = Object.fromEntries((Object.keys(AI_SOURCES) as AiProvider[]).map((by) => [by, by === "google" ? google : by === "anthropic" ? anthropic : compatible(by)])) as Record<AiProvider, Way>;

/** Models that turned down the finer points once. They are asked the simple way from then on. */
const simple = new Set<string>();

export async function open(u: Using, ask: Ask, signal: AbortSignal): Promise<Answer> {
  const way = WAYS[u.by];
  const id = `${u.by} ${u.model}`;
  const send = (plain: boolean) => {
    const { url, headers, body } = way.call(u, ask, plain);
    return fetch(url, { method: "POST", signal, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  };
  const first = simple.has(id);
  let res = await send(first);
  let why = res.ok ? "" : await reason(res);
  if (!first && (res.status === 400 || res.status === 422) && !badKey(res.status, why)) {
    const again = await send(true);
    if (again.ok) {
      if (simple.size > 500) simple.clear();
      simple.add(id);
      res = again;
    } else why = (await reason(again)) || why;
  }
  // Overloaded for a moment is the most common trouble there is, and mostly gone a second later.
  if (res.status >= 500) {
    await new Promise((done) => setTimeout(done, 900));
    res = await send(simple.has(id));
    if (!res.ok) why = await reason(res);
  }
  if (!res.ok || !res.body) throw trouble(u, res.status, why);
  const spent: Spent = { tokens: 0 };
  return { model: u.model, chunks: read(u.by, res.body, way, spent), spent };
}

const reason = async (res: Response): Promise<string> => (await res.text().catch(() => "")).slice(0, 4000);
/** Google and xAI say 400 for a wrong key, the rest 401. */
const badKey = (status: number, why: string): boolean => status === 401 || /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED|incorrect api key|invalid api.?key|authentication_error/i.test(why);
function trouble({ by, model }: Using, status: number, why: string): AiError {
  const name = nameOf(by);
  if (badKey(status, why)) return new AiError(400, refusedKey(by));
  if (status === 402 || /insufficient[_ ](balance|quota|credits)|credit balance|billing/i.test(why)) return new AiError(402, `There is no credit left on the ${name} account.`);
  if (status === 404 || /model[_ ]not[_ ]found|does not exist|no endpoints found|unknown model/i.test(why)) return new AiError(400, `${name} has no model called ${model} for this key. Pick another in Settings.`);
  if (status === 403) return new AiError(400, `${name} does not let this key use ${model}.`);
  if (status === 429) return new AiError(429, `The ${name} key has reached its limit for now. Try again later.`);
  return new AiError(status, busy(by));
}

/** An event stream, as pieces of text. */
async function* read(by: AiProvider, source: ReadableStream<Uint8Array>, way: Way, spent: Spent): AsyncGenerator<string> {
  let kept = "";
  let any = false;
  for await (const piece of source.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>) as unknown as AsyncIterable<string>) {
    kept += piece;
    const lines = kept.split(/\r?\n/);
    kept = lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith("data:") || /^data:\s*\[DONE\]/.test(l)) continue;
      const said = way.read(JSON.parse(l.slice(5)) as Json, spent);
      if (said) {
        any = true;
        yield said;
      }
    }
  }
  if (!any) throw new AiError(422, `${nameOf(by)} gave no answer to that.`);
}

/** Some models wrap JSON in a code block, or say a word before it. */
export function parse(all: string): Json {
  try {
    return JSON.parse(all) as Json;
  } catch {
    return JSON.parse(all.slice(all.indexOf("{"), all.lastIndexOf("}") + 1)) as Json;
  }
}

/** The models a key can use. Asking for them also shows that the key works. */
export async function models(by: AiProvider, key: string, signal: AbortSignal): Promise<string[]> {
  const { url, headers } = WAYS[by].list(key);
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw trouble({ by, model: "", key }, res.status, await reason(res));
  const { data, models: theirs } = (await res.json()) as { data?: Json[]; models?: Json[] };
  const ids = (data ?? theirs ?? []).filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent")).map((m) => String(m.id ?? m.name ?? "").replace(/^models\//, ""));
  // OpenRouter shows its list to anybody, so the key has to be checked on its own.
  if (by === "openrouter") {
    const mine = await fetch("https://openrouter.ai/api/v1/key", { headers, signal });
    if (!mine.ok) throw trouble({ by, model: "", key }, mine.status, await reason(mine));
  }
  return [...new Set(ids.filter(isModel))].filter((id) => !/embed|whisper|tts|image|audio|realtime|moderation|transcri|dall-e|sora|veo|imagen|ocr|live|rerank|guard|asr|lyria|robotics|speech/i.test(id)).sort().slice(0, 800);
}
