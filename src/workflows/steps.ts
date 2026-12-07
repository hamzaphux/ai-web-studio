import { FatalError } from "workflow";
import { db, monthStart } from "@/lib/store";
import { AGENTS, mockTurn } from "@/lib/agents";
import { binding, openRouter, usingMock, type Msg } from "@/lib/models";
import { TOOL_DEFS, runTool } from "@/lib/tools";
import { figmaConnected, STALE_JOB_MS } from "@/lib/figma";
import type { AgentId, ChangeRequest, GateId, Project } from "@/lib/types";

/**
 * Every side effect of the pipeline is a step: each one runs in its own function invocation, is retried on
 * failure, and its result is recorded, so a long project survives Vercel's 5-minute function limit.
 */

export type TurnResult =
  | { kind: "message"; message: Msg }
  | { kind: "budget"; spent: number; budget: number }
  | { kind: "credits"; note: string }
  | { kind: "limit"; spent: number; limit: number };

/** One model call for one agent. Records tokens and cost. Stops before spending past the project budget. */
export async function modelTurn(projectId: string, agent: AgentId, messages: Msg[]): Promise<TurnResult> {
  "use step";
  const store = db();
  const project = await store.getProject(projectId);
  if (!project) throw new FatalError(`Project ${projectId} is gone`);
  if (project.status === "stopped") throw new FatalError("Stopped by the owner");
  const spent = (await store.listUsage(projectId)).reduce((s, u) => s + u.costUsd, 0);
  if (spent >= project.budgetUsd) return { kind: "budget", spent, budget: project.budgetUsd };
  // The workspace's monthly limit across all its projects: the platform pays OpenRouter and bills workspaces.
  if (!usingMock()) {
    const ws = await store.getWorkspace(project.workspaceId);
    const month = ws ? await store.workspaceSpend(ws.id, monthStart()) : 0;
    if (ws && month >= ws.monthlyLimitUsd) return { kind: "limit", spent: month, limit: ws.monthlyLimitUsd };
  }

  const tools = AGENTS[agent].tools.map((t) => TOOL_DEFS[t]);
  if (usingMock()) {
    const message = mockTurn(agent, messages);
    await store.addUsage({ projectId, agent, model: "mock", inputTokens: 0, outputTokens: 0, costUsd: 0 });
    return { kind: "message", message };
  }
  try {
    const team = await store.getTeamSettings(project.workspaceId);
    const c = await openRouter(agent, messages, tools, binding(agent, team.models[agent], project.settings.models?.[agent]));
    await store.addUsage({ projectId, agent, model: c.model, inputTokens: c.inputTokens, outputTokens: c.outputTokens, costUsd: c.costUsd });
    if (c.finishReason === "length") {
      await store.addEvent({ projectId, agent, kind: "error", text: `${c.model} hit its output limit, so this answer was cut short.` });
    }
    return { kind: "message", message: c.message };
  } catch (e) {
    const status = (e as { status?: number }).status;
    const retry = !status || ![400, 401, 402, 403, 404].includes(status);
    await store.addEvent({ projectId, agent, kind: "error", text: `${(e as Error).message}${retry ? " (trying again)" : ""}` });
    // Out of OpenRouter credits: pause instead of failing, so the owner tops up and the project carries on.
    if (status === 402) return { kind: "credits", note: (e as Error).message };
    // Bad model id, no credits, bad key: retrying won't help. Rate limits and outages are retried.
    if (status && [400, 401, 402, 403, 404].includes(status)) throw new FatalError((e as Error).message);
    throw e;
  }
}

export async function execTool(projectId: string, agent: AgentId, name: string, argsJson: string): Promise<string> {
  "use step";
  if (!AGENTS[agent].tools.includes(name as never)) return `Error: ${name} is not one of your tools.`;
  return runTool(projectId, agent, name, argsJson);
}

/**
 * Queues a board script for the Figma plugin. Boards are never dropped: with the plugin open the agent waits
 * for the result (so it can fix a failing script); with it closed the board waits in the queue, and the
 * pipeline asks the owner to open Figma before the next gate.
 */
export async function queueFigma(projectId: string, agent: AgentId, argsJson: string): Promise<{ jobId: string; live: boolean } | { error: string }> {
  "use step";
  const store = db();
  let args: { script?: string; description?: string } = {};
  try { args = JSON.parse(argsJson || "{}"); } catch { return { error: "Error: the arguments were not valid JSON." }; }
  if (!args.script) return { error: "Error: script is empty." };
  const p = await store.getProject(projectId);
  const live = !!p && figmaConnected(p);
  const job = await store.addFigmaJob({ projectId, agent, script: args.script });
  await store.addEvent({
    projectId, agent, kind: "tool",
    text: live ? `Sent to Figma: ${args.description ?? "a board"}` : `Board waiting for Figma (plugin not open): ${args.description ?? "a board"}`,
  });
  return { jobId: job.id, live };
}

export async function figmaJobResult(jobId: string, projectId: string): Promise<string> {
  "use step";
  const job = (await db().listFigmaJobs(projectId)).find((j) => j.id === jobId);
  if (!job) return "Error: the job is gone.";
  if (job.status === "done") return `Done. Result: ${job.result ?? "{}"}`.slice(0, 8000);
  if (job.status === "failed") return `The script failed in Figma: ${job.result ?? "unknown error"}. Fix it and call figma_run again.`;
  if (job.status === "queued") {
    return "The plugin closed before it took this board, so it stays in the queue and will be built when the owner opens Figma. Carry on.";
  }
  // Claimed but never reported (the plugin closed mid-build): close it so it is never run late.
  await db().finishFigmaJob(jobId, "failed", "Timed out: the plugin did not finish it within 10 minutes.");
  return "The plugin did not finish this board in time. Carry on without it and say so in your summary.";
}

/** Boards not built yet. Claimed jobs the plugin never reported on (closed mid-build) are failed first. */
export async function figmaWaiting(projectId: string): Promise<number> {
  "use step";
  const store = db();
  const jobs = await store.listFigmaJobs(projectId);
  let waiting = 0;
  for (const j of jobs) {
    if (j.status === "running" && Date.now() - Date.parse(j.claimedAt ?? j.createdAt) > STALE_JOB_MS) {
      await store.finishFigmaJob(j.id, "failed", "The plugin closed while building this board.");
    } else if (j.status === "queued" || j.status === "running") waiting++;
  }
  return waiting;
}

/** The owner chose to continue without Figma: the waiting boards are marked skipped, never run late. */
export async function skipFigma(projectId: string) {
  "use step";
  const store = db();
  const queued = (await store.listFigmaJobs(projectId)).filter((j) => j.status === "queued");
  for (const j of queued) await store.finishFigmaJob(j.id, "skipped", "Skipped: the owner continued without Figma.");
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: `Continued without Figma (${queued.length} board${queued.length === 1 ? "" : "s"} skipped)` });
}

export async function setPhase(projectId: string, phase: string, status: Project["status"] = "running") {
  "use step";
  await db().updateProject(projectId, { phase, status, wait: undefined });
  await db().addEvent({ projectId, agent: "system", kind: "info", text: phase });
}

export async function log(projectId: string, agent: AgentId | "system", text: string) {
  "use step";
  await db().addEvent({ projectId, agent, kind: "info", text });
}

export async function openBlocking(projectId: string): Promise<number> {
  "use step";
  return (await db().listQuestions(projectId)).filter((q) => q.status === "open" && q.blocking).length;
}

/** Answered questions as text, for the next agent's task. */
export async function answersText(projectId: string): Promise<string> {
  "use step";
  const qs = (await db().listQuestions(projectId)).filter((q) => q.status === "answered");
  return qs.length ? qs.map((q) => `${q.qid} ${q.text} → ${q.answer}`).join("\n") : "No answers yet.";
}

export async function setWait(projectId: string, wait: NonNullable<Project["wait"]>, phase: string) {
  "use step";
  // Waiting for a change request means delivered (or done, if the owner already marked it so), not "waiting on you".
  const current = await db().getProject(projectId);
  const status = wait.kind !== "request" ? "waiting" : current?.status === "done" ? "done" : "delivered";
  await db().updateProject(projectId, { wait, phase, status, error: undefined });
}

/** The oldest change or update request nobody has started, if any. */
export async function nextChangeRequest(projectId: string): Promise<ChangeRequest | null> {
  "use step";
  return (await db().listChangeRequests(projectId)).find((c) => c.status === "open") ?? null;
}

export async function setChangeRequest(projectId: string, id: string, patch: Partial<ChangeRequest>, note?: string) {
  "use step";
  await db().updateChangeRequest(id, patch.status === "done" ? { ...patch, doneAt: new Date().toISOString() } : patch);
  if (note) await db().addEvent({ projectId, agent: "system", kind: "info", text: note });
}

const CHANGE_AGENTS: AgentId[] = ["intake", "research", "ia", "copy", "moodboard", "flow", "wireframe", "brand", "visual", "graphics"];

/** The agent the orchestrator chose in its plan ("Agent: copy"), or a sensible default. */
export async function agentFromPlan(projectId: string, docPath: string): Promise<AgentId> {
  "use step";
  const plan = (await db().getDoc(projectId, docPath))?.content ?? "";
  const named = /agent:\s*([a-z]+)/i.exec(plan)?.[1]?.toLowerCase() as AgentId | undefined;
  return named && CHANGE_AGENTS.includes(named) ? named : "visual";
}

export async function openGate(projectId: string, gate: GateId, n: number, round: number, postPath = `brief/gate${n}-post.md`): Promise<string> {
  "use step";
  const store = db();
  const post = await store.getDoc(projectId, postPath);
  const g = await store.addGate({
    projectId, gate, round,
    summary: post?.content ?? "Ready for your approval.",
    links: (await store.listDocs(projectId)).filter((d) => !d.path.startsWith("reviews/") || d.path.endsWith("debate.md")).map((d) => ({ label: d.path, href: d.path })),
  });
  await store.addEvent({
    projectId, agent: "system", kind: "gate",
    text: gate === "change" ? "A change is ready for your approval" : `Gate ${n} (${gate}) is ready for your approval`,
  });
  return g.id;
}

/** The handover is ready. The project stays open for changes and updates; only the owner marks it done. */
export async function delivered(projectId: string) {
  "use step";
  await db().addEvent({ projectId, agent: "system", kind: "info", text: "Design handover is ready. The project stays open for changes and updates." });
}

export async function fail(projectId: string, message: string) {
  "use step";
  await db().updateProject(projectId, { status: "failed", error: message, wait: undefined });
  await db().addEvent({ projectId, agent: "system", kind: "error", text: message });
}

export async function projectInfo(projectId: string): Promise<Pick<Project, "name" | "settings">> {
  "use step";
  const p = await db().getProject(projectId);
  if (!p) throw new FatalError(`Project ${projectId} is gone`);
  return { name: p.name, settings: p.settings };
}

