import type { AgentId, ModelChoice } from "./types";

/** OpenAI-style chat messages, which OpenRouter accepts for every model it routes to. */
export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface Msg {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  /** Reasoning models (Gemini 3, Claude with thinking) return these; they go back unchanged on the next turn. */
  reasoning_details?: unknown[];
}
export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface Completion {
  message: Msg;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  finishReason: string | null;
}

/**
 * The built-in model for each agent: the "Recommended" pick per task in src/lib/model-catalog.ts (leaderboards
 * read 27 Nov 2026). Cheap models for checklists and summaries, the strongest where the rest of the project
 * depends on the work, and a different vendor for the reviewer so a second model checks the first.
 * The team changes these on the Models page, and a project can override them; MODEL_<AGENT> env vars also work.
 */
export const DEFAULT_MODELS: Record<AgentId, { model: string; maxTokens: number; web?: boolean }> = {
  orchestrator: { model: "anthropic/claude-haiku-5.5", maxTokens: 2000 },
  intake: { model: "anthropic/claude-sonnet-5.5", maxTokens: 4000 },
  research: { model: "google/gemini-4-neon", maxTokens: 8000, web: true },
  ia: { model: "anthropic/claude-opus-5.5", maxTokens: 8000 },
  copy: { model: "google/gemini-4-argon", maxTokens: 8000 },
  moodboard: { model: "google/gemini-4-carbon", maxTokens: 12000, web: true },
  flow: { model: "anthropic/claude-opus-5.5", maxTokens: 8000 },
  wireframe: { model: "anthropic/claude-opus-5.5", maxTokens: 16000 },
  brand: { model: "anthropic/claude-opus-5.5", maxTokens: 16000 },
  visual: { model: "anthropic/claude-opus-5.5", maxTokens: 16000 },
  graphics: { model: "google/gemini-4-argon", maxTokens: 8000 },
  reviewer: { model: "openai/gpt-6.2-astra", maxTokens: 6000, web: true },
  designqa: { model: "anthropic/claude-haiku-5.5", maxTokens: 4000 },
  dev: { model: "anthropic/claude-opus-5.5", maxTokens: 16000 },
  buildqa: { model: "openai/gpt-6.2-sol", maxTokens: 6000 },
};

export type Binding = { model: string; maxTokens: number; web?: boolean };

/** The model an agent uses: built-in, then the env var, then the team's choice, then the project's. */
export function binding(agent: AgentId, ...choices: (ModelChoice | undefined)[]): Binding {
  const d = DEFAULT_MODELS[agent];
  let b: Binding = { ...d, model: process.env[`MODEL_${agent.toUpperCase()}`] || d.model };
  for (const c of choices) {
    if (!c) continue;
    if (c.model) b = { ...b, model: c.model };
    if (typeof c.web === "boolean") b = { ...b, web: c.web };
  }
  return b;
}

/** No key set means the mock model: the whole pipeline runs for free with canned answers. */
export const usingMock = () => !process.env.OPENROUTER_API_KEY || process.env.MODEL_MOCK === "1";

/** OPENROUTER_BASE_URL only exists for tests against a local fake; production always uses openrouter.ai. */
export const baseUrl = () => (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");

export class ModelError extends Error {
  status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
}

export async function openRouter(agent: AgentId, messages: Msg[], tools: ToolDef[], b: Binding = binding(agent)): Promise<Completion> {
  const res = await fetch(`${baseUrl()}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "content-type": "application/json",
      "x-title": "AI Web Studio",
    },
    body: JSON.stringify({
      model: b.model,
      messages,
      tools: tools.length ? tools : undefined,
      max_tokens: b.maxTokens,
      usage: { include: true },
      // Claude only caches when asked. An agent resends its whole conversation every turn, so this cuts the
      // input cost of turns 2 to 30 to about a tenth. OpenAI and Gemini cache on their own.
      cache_control: b.model.startsWith("anthropic/") ? { type: "ephemeral" } : undefined,
      // OpenRouter's web plugin adds live search results for the agents that need sources.
      plugins: b.web ? [{ id: "web", max_results: 5 }] : undefined,
    }),
    signal: AbortSignal.timeout(240_000),
  });
  const body = await res.json().catch(() => ({}));
  // Errors can also arrive inside a 200: at the top level, or on the choice.
  const err = body?.error ?? body?.choices?.[0]?.error;
  if (!res.ok || err || !body?.choices?.length) {
    const status = !res.ok ? res.status : typeof err?.code === "number" ? err.code : 502;
    throw new ModelError(`${b.model}: ${err?.message ?? `OpenRouter ${res.status}${res.ok ? ", empty answer" : ""}`}`, status);
  }
  const choice = body.choices[0];
  const m = choice.message ?? {};
  return {
    message: {
      role: "assistant",
      content: m.content ?? null,
      tool_calls: m.tool_calls?.length ? m.tool_calls : undefined,
      reasoning_details: m.reasoning_details?.length ? m.reasoning_details : undefined,
    },
    model: body.model ?? b.model,
    inputTokens: body.usage?.prompt_tokens ?? 0,
    outputTokens: body.usage?.completion_tokens ?? 0,
    costUsd: typeof body.usage?.cost === "number" ? body.usage.cost : 0,
    finishReason: choice.finish_reason ?? null,
  };
}
