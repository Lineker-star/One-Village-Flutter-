// One call to one AI provider, with optional streaming. Plain fetch for every provider, so
// Gemini, OpenAI (and any OpenAI-compatible API: Groq, OpenRouter, DeepSeek, Mistral, Together,
// Coarena…) and Anthropic all behave the same way for the failover engine in engine.ts.

export type ProviderKind = "gemini" | "openai" | "anthropic" | "openai_compatible";

export interface ModelTarget {
  provider: ProviderKind;
  apiKey: string;
  model: string;
  baseUrl?: string | null;
}

export interface Turn { role: "user" | "assistant"; content: string }

export interface CallInput {
  system: string;
  turns: Turn[];
  /** Attached to the last user turn. Base64 without the data: prefix. */
  image?: { mimeType: string; data: string };
  temperature: number;
  maxTokens: number;
  json?: boolean;
  /** When set, text is streamed into it as it arrives. */
  onDelta?: (text: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class ProviderError extends Error {
  status: number;
  kind: "auth" | "quota" | "unavailable" | "bad_request" | "not_found" | "timeout" | "network" | "empty";
  constructor(message: string, status: number, kind: ProviderError["kind"]) {
    super(message);
    this.status = status;
    this.kind = kind;
  }
}

const DEFAULT_URLS: Record<ProviderKind, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  openai_compatible: "",
};

function kindForStatus(status: number): ProviderError["kind"] {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "quota";
  if (status === 404) return "not_found";
  if (status >= 500) return "unavailable";
  return "bad_request";
}

/** Strips anything key-like from a provider error before it is logged or stored. */
export function cleanProviderMessage(text: string, apiKey?: string): string {
  let t = String(text || "");
  if (apiKey && apiKey.length >= 6) t = t.split(apiKey).join("***");
  return t
    .replace(/\b(sk|pk|rk|gsk|xai|AIza)[-_A-Za-z0-9]{6,}/g, "***")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

async function failFrom(resp: Response, target: ModelTarget): Promise<never> {
  const body = await resp.text().catch(() => "");
  let detail = body;
  try {
    const j = JSON.parse(body);
    detail = j?.error?.message || j?.message || j?.error?.type || body;
  } catch { /* not JSON */ }
  throw new ProviderError(
    `${resp.status} ${cleanProviderMessage(detail, target.apiKey)}`,
    resp.status,
    kindForStatus(resp.status),
  );
}

/** Reads a server-sent-events body, calling onEvent with each `data:` payload. */
async function readSse(resp: Response, onEvent: (data: string) => void) {
  if (!resp.body) throw new ProviderError("no response body", 502, "unavailable");
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx).replace(/^\r?\n\r?\n/, "");
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data) onEvent(data);
    }
  }
  if (buffer.trim().startsWith("data:")) onEvent(buffer.trim().slice(5).trimStart());
}

// Gemini wants alternating user/model turns starting with a user turn; so does Anthropic.
function alternate(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    if (!t.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${t.content}`;
    else out.push({ role: t.role, content: t.content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

async function callGemini(t: ModelTarget, input: CallInput, signal: AbortSignal): Promise<string> {
  const base = (t.baseUrl || DEFAULT_URLS.gemini).replace(/\/+$/, "");
  const turns = alternate(input.turns);
  const contents = turns.map((m, i) => {
    const parts: any[] = [];
    if (input.image && i === turns.length - 1) parts.push({ inlineData: { mimeType: input.image.mimeType, data: input.image.data } });
    parts.push({ text: m.content });
    return { role: m.role === "assistant" ? "model" : "user", parts };
  });
  const body = {
    systemInstruction: { parts: [{ text: input.system }] },
    contents,
    generationConfig: {
      temperature: input.temperature,
      maxOutputTokens: input.maxTokens,
      ...(input.json ? { responseMimeType: "application/json" } : {}),
    },
  };
  const model = encodeURIComponent(t.model.replace(/^models\//, ""));
  const stream = !!input.onDelta;
  const url = `${base}/models/${model}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": t.apiKey },
    body: JSON.stringify(body),
    signal,
  });
  if (!resp.ok) await failFrom(resp, t);
  const textOf = (j: any) => (j?.candidates?.[0]?.content?.parts || []).map((p: any) => (p?.thought ? "" : p?.text || "")).join("");
  if (!stream) {
    const j: any = await resp.json();
    const blocked = j?.promptFeedback?.blockReason;
    const text = textOf(j);
    if (!text) throw new ProviderError(blocked ? `blocked: ${blocked}` : "empty response", 502, "empty");
    return text;
  }
  let acc = "";
  await readSse(resp, (data) => {
    try {
      const piece = textOf(JSON.parse(data));
      if (piece) { acc += piece; input.onDelta!(piece); }
    } catch { /* keep-alive or partial line */ }
  });
  return acc;
}

async function callOpenAi(t: ModelTarget, input: CallInput, signal: AbortSignal): Promise<string> {
  const base = (t.baseUrl || DEFAULT_URLS.openai).replace(/\/+$/, "");
  const official = t.provider === "openai";
  const messages: any[] = [{ role: "system", content: input.system }];
  input.turns.forEach((m, i) => {
    if (input.image && i === input.turns.length - 1 && m.role === "user") {
      messages.push({
        role: "user",
        content: [
          { type: "text", text: m.content },
          { type: "image_url", image_url: { url: `data:${input.image.mimeType};base64,${input.image.data}` } },
        ],
      });
    } else messages.push({ role: m.role, content: m.content });
  });
  const stream = !!input.onDelta;
  const build = (lean: boolean) => ({
    model: t.model,
    messages,
    ...(lean ? {} : { temperature: input.temperature }),
    ...(lean ? {} : official ? { max_completion_tokens: input.maxTokens } : { max_tokens: input.maxTokens }),
    ...(input.json && official ? { response_format: { type: "json_object" } } : {}),
    ...(stream ? { stream: true } : {}),
  });
  const send = (lean: boolean) => fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${t.apiKey}` },
    body: JSON.stringify(build(lean)),
    signal,
  });
  let resp = await send(false);
  // Some models refuse a custom temperature or token limit: retry once without them.
  if (resp.status === 400) {
    const text = await resp.clone().text().catch(() => "");
    if (/temperature|max_tokens|max_completion_tokens|unsupported/i.test(text)) resp = await send(true);
  }
  if (!resp.ok) await failFrom(resp, t);
  if (!stream) {
    const j: any = await resp.json();
    const text = j?.choices?.[0]?.message?.content;
    const out = Array.isArray(text) ? text.map((p: any) => p?.text || "").join("") : text;
    if (!out) throw new ProviderError("empty response", 502, "empty");
    return out;
  }
  let acc = "";
  await readSse(resp, (data) => {
    if (data === "[DONE]") return;
    try {
      const piece = JSON.parse(data)?.choices?.[0]?.delta?.content;
      if (piece) { acc += piece; input.onDelta!(piece); }
    } catch { /* ignore */ }
  });
  return acc;
}

async function callAnthropic(t: ModelTarget, input: CallInput, signal: AbortSignal): Promise<string> {
  const base = (t.baseUrl || DEFAULT_URLS.anthropic).replace(/\/+$/, "");
  const turns = alternate(input.turns);
  const messages = turns.map((m, i) => {
    if (input.image && i === turns.length - 1 && m.role === "user") {
      return {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: input.image.mimeType, data: input.image.data } },
          { type: "text", text: m.content },
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
  const stream = !!input.onDelta;
  const system = input.json ? `${input.system}\n\nRespond with a single JSON object and nothing else.` : input.system;
  const resp = await fetch(`${base}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": t.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: t.model,
      max_tokens: input.maxTokens,
      temperature: Math.min(1, Math.max(0, input.temperature)),
      system,
      messages,
      ...(stream ? { stream: true } : {}),
    }),
    signal,
  });
  if (!resp.ok) await failFrom(resp, t);
  if (!stream) {
    const j: any = await resp.json();
    const text = (j?.content || []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("");
    if (!text) throw new ProviderError("empty response", 502, "empty");
    return text;
  }
  let acc = "";
  let streamError = "";
  await readSse(resp, (data) => {
    try {
      const evt = JSON.parse(data);
      if (evt?.type === "content_block_delta" && evt.delta?.type === "text_delta" && evt.delta.text) {
        acc += evt.delta.text;
        input.onDelta!(evt.delta.text);
      } else if (evt?.type === "error") {
        streamError = evt.error?.message || "stream error";
      }
    } catch { /* ignore */ }
  });
  if (!acc && streamError) throw new ProviderError(cleanProviderMessage(streamError, t.apiKey), 529, "unavailable");
  return acc;
}

/** Makes one call. Throws ProviderError; never includes the API key in a message. */
export async function callModel(target: ModelTarget, input: CallInput): Promise<string> {
  const timeoutMs = input.timeoutMs ?? 25_000;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onAbort);
  // For streams the timer covers the wait for the first token; it is cleared once text flows.
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => controller.abort(), timeoutMs);
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const wrapped: CallInput = input.onDelta
    ? { ...input, onDelta: (d) => { clear(); input.onDelta!(d); } }
    : input;
  try {
    const run = target.provider === "gemini" ? callGemini
      : target.provider === "anthropic" ? callAnthropic
      : callOpenAi;
    const text = await run(target, wrapped, controller.signal);
    if (!text.trim()) throw new ProviderError("empty response", 502, "empty");
    return text;
  } catch (err: any) {
    if (err instanceof ProviderError) throw err;
    if (controller.signal.aborted && !input.signal?.aborted) throw new ProviderError(`timed out after ${timeoutMs} ms`, 504, "timeout");
    if (input.signal?.aborted) throw new ProviderError("cancelled", 499, "network");
    throw new ProviderError(cleanProviderMessage(err?.message || String(err), target.apiKey), 502, "network");
  } finally {
    clear();
    input.signal?.removeEventListener("abort", onAbort);
  }
}

/** https only, and no loopback or private-network hosts (the URL is fetched by the server). */
export function safeBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return null;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return null;
  if (h.includes(":") && (h === "::1" || h.startsWith("::") || /^(fc|fd|fe80)/.test(h))) return null;
  if (/^\d+$/.test(h) || /^0x/i.test(h)) return null;
  return u.toString().replace(/\/+$/, "");
}
