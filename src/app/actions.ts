"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getRun, resumeHook, start } from "workflow/api";
import { DEFAULT_WORKSPACE, db } from "@/lib/store";
import { ownCustomer, ownProject, requirePlatformAdmin, requireSession, type Session } from "@/lib/session";
import type { AgentId, Customer, Project, ProjectSettings } from "@/lib/types";
import { projectSlug, saveDoc, slugify } from "@/lib/files";
import { fileKeyFromLink } from "@/lib/figma";
import { modelCatalog, parseChoices } from "@/lib/model-catalog";
import { projectWorkflow, reworkWorkflow } from "@/workflows/project";

/** The signed-in session plus one of its own projects. Every project action starts here. */
async function forProject(projectId: string) {
  const s = await requireSession();
  return { s, project: await ownProject(s, projectId) };
}

const pick = <T extends string>(v: FormDataEntryValue | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(String(v) as T) ? (String(v) as T) : fallback;

/** A new customer with a folder name no other customer uses (crumb-and-co, crumb-and-co-2, ...). */
async function addCustomer(s: Session, name: string): Promise<Customer> {
  const store = db();
  const taken = new Set((await store.listCustomers(s.workspace.id)).map((c) => c.slug));
  const base = slugify(name);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  const customer: Customer = { id: randomUUID(), workspaceId: s.workspace.id, slug, name: name.slice(0, 80), createdAt: new Date().toISOString() };
  await store.createCustomer(customer);
  return customer;
}

export async function createCustomer(form: FormData) {
  const s = await requireSession();
  const name = String(form.get("name") ?? "").trim();
  if (!name) redirect("/customers?error=" + encodeURIComponent("Give the customer a name."));
  const c = await addCustomer(s, name);
  revalidatePath("/customers");
  redirect(`/customers/${c.id}`);
}

export async function renameCustomer(customerId: string, form: FormData) {
  await ownCustomer(await requireSession(), customerId);
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const notes = String(form.get("notes") ?? "").trim().slice(0, 2000);
  if (name) await db().updateCustomer(customerId, { name, notes: notes || undefined });
  revalidatePath(`/customers/${customerId}`);
}

/** Files a project under another customer. Its database records move at once; new file copies go to the new folder. */
export async function moveProject(projectId: string, form: FormData) {
  const { s } = await forProject(projectId);
  const store = db();
  const customerId = String(form.get("customerId") ?? "");
  await ownCustomer(s, customerId);
  await store.updateProject(projectId, { customerId });
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: "Moved the project to another customer" });
  revalidatePath(`/p/${projectId}`);
}

export async function createProject(form: FormData) {
  const s = await requireSession();
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const brief = String(form.get("brief") ?? "").trim();
  if (!name || brief.length < 20) throw new Error("Add a name and a brief of at least a sentence.");
  // The customer: an existing one, or a new one typed in on the form.
  const picked = String(form.get("customerId") ?? "");
  const newName = String(form.get("customerName") ?? "").trim();
  let customer = picked && picked !== "__new" ? await db().getCustomer(picked) : null;
  if (customer && customer.workspaceId !== s.workspace.id) customer = null;
  if (!customer) {
    if (!newName) redirect(`/new?error=${encodeURIComponent("Pick the customer, or type a new customer's name.")}`);
    customer = await addCustomer(s, newName);
  }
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
  const id = randomUUID();
  const project: Project = {
    id, workspaceId: s.workspace.id, customerId: customer.id, slug: projectSlug({ id, name }), name, brief, links: String(form.get("links") ?? "").trim(), settings,
    phase: "Starting", status: "running", figmaToken: randomBytes(18).toString("base64url"),
    budgetUsd: budget, createdAt: now, updatedAt: now,
    figmaFileKey: fileKeyFromLink(settings.figmaLink) ?? undefined,
  };
  const store = db();
  await store.createProject(project);
  await saveDoc(project.id, "brief/intake.md", intakeDoc(project, customer), "owner");
  const run = await start(projectWorkflow, [project.id]);
  await store.updateProject(project.id, { runId: run.runId });
  redirect(`/p/${project.id}`);
}

function intakeDoc(p: Project, c: Customer) {
  return `# Intake: ${c.name} · ${p.name}

Raw input from the owner, as received.

## Settings
- Customer: ${c.name}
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
  await forProject(projectId);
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
  await forProject(projectId);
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
  await forProject(projectId);
  const store = db();
  const budgetUsd = Math.min(Math.max(Number(form.get("budget")) || 0, 1), 2000);
  const project = await store.updateProject(projectId, { budgetUsd });
  await store.addEvent({ projectId, agent: "owner", kind: "cost", text: `Budget set to $${budgetUsd}` });
  await resumeIfWaiting(project, "budget", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

export async function continueAfterCredits(projectId: string) {
  const { project } = await forProject(projectId);
  const store = db();
  await store.addEvent({ projectId, agent: "owner", kind: "cost", text: "Topped up OpenRouter credits" });
  await resumeIfWaiting(project, "credits", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

export async function continueWithoutFigma(projectId: string) {
  const { project } = await forProject(projectId);
  await resumeIfWaiting(project, "figma", { skip: true });
  revalidatePath(`/p/${projectId}`);
}

const CHANGE_AREAS = ["auto", "intake", "research", "ia", "copy", "moodboard", "flow", "wireframe", "brand", "visual", "graphics"] as const;

/**
 * A change or update, at any stage. Mid-pipeline it waits for the next gate; on a delivered or done project
 * the studio starts on it now; on a project whose run ended (stopped, failed, or finished under the old rules)
 * a rework run starts.
 */
export async function requestChange(projectId: string, form: FormData) {
  const { project } = await forProject(projectId);
  const store = db();
  const text = String(form.get("text") ?? "").trim().slice(0, 4000);
  if (text.length < 5) return;
  const kind = form.get("kind") === "update" ? "update" : "change";
  const area = pick(form.get("area"), CHANGE_AREAS, "auto") as AgentId | "auto";
  const cr = await store.addChangeRequest({ projectId, kind, text, area });
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: `Asked for ${kind === "update" ? "an update" : "a change"} (${cr.ref}): ${text.slice(0, 160)}` });
  await continueOpenProject(project);
  revalidatePath(`/p/${projectId}`);
}

/** Gets a delivered, done or ended project working on its waiting requests. A project mid-pipeline is left alone. */
async function continueOpenProject(project: Project) {
  const store = db();
  if (project.wait?.kind === "request") {
    if (project.status === "done") await store.updateProject(project.id, { status: "delivered" });
    await resumeIfWaiting(project, "request", { ok: true });
  } else if (["done", "stopped", "failed"].includes(project.status)) {
    // Its run has ended: start a rework run that does the waiting requests, then stays open.
    const run = await start(reworkWorkflow, [project.id, `rework-${randomBytes(4).toString("hex")}`]);
    await store.updateProject(project.id, { runId: run.runId, status: "running", phase: "Reopened for rework", wait: undefined, error: undefined });
  }
}

/** Only the owner marks a project done. It can still take changes: a new request reopens it. */
export async function markProjectDone(projectId: string) {
  const { project } = await forProject(projectId);
  if (project.status !== "delivered") return;
  await db().updateProject(projectId, { status: "done", phase: "Done · can be reopened" });
  await db().addEvent({ projectId, agent: "owner", kind: "info", text: "Marked the project as done" });
  revalidatePath(`/p/${projectId}`);
}

/** Back to delivered and open for changes, without a request yet. */
export async function reopenProject(projectId: string) {
  const { project } = await forProject(projectId);
  const store = db();
  if (project.wait?.kind === "request") {
    await store.updateProject(projectId, { status: "delivered", phase: "Delivered · open for changes and updates" });
  } else if (["done", "stopped", "failed"].includes(project.status)) {
    await continueOpenProject(project);
  }
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: "Reopened the project" });
  revalidatePath(`/p/${projectId}`);
}

export async function stopProject(projectId: string) {
  await forProject(projectId);
  const store = db();
  const project = await store.updateProject(projectId, { status: "stopped", phase: "Stopped by the owner", wait: undefined });
  if (project.runId) await getRun(project.runId).cancel().catch(() => undefined);
  await store.addEvent({ projectId, agent: "owner", kind: "info", text: "Stopped the project" });
  revalidatePath(`/p/${projectId}`);
}

export async function saveTeamModels(form: FormData) {
  const s = await requireSession();
  const parsed = parseChoices(form, await modelCatalog(), true);
  if ("error" in parsed) redirect(`/models?error=${encodeURIComponent(parsed.error)}`);
  await db().putTeamSettings(s.workspace.id, { models: parsed.models, updatedAt: new Date().toISOString() });
  revalidatePath("/models");
  redirect("/models?saved=1");
}

/** The workspace hit its monthly AI limit and someone raised it: carry on from where it paused. */
export async function continueAfterLimit(projectId: string) {
  const { project } = await forProject(projectId);
  await resumeIfWaiting(project, "limit", { ok: true });
  revalidatePath(`/p/${projectId}`);
}

/** Platform admin: a workspace's monthly AI limit. Projects paused on the limit carry on if it's now enough. */
export async function setWorkspaceLimit(workspaceId: string, form: FormData) {
  await requirePlatformAdmin();
  const store = db();
  const monthlyLimitUsd = Math.min(Math.max(Number(form.get("limit")) || 0, 0), 100_000);
  await store.updateWorkspace(workspaceId, { monthlyLimitUsd });
  for (const p of await store.listProjects(workspaceId)) {
    if (p.wait?.kind === "limit") await resumeIfWaiting(p, "limit", { ok: true });
  }
  revalidatePath("/admin");
}

/** Platform admin: moves everything from before accounts existed into the workspace they're in now. */
export async function claimDefaultWorkspace() {
  const s = await requirePlatformAdmin();
  if (s.workspace.id !== DEFAULT_WORKSPACE.id) await db().moveWorkspaceData(DEFAULT_WORKSPACE.id, s.workspace.id);
  revalidatePath("/");
  redirect("/");
}
