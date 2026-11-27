"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getRun, resumeHook, start } from "workflow/api";
import { db } from "@/lib/store";
import { SESSION_COOKIE, isSignedIn } from "@/lib/auth";
import type { Project, ProjectSettings } from "@/lib/types";
import { fileKeyFromLink } from "@/lib/figma";
import { modelCatalog, parseChoices } from "@/lib/model-catalog";
import { projectWorkflow } from "@/workflows/project";

async function guard() {
  if (!(await isSignedIn((await cookies()).get(SESSION_COOKIE)?.value))) throw new Error("Sign in first");
}

const pick = <T extends string>(v: FormDataEntryValue | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(String(v) as T) ? (String(v) as T) : fallback;

export async function createProject(form: FormData) {
  await guard();
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const brief = String(form.get("brief") ?? "").trim();
  if (!name || brief.length < 20) throw new Error("Add a name and a brief of at least a sentence.");
  const settings: ProjectSettings = {
    type: String(form.get("type") ?? "Website").slice(0, 60),
    scope: pick(form.get("scope"), ["design_only", "design_and_build", "full"] as const, "design_only"),
    figmaLink: String(form.get("figmaLink") ?? "").trim() || undefined,
    reviewDepth: pick(form.get("reviewDepth"), ["every_deliverable", "gates_only"] as const, "gates_only"),
    photos: pick(form.get("photos"), ["final", "sample"] as const, "sample"),
  };
  // Models for this project only. Blank fields keep the team's choice.
  const overrides = parseChoices(form, await modelCatalog(), false);
  if ("error" in overrides) redirect(`/new?error=${encodeURIComponent(overrides.error)}`);
  if (Object.keys(overrides.models).length) settings.models = overrides.models;
  const budget = Math.min(Math.max(Number(form.get("budget")) || 15, 1), 500);
  const now = new Date().toISOString();
  const project: Project = {
    id: randomUUID(), name, brief, links: String(form.get("links") ?? "").trim(), settings,
    phase: "Starting", status: "running", figmaToken: randomBytes(18).toString("base64url"),
    budgetUsd: budget, createdAt: now, updatedAt: now,
    figmaFileKey: fileKeyFromLink(settings.figmaLink) ?? undefined,
  };
  const store = db();
  await store.createProject(project);
  await store.putDoc(project.id, "brief/intake.md", intakeDoc(project), "owner");
  const run = await start(projectWorkflow, [project.id]);
  await store.updateProject(project.id, { runId: run.runId });
  redirect(`/p/${project.id}`);
}

function intakeDoc(p: Project) {
  return `# Intake: ${p.name}

Raw input from the owner, as received.

## Settings
- Request type: ${p.settings.type}
- Scope: ${p.settings.scope}
- Figma file: ${p.settings.figmaLink ?? "none yet"}
- Reviews: ${p.settings.reviewDepth === "every_deliverable" ? "every deliverable" : "gates only"}
- Photos: ${p.settings.photos}

## Brief
${p.brief}

## Links and notes
${p.links || "None"}
`;
}

async function resumeIfWaiting(project: Project, kind: NonNullable<Project["wait"]>["kind"], payload: unknown) {
  if (project.wait?.kind !== kind) return false;
  await resumeHook(project.wait.token, payload);
  return true;
}

export async function answerQuestions(projectId: string, form: FormData) {
  await guard();
  const store = db();
  const open = (await store.listQuestions(projectId)).filter((q) => q.status === "open");
  for (const q of open) {
    const choice = form.get(`q:${q.id}`);
    const own = String(form.get(`own:${q.id}`) ?? "").trim();
    if (own) await store.answerQuestion(q.id, own);
    else if (choice !== null && q.options[Number(choice)]) await store.answerQuestion(q.id, q.options[Number(choice)].label);
  }
  await store.addEvent({ projectId, agent: "owner", kind: "question", text: "Answered questions" });
  const project = await store.getProject(projectId);
  const stillBlocking = (await store.listQuestions(projectId)).some((q) => q.status === "open" && q.blocking);
  if (project && !stillBlocking) await resumeIfWaiting(project, "answers", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

export async function decideGate(projectId: string, form: FormData) {
  await guard();
  const store = db();
  const project = await store.getProject(projectId);
  if (!project?.wait || project.wait.kind !== "gate" || !project.wait.gateId) throw new Error("Nothing is waiting for approval.");
  const approved = form.get("decision") === "approve";
  const reply = String(form.get("reply") ?? "").trim();
  if (!approved && !reply) throw new Error("Say what to change.");
  await store.updateGate(project.wait.gateId, { status: approved ? "approved" : "changes", reply });
  await store.addEvent({ projectId, agent: "owner", kind: "gate", text: approved ? `Approved${reply ? `: ${reply}` : ""}` : `Asked for changes: ${reply}` });
  await resumeIfWaiting(project, "gate", { approved, reply });
  revalidatePath(`/p/${projectId}`);
}

export async function raiseBudget(projectId: string, form: FormData) {
  await guard();
  const store = db();
  const budgetUsd = Math.min(Math.max(Number(form.get("budget")) || 0, 1), 2000);
  const project = await store.updateProject(projectId, { budgetUsd });
  await store.addEvent({ projectId, agent: "owner", kind: "cost", text: `Budget set to $${budgetUsd}` });
  await resumeIfWaiting(project, "budget", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

export async function continueAfterCredits(projectId: string) {
  await guard();
  const store = db();
  const project = await store.getProject(projectId);
  if (!project) return;
  await store.addEvent({ projectId, agent: "owner", kind: "cost", text: "Topped up OpenRouter credits" });
  await resumeIfWaiting(project, "credits", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

export async function continueWithoutFigma(projectId: string) {
  await guard();
  const project = await db().getProject(projectId);
  if (project) await resumeIfWaiting(project, "figma", { skip: true });
  revalidatePath(`/p/${projectId}`);
}

export async function stopProject(projectId: string) {
  await guard();
  const store = db();
  const project = await store.updateProject(projectId, { status: "stopped", phase: "Stopped by the owner", wait: undefined });
  if (project.runId) await getRun(project.runId).cancel().catch(() => undefined);
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: "Stopped the project" });
  revalidatePath(`/p/${projectId}`);
}

export async function saveTeamModels(form: FormData) {
  await guard();
  const parsed = parseChoices(form, await modelCatalog(), true);
  if ("error" in parsed) redirect(`/models?error=${encodeURIComponent(parsed.error)}`);
  await db().putTeamSettings({ models: parsed.models, updatedAt: new Date().toISOString() });
  revalidatePath("/models");
  redirect("/models?saved=1");
}
