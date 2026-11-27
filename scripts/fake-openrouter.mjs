// A local stand-in for OpenRouter, for testing the real-model code path with no key and no cost.
// It checks every request the way the real API would, answers with the same canned turns as test mode,
// and injects the failures OpenRouter really sends (a 429, an error inside a 200).
//
//   node scripts/fake-openrouter.mjs            (port 4100, log in .data/fake-openrouter.jsonl)
//   OPENROUTER_BASE_URL=http://127.0.0.1:4100 OPENROUTER_API_KEY=test npx next dev -p 3101
//
// Node 22.18+ runs the TypeScript agent file directly (type stripping).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { AGENTS, mockTurn } from "../src/lib/agents.ts";
import { binding } from "../src/lib/models.ts";

const PORT = Number(process.env.FAKE_PORT || 4100);
const LOG = path.resolve(process.env.FAKE_LOG || ".data/fake-openrouter.jsonl");
fs.mkdirSync(path.dirname(LOG), { recursive: true });
const MODELS = new Set(Object.keys(AGENTS).map((a) => binding(a).model));
let calls = 0;

function problems(body, auth) {
  const p = [];
  if (auth !== "Bearer test") p.push({ status: 401, msg: "No auth credentials found" });
  if (!MODELS.has(body.model)) p.push({ status: 400, msg: `${body.model} is not a valid model ID` });
  if (!Array.isArray(body.messages) || body.messages[0]?.role !== "system") p.push({ status: 400, msg: "messages must start with a system message" });
  if (!body.usage?.include) p.push({ status: 400, msg: "test: usage.include missing (cost would not be reported)" });
  if (body.model?.startsWith("anthropic/") && body.cache_control?.type !== "ephemeral") p.push({ status: 400, msg: "test: Claude request without cache_control" });
  // Tool results must answer a tool call from the assistant turn right before them.
  const open = new Set();
  for (const m of body.messages ?? []) {
    if (m.role === "assistant") {
      open.clear();
      for (const c of m.tool_calls ?? []) open.add(c.id);
      // Reasoning models refuse a tool turn that comes back without its reasoning (Gemini's thought signature).
      if (m.tool_calls?.length && !m.reasoning_details?.length) p.push({ status: 400, msg: "Function call is missing a thought_signature" });
    } else if (m.role === "tool") {
      if (!open.delete(m.tool_call_id)) p.push({ status: 400, msg: `tool result ${m.tool_call_id} has no matching tool call` });
    } else if (open.size) p.push({ status: 400, msg: `tool calls ${[...open].join(", ")} have no result` });
  }
  for (const t of body.tools ?? []) {
    if (t.type !== "function" || !t.function?.name || t.function.parameters?.type !== "object") p.push({ status: 400, msg: `bad tool definition ${t.function?.name}` });
  }
  return p;
}

const agentFor = (system) => Object.values(AGENTS).find((a) => a.prompt === system)?.id;

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const send = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.method === "GET" && req.url === "/key") return send(200, { data: { usage: calls * 0.001, limit: 5, limit_remaining: 5 - calls * 0.001 } });
    if (req.method !== "POST" || req.url !== "/chat/completions") return send(404, { error: { code: 404, message: "not found" } });
    let body;
    try { body = JSON.parse(raw); } catch { return send(400, { error: { code: 400, message: "invalid JSON" } }); }
    const n = ++calls;
    const agent = agentFor(body.messages?.[0]?.content);
    const bad = problems(body, req.headers.authorization);
    if (!agent) bad.push({ status: 400, msg: "test: system prompt matches no agent" });
    const entry = { n, at: new Date().toISOString(), model: body.model, agent, turns: body.messages?.length, web: !!body.plugins?.length, cache: !!body.cache_control };
    if (bad.length) {
      fs.appendFileSync(LOG, JSON.stringify({ ...entry, result: "rejected", bad }) + "\n");
      return send(bad[0].status, { error: { code: bad[0].status, message: bad.map((b) => b.msg).join("; ") } });
    }
    // While .data/fake-402 exists, behave like an account with no credits left (must stop, not retry).
    if (fs.existsSync(path.join(path.dirname(LOG), "fake-402"))) {
      fs.appendFileSync(LOG, JSON.stringify({ ...entry, result: "402" }) + "\n");
      return send(402, { error: { code: 402, message: "Insufficient credits. Add more using https://openrouter.ai/credits" } });
    }
    // Real failures, once each: a rate limit, then an error inside a 200 (both must be retried, not fatal).
    if (n === 3) { fs.appendFileSync(LOG, JSON.stringify({ ...entry, result: "429" }) + "\n"); return send(429, { error: { code: 429, message: "Rate limit exceeded" } }); }
    if (n === 7) { fs.appendFileSync(LOG, JSON.stringify({ ...entry, result: "200-error" }) + "\n"); return send(200, { id: "gen-x", error: { code: 502, message: "Provider returned error" } }); }

    const message = mockTurn(agent, body.messages);
    if (message.tool_calls) message.reasoning_details = [{ type: "reasoning.encrypted", data: `sig-${n}`, id: `r${n}`, format: "google-gemini-v1" }];
    const inputTokens = raw.length >> 2, outputTokens = JSON.stringify(message).length >> 2;
    fs.appendFileSync(LOG, JSON.stringify({ ...entry, result: "ok", tools: message.tool_calls?.map((c) => c.function.name) }) + "\n");
    send(200, {
      id: `gen-${n}`, model: body.model,
      choices: [{ index: 0, finish_reason: message.tool_calls ? "tool_calls" : "stop", message }],
      usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens, cost: 0.001 },
    });
  });
}).listen(PORT, "127.0.0.1", () => console.log(`fake OpenRouter on http://127.0.0.1:${PORT}, log ${LOG}`));
