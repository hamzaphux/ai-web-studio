import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

/** Loopback, private, link-local and cloud metadata ranges, IPv4 and IPv6. */
const PRIVATE = /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80|::ffff:(10\.|127\.|169\.254\.|192\.168\.))/i;
import type { ToolDef } from "./models";
import type { ToolName } from "./agents";
import type { AgentId } from "./types";
import { db } from "./store";
import { saveDoc } from "./files";

/** What the model sees for each tool. */
export const TOOL_DEFS: Record<ToolName, ToolDef> = {
  read_doc: fn("read_doc", "Read one project document by path.", { path: { type: "string" } }, ["path"]),
  list_docs: fn("list_docs", "List every project document with its version.", {}, []),
  write_doc: fn("write_doc", "Create or replace a project document (Markdown).", { path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
  ask_owner: fn("ask_owner", "Ask the owner questions you cannot decide. They answer in the app.", {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          qid: { type: "string", description: "Q-001 style id" },
          text: { type: "string" },
          why: { type: "string", description: "Why it matters, one sentence" },
          options: { type: "array", items: { type: "object", properties: { label: { type: "string" }, detail: { type: "string" } }, required: ["label"] } },
          recommended: { type: "integer", description: "Index of your recommended option" },
          blocking: { type: "boolean" },
        },
        required: ["qid", "text", "why", "options", "recommended", "blocking"],
      },
    },
  }, ["questions"]),
  fetch_url: fn("fetch_url", "Fetch a public web page and return its text (first 20,000 characters).", { url: { type: "string" } }, ["url"]),
  figma_run: fn("figma_run", "Run a Figma Plugin API script in the owner's Figma file through the studio plugin. The board kit is loaded as B. Returns what the script returns, as JSON.", {
    script: { type: "string", description: "Body of an async function. Use await. Return B.out(board)." },
    description: { type: "string", description: "What this script builds, for the activity feed" },
  }, ["script", "description"]),
};

function fn(name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef {
  return { type: "function", function: { name, description, parameters: { type: "object", properties, required } } };
}

const MAX_OUT = 20_000;
const clip = (s: string) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n…[cut at ${MAX_OUT} characters]` : s);

/** Runs every tool except figma_run, which the workflow handles because it waits for the plugin. */
export async function runTool(projectId: string, agent: AgentId, name: string, argsJson: string): Promise<string> {
  let args: Record<string, unknown>;
  try { args = JSON.parse(argsJson || "{}"); } catch { return "Error: the arguments were not valid JSON."; }
  const store = db();
  switch (name) {
    case "read_doc": {
      const d = await store.getDoc(projectId, String(args.path));
      return d ? clip(d.content) : `No document at ${args.path}. Call list_docs to see what exists.`;
    }
    case "list_docs": {
      const docs = await store.listDocs(projectId);
      return docs.length ? docs.map((d) => `${d.path} (v${d.version}, ${d.author})`).join("\n") : "No documents yet.";
    }
    case "write_doc": {
      const p = String(args.path ?? "").replace(/^\/+/, "");
      if (!/^[\w\-./ ]+\.(md|json|csv)$/.test(p) || p.includes("..")) return "Error: use a relative path ending in .md, .json or .csv.";
      const d = await saveDoc(projectId, p, String(args.content ?? ""), agent);
      await store.addEvent({ projectId, agent, kind: "tool", text: `Wrote ${p} (v${d.version})` });
      return `Saved ${p} as version ${d.version}.`;
    }
    case "ask_owner": {
      const qs = Array.isArray(args.questions) ? args.questions : [];
      const existing = await store.listQuestions(projectId);
      let n = 0;
      for (const raw of qs as Record<string, unknown>[]) {
        const options = (Array.isArray(raw.options) ? raw.options : []).map((o: { label?: string; detail?: string }) => ({ label: String(o?.label ?? o), detail: o?.detail }));
        if (!raw.text || options.length < 2) continue;
        const qid = String(raw.qid || `Q-${String(existing.length + n + 1).padStart(3, "0")}`);
        if (existing.some((q) => q.qid === qid && q.status === "open")) continue;
        await store.addQuestion({
          projectId, qid, agent, text: String(raw.text), why: String(raw.why ?? ""), options,
          recommended: Math.min(Math.max(Number(raw.recommended) || 0, 0), options.length - 1), blocking: !!raw.blocking,
        });
        n++;
      }
      if (n) await store.addEvent({ projectId, agent, kind: "question", text: `Asked ${n} question${n > 1 ? "s" : ""}` });
      return n ? `Asked ${n} questions. Keep working on what they don't block; the owner answers in the app.` : "No valid questions (each needs text and at least two options).";
    }
    case "fetch_url":
      return fetchPage(String(args.url ?? ""));
    default:
      return `Error: unknown tool ${name}.`;
  }
}

/** Public pages only: no local or private addresses, so an agent can't be steered into the server's own network. */
async function fetchPage(url: string): Promise<string> {
  let u: URL;
  try { u = new URL(url); } catch { return "Error: not a valid address."; }
  if (!/^https?:$/.test(u.protocol)) return "Error: only http and https addresses.";
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return "Error: that address is not public.";
  try {
    const addrs = isIP(h) ? [{ address: h }] : await lookup(h, { all: true });
    if (addrs.some((a) => PRIVATE.test(a.address))) return "Error: that address is not public.";
  } catch { return `Could not find ${h}.`; }
  try {
    const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (AI Web Studio research)" } });
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("html") && !type.includes("text") && !type.includes("json")) return `Fetched ${res.status}, but it is ${type || "not text"}.`;
    const html = (await res.text()).slice(0, 2_000_000);
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "";
    const text = html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<\/(p|div|h\d|li|tr|section|article|br)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    return clip(`Status ${res.status} · ${res.url}\nTitle: ${title}\n\n${text}`);
  } catch (e) {
    return `Could not fetch ${url}: ${(e as Error).message}`;
  }
}
