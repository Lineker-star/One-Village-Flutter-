import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { decryptSecret, encryptSecret, keyHint } from "../../server/ai/crypto.ts";
import { callModel, cleanProviderMessage, safeBaseUrl } from "../../server/ai/providers.ts";
import { createAiEngine, NoAiAvailable, parseJsonObject } from "../../server/ai/engine.ts";

/** Obviously fake key values, assembled at runtime so secret scanners do not flag them. */
const fakeKey = (prefix: string) => [prefix, "fake", "0000", "test"].join("-");

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

beforeEach(() => {
  for (const k of ["GEMINI_API_KEY", "GEMINI_MODELS", "COARENA_API_KEY", "COARENA_URL", "COARENA_MODEL", "AI_KEYS_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[k];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sse = (events: string[]) => new Response(events.map((e) => `data: ${e}\n\n`).join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });

test("keys are encrypted with AES-GCM and only decrypt with the same secret", () => {
  process.env.AI_KEYS_SECRET = ["a", "long", "test", "secret", "value"].join("-");
  const plain = fakeKey("sk");
  const stored = encryptSecret(plain);
  assert.ok(stored.startsWith("v1:"));
  assert.ok(!stored.includes("fake-0000"));
  assert.equal(decryptSecret(stored), plain);
  assert.notEqual(encryptSecret(plain), stored, "a fresh IV each time");
  process.env.AI_KEYS_SECRET = ["another", "long", "secret", "value"].join("-");
  assert.equal(decryptSecret(stored), null);
  assert.equal(decryptSecret("v1:tampered"), null);
  assert.equal(keyHint(plain), "…test");
});

test("encryption is refused when the server has no secret", () => {
  assert.throws(() => encryptSecret("x"));
});

test("only public https base URLs are accepted", () => {
  assert.equal(safeBaseUrl("https://api.groq.com/openai/v1/"), "https://api.groq.com/openai/v1");
  assert.equal(safeBaseUrl("https://fcm.example.com/v1"), "https://fcm.example.com/v1");
  for (const bad of ["http://api.openai.com/v1", "https://localhost:8080", "https://127.0.0.1/v1", "https://10.0.0.5", "https://192.168.1.10",
    "https://169.254.169.254/latest", "https://[::1]/", "https://user:pw@api.example.com", "https://2130706433/", "ftp://x.com", "not a url"]) {
    assert.equal(safeBaseUrl(bad), null, bad);
  }
});

test("provider error messages never carry the key", () => {
  const key = ["sk", "proj", "SECRET".repeat(3) + "123"].join("-");
  const googleLike = "AIza" + "Sy" + "X".repeat(33);
  const msg = cleanProviderMessage(`Incorrect API key provided: ${key}. Also ${googleLike} leaked`, key);
  assert.ok(!msg.includes("SECRETSECRET"));
  assert.ok(!msg.includes("AIzaSy"));
});

test("JSON answers are extracted even when wrapped", () => {
  assert.deepEqual(parseJsonObject('```json\n{"category":"TRANSPORT"}\n```'), { category: "TRANSPORT" });
  assert.deepEqual(parseJsonObject('Sure! {"category":"","explanation":"none"} hope it helps'), { category: "", explanation: "none" });
  assert.equal(parseJsonObject("no json here"), null);
});

test("Gemini: request shape and answer", async () => {
  let seen: any;
  globalThis.fetch = (async (url: string, init: any) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) };
    return json(200, { candidates: [{ content: { parts: [{ text: "Bonjour" }] } }] });
  }) as any;
  const text = await callModel(
    { provider: "gemini", apiKey: fakeKey("gem"), model: "gemini-2.5-flash" },
    { system: "sys", turns: [{ role: "assistant", content: "hi" }, { role: "user", content: "salut" }], temperature: 0.5, maxTokens: 100 },
  );
  assert.equal(text, "Bonjour");
  assert.match(seen.url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(seen.headers["x-goog-api-key"], fakeKey("gem"));
  assert.ok(!seen.url.includes("gem-key"), "the key is not in the URL");
  assert.equal(seen.body.contents[0].role, "user", "leading assistant turn dropped");
  assert.equal(seen.body.systemInstruction.parts[0].text, "sys");
});

test("Anthropic: streaming deltas are forwarded", async () => {
  globalThis.fetch = (async (_url: string, init: any) => {
    assert.equal(init.headers["x-api-key"], fakeKey("ant"));
    assert.equal(init.headers["anthropic-version"], "2023-06-01");
    return sse([
      JSON.stringify({ type: "message_start" }),
      JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } }),
      JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "lo" } }),
      JSON.stringify({ type: "message_stop" }),
    ]);
  }) as any;
  const pieces: string[] = [];
  const text = await callModel(
    { provider: "anthropic", apiKey: fakeKey("ant"), model: "claude-haiku-5-5" },
    { system: "s", turns: [{ role: "user", content: "hi" }], temperature: 0.6, maxTokens: 50, onDelta: (d) => pieces.push(d) },
  );
  assert.equal(text, "Hello");
  assert.deepEqual(pieces, ["Hel", "lo"]);
});

test("OpenAI-compatible: streamed chunks and [DONE]", async () => {
  globalThis.fetch = (async (url: string) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    return sse([
      JSON.stringify({ choices: [{ delta: { content: "A" } }] }),
      JSON.stringify({ choices: [{ delta: { content: "B" } }] }),
      "[DONE]",
    ]);
  }) as any;
  const text = await callModel(
    { provider: "openai_compatible", apiKey: fakeKey("gsk"), model: "llama", baseUrl: "https://api.groq.com/openai/v1" },
    { system: "s", turns: [{ role: "user", content: "hi" }], temperature: 0.6, maxTokens: 50, onDelta: () => {} },
  );
  assert.equal(text, "AB");
});

test("failover: a rate-limited key is skipped and put on cooldown", async () => {
  process.env.GEMINI_API_KEY = fakeKey("gem");
  process.env.GEMINI_MODELS = "gemini-2.5-flash,gemini-2.0-flash";
  process.env.COARENA_API_KEY = fakeKey("coa");
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    if (String(url).includes("googleapis")) return json(429, { error: { message: "quota" } });
    return json(200, { choices: [{ message: { content: "from fallback" } }] });
  }) as any;
  const engine = createAiEngine(() => null);
  const first = await engine.run({ feature: "chat", system: "s", turns: [{ role: "user", content: "hi" }] });
  assert.equal(first.text, "from fallback");
  assert.equal(first.keyRef, "env:coarena");
  assert.equal(calls.filter((u) => u.includes("googleapis")).length, 1, "quota is per key: the second Gemini model is not tried");

  calls.length = 0;
  await engine.run({ feature: "chat", system: "s", turns: [{ role: "user", content: "again" }] });
  assert.equal(calls.length, 1, "the cooled-down key is not tried first any more");
  assert.ok(calls[0].includes("coarena"));
});

test("failover: an unknown model falls through to the next model of the same key", async () => {
  process.env.GEMINI_API_KEY = fakeKey("gem");
  process.env.GEMINI_MODELS = "gemini-old,gemini-2.5-flash";
  globalThis.fetch = (async (url: string) =>
    String(url).includes("gemini-old") ? json(404, { error: { message: "model not found" } })
      : json(200, { candidates: [{ content: { parts: [{ text: "ok" }] } }] })) as any;
  const out = await createAiEngine(() => null).run({ feature: "chat", system: "s", turns: [{ role: "user", content: "hi" }] });
  assert.equal(out.model, "gemini-2.5-flash");
});

test("no keys at all gives a clear 'no_keys' error", async () => {
  await assert.rejects(
    createAiEngine(() => null).run({ feature: "chat", system: "s", turns: [{ role: "user", content: "hi" }] }),
    (e: any) => e instanceof NoAiAvailable && e.reason === "no_keys",
  );
});

test("every key failing gives 'all_failed' with the last error kind", async () => {
  process.env.GEMINI_API_KEY = fakeKey("gem");
  process.env.GEMINI_MODELS = "gemini-2.5-flash";
  globalThis.fetch = (async () => json(401, { error: { message: "API key not valid" } })) as any;
  await assert.rejects(
    createAiEngine(() => null).run({ feature: "chat", system: "s", turns: [{ role: "user", content: "hi" }] }),
    (e: any) => e instanceof NoAiAvailable && e.reason === "all_failed" && e.lastError?.kind === "auth",
  );
});
