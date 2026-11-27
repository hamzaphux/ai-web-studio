import type { AgentId, ModelChoices } from "./types";

export interface CatalogModel { id: string; name: string; inPerM: number; outPerM: number; context: number }

/**
 * Every OpenRouter model that can call tools (our agents need tools), from OpenRouter's public list.
 * Cached for an hour. Empty if OpenRouter can't be reached; choices are then checked by shape only.
 */
export async function modelCatalog(): Promise<CatalogModel[]> {
  try {
    const r = await fetch("https://openrouter.ai/api/v1/models", { next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return [];
    const body = (await r.json()) as {
      data?: { id: string; name?: string; context_length?: number; pricing?: { prompt?: string; completion?: string }; supported_parameters?: string[] }[];
    };
    return (body.data ?? [])
      .filter((m) => m.supported_parameters?.includes("tools") && !m.id.endsWith(":batch"))
      .map((m) => ({
        id: m.id, name: m.name ?? m.id, context: m.context_length ?? 0,
        inPerM: Number(m.pricing?.prompt ?? 0) * 1e6, outPerM: Number(m.pricing?.completion ?? 0) * 1e6,
      }))
      // "~vendor/x-latest" ids are OpenRouter's always-newest aliases: file them with their vendor.
      .sort((a, b) => a.id.replace(/^~/, "").localeCompare(b.id.replace(/^~/, "")));
  } catch {
    return [];
  }
}

const money = (n: number) => (n >= 10 ? n.toFixed(0) : n >= 1 ? String(Number(n.toFixed(2))) : String(Number(n.toFixed(3))));
export const price = (m?: CatalogModel) =>
  !m ? "" : m.inPerM === 0 && m.outPerM === 0 ? "free" : `$${money(m.inPerM)} in · $${money(m.outPerM)} out per 1M tokens`;

/** The agents the owner picks models for, in pipeline order, with what each one does. */
export const TASKS: { agent: AgentId; what: string }[] = [
  { agent: "intake", what: "Reads the brief, writes the PRD and backlog, asks the first questions" },
  { agent: "research", what: "Competitors and reference sites, with sources" },
  { agent: "ia", what: "Information architecture and the sitemap" },
  { agent: "reviewer", what: "Challenges each deliverable. Best from a different vendor than the authors" },
  { agent: "copy", what: "Voice, messaging and the copy for every page" },
  { agent: "moodboard", what: "Moodboard references and what to take from each" },
  { agent: "flow", what: "User flows for every key journey" },
  { agent: "wireframe", what: "Wireframes for every page" },
  { agent: "brand", what: "Three brand directions" },
  { agent: "visual", what: "Hi-fi screens" },
  { agent: "graphics", what: "Page graphics and the photo shot list" },
  { agent: "designqa", what: "Design QA checks before Gate 3" },
  { agent: "orchestrator", what: "Gate posts and the design handover" },
];

/** A model we recommend for a task, and why, shown at the top of that task's model picker. */
export interface Recommendation { model: string; tag: "Recommended" | "Best quality" | "Budget pick"; why: string }

/**
 * Picks per task from independent leaderboards read on 27 Nov 2026: Artificial Analysis Intelligence Index
 * (AA), Arena WebDev / Text / Creative Writing / Search / Agent leaderboards, GDPval-AA, LiveBench Research and
 * Terminal-Bench 4.0. Most authors are Claude, so the reviewer is from another vendor. Revisit when models
 * change: these are dated facts, not permanent truths.
 */
export const RECOMMENDED: Partial<Record<AgentId, Recommendation[]>> = {
  intake: [
    { model: "anthropic/claude-sonnet-5.5", tag: "Recommended", why: "AA index 55 and #3 on GDPval (real work tasks). Same price as GPT-6.2 Sol, and keeps the reviewer's vendor separate." },
    { model: "anthropic/claude-haiku-5.5", tag: "Budget pick", why: "Best AA score under $1 (37) at a twentieth of the price. Fine for short briefs." },
  ],
  research: [
    { model: "google/gemini-4-neon", tag: "Recommended", why: "Tied #1 on LiveBench Research (94.5%) and AA index 62, at less than half Claude Fable's price." },
    { model: "qwen/qwen3.8-max-0902", tag: "Budget pick", why: "#2 on the Arena Search leaderboard (1261), at $2 / $6." },
  ],
  ia: [
    { model: "anthropic/claude-opus-5.5", tag: "Recommended", why: "#1 on GDPval (1866) and AA index 59: the strongest at structured, real-world planning work." },
    { model: "anthropic/claude-sonnet-5.5", tag: "Budget pick", why: "GDPval 1838, close behind Opus at half the price." },
  ],
  reviewer: [
    { model: "openai/gpt-6.2-astra", tag: "Recommended", why: "AA index 62 (tied #2), from a different vendor than the Claude authors, so it catches what they miss." },
    { model: "openai/gpt-6.2-sol", tag: "Budget pick", why: "AA index 57 at a quarter of Astra's price, still a different vendor." },
  ],
  copy: [
    { model: "google/gemini-4-argon", tag: "Recommended", why: "#2 in Arena Creative Writing (1521), 4 points behind #1 at a quarter of the price." },
    { model: "anthropic/claude-fable-5.2", tag: "Best quality", why: "#1 in Arena Creative Writing (1525). Worth it for flagship pages." },
  ],
  moodboard: [
    { model: "google/gemini-4-carbon", tag: "Recommended", why: "#1 in Arena Text (1527) and #4 in Arena WebDev: good taste in sites and the words to explain it." },
    { model: "google/gemini-3.8-flash", tag: "Budget pick", why: "#11 in Arena Text (1498) at under half the price." },
  ],
  flow: [
    { model: "anthropic/claude-opus-5.5", tag: "Recommended", why: "#2 on the Arena Agent leaderboard (1342) and AA index 59: thorough with steps and edge cases." },
    { model: "anthropic/claude-sonnet-5.5", tag: "Budget pick", why: "Arena Agent 1292 and AA index 55, at half the price." },
  ],
  wireframe: [
    { model: "anthropic/claude-opus-5.5", tag: "Recommended", why: "#2 in Arena WebDev (1820, 2 points behind #1 at half its price) and #1 on Terminal-Bench 4.0. It writes the Figma scripts." },
    { model: "anthropic/claude-sonnet-5.5", tag: "Budget pick", why: "#3 in Arena WebDev (1773), at half Opus's price." },
  ],
  brand: [
    { model: "anthropic/claude-opus-5.5", tag: "Recommended", why: "#2 in Arena WebDev (1820) and #1 on Terminal-Bench 4.0. Writes the Figma scripts for the brand boards." },
    { model: "anthropic/claude-fable-5.2", tag: "Best quality", why: "#1 in Arena WebDev (1822) and #1 in Creative Writing, at twice Opus's price." },
  ],
  visual: [
    { model: "anthropic/claude-opus-5.5", tag: "Recommended", why: "#2 in Arena WebDev (1820) and #1 on Terminal-Bench 4.0. Writes the long Figma scripts for hi-fi screens." },
    { model: "google/gemini-4-carbon", tag: "Budget pick", why: "#4 in Arena WebDev (1769), half Opus's price, and much longer output (944K tokens) for very large scripts." },
  ],
  graphics: [
    { model: "google/gemini-4-argon", tag: "Recommended", why: "#2 in Arena Creative Writing (1521): vivid, specific shot lists and briefs." },
    { model: "google/gemini-3.8-flash", tag: "Budget pick", why: "#10 in Arena Creative Writing (1490) at under half the price." },
  ],
  designqa: [
    { model: "anthropic/claude-haiku-5.5", tag: "Recommended", why: "Best AA score under $1 (37). Checklist work doesn't need a big model." },
    { model: "openai/gpt-6-luna", tag: "Budget pick", why: "The cheapest model AA measured per task ($0.15), AA index 28." },
  ],
  orchestrator: [
    { model: "anthropic/claude-haiku-5.5", tag: "Recommended", why: "Short gate summaries: best AA score under $1 (37)." },
    { model: "deepseek/deepseek-v4.1-flash-1017", tag: "Budget pick", why: "Fastest output measured and the cheapest blended price; #1 on OpenRouter by usage." },
  ],
};

const SHAPE = /^~?[a-z0-9][\w.-]*\/[\w.:-]+$/i;

/**
 * Reads model choices from a form: fields model_<agent>, and web_<agent> when withWeb. A blank model means
 * no override. Returns the choices, or the first problem in plain words.
 */
export function parseChoices(form: FormData, catalog: CatalogModel[], withWeb: boolean): { models: ModelChoices } | { error: string } {
  const known = new Set(catalog.map((m) => m.id));
  const models: ModelChoices = {};
  for (const { agent } of TASKS) {
    const model = String(form.get(`model_${agent}`) ?? "").trim();
    if (model) {
      if (!SHAPE.test(model)) return { error: `"${model}" doesn't look like an OpenRouter model id (vendor/model).` };
      if (known.size && !known.has(model)) return { error: `"${model}" isn't an OpenRouter model that can use tools. Pick one from the list.` };
    }
    const web = withWeb ? form.get(`web_${agent}`) === "on" : undefined;
    if (model || web !== undefined) models[agent] = { ...(model ? { model } : {}), ...(web !== undefined ? { web } : {}) };
  }
  return { models };
}
