/** The companies whose models Koel can talk to. The server calls them, the settings page lists them. */

export type AiProvider = "google" | "anthropic" | "openai" | "mistral" | "xai" | "deepseek" | "qwen" | "kimi" | "zai" | "openrouter";
export type AiSource = {
  name: string;
  /** Who gets to read the mail, and where they are. */
  who: string;
  /** A small, cheap model that is good enough for mail. People can pick any other. */
  model: string;
  /** Where to make a key. */
  keys: string;
  /** What people should know before they send mail there. */
  note: string;
};

/** Checked on 1 January 2027. */
export const AI_SOURCES: Record<AiProvider, AiSource> = {
  anthropic: { name: "Claude", who: "Anthropic, in the US", model: "claude-haiku-5-5", keys: "https://platform.claude.com/settings/keys", note: "Not used for training unless you allow it. Deleted within 30 days." },
  openai: { name: "OpenAI", who: "OpenAI, in the US", model: "gpt-6-luna", keys: "https://platform.openai.com/api-keys", note: "Not used for training unless you allow it. Logs are kept for up to 30 days." },
  google: { name: "Gemini", who: "Google, in the US", model: "gemini-3.5-flash-lite", keys: "https://aistudio.google.com/apikey", note: "With a key on the free tier, Google may use what is sent to improve its products, and people may read it. With a paid key it does not." },
  mistral: { name: "Mistral", who: "Mistral, in France", model: "mistral-5-nano", keys: "https://console.mistral.ai/api-keys", note: "On the free plan, turn off training in Mistral's own privacy settings first. Logs are kept for 30 days." },
  xai: { name: "Grok", who: "xAI, in the US", model: "grok-4.3", keys: "https://console.x.ai", note: "Read xAI's own terms on what it keeps." },
  openrouter: { name: "OpenRouter", who: "OpenRouter, in the US, and the company behind the model you pick", model: "anthropic/claude-haiku-5.5", keys: "https://openrouter.ai/settings/keys", note: "One key for hundreds of models. Koel only lets it use companies that do not keep your data to train on." },
  deepseek: { name: "DeepSeek", who: "DeepSeek, in China", model: "deepseek-flash", keys: "https://platform.deepseek.com/api_keys", note: "Stored in China. DeepSeek does not promise when it is deleted, or that it is not used for training." },
  qwen: { name: "Qwen", who: "Alibaba Cloud, in Singapore", model: "qwen3.7-flash", keys: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key", note: "Use a key from the Singapore region. Read Alibaba Cloud's own terms on what it keeps." },
  kimi: { name: "Kimi", who: "Moonshot AI, in China", model: "kimi-k3.2-flash", keys: "https://platform.kimi.ai/console/api-keys", note: "Read Moonshot's own terms on what it keeps." },
  zai: { name: "GLM", who: "Z.ai, in China", model: "glm-5.3-flash", keys: "https://z.ai/manage-apikey/apikey-list", note: "Read Z.ai's own terms on what it keeps." },
};
export const AI_PROVIDERS = (Object.keys(AI_SOURCES) as AiProvider[]).sort((a, b) => AI_SOURCES[a].name.localeCompare(AI_SOURCES[b].name));
export const isProvider = (x: unknown): x is AiProvider => typeof x === "string" && Object.hasOwn(AI_SOURCES, x);
/** Names as they appear in an address. Nothing else may end up there. */
export const isModel = (x: unknown): x is string => typeof x === "string" && /^[\w][\w.:@/-]{0,99}$/.test(x) && !x.includes("..");

/** "anthropic/claude-haiku-5-5" as people write it. */
export function modelName(id: string): string {
  const words = id.split("/").at(-1)!.replace(/[-@:](20\d{6}|\d{4}-\d\d-\d\d|latest|preview|free)$/, "").split("-").filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    // Claude writes 5.5 as 5-5.
    if (/^\d$/.test(w) && /^\d$/.test(out.at(-1) ?? "")) out[out.length - 1] += `.${w}`;
    else out.push(/^(gpt|glm|oss)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
  }
  return out.join(" ").replace(/\b(GPT|GLM) (?=\S)/, "$1-").replace("Flash Lite", "Flash-Lite").replace("Deepseek", "DeepSeek");
}
