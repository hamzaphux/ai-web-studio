import { resumeHook } from "workflow/api";
import { db } from "@/lib/store";
import { cors, preflight } from "../cors";
import { pluginProject, resumeFigmaIfClear, type PluginBody } from "../plugin-auth";

/** The plugin reports a finished board script here; a waiting agent, or a run paused for Figma, carries on. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as PluginBody & { jobId?: string; ok?: boolean; result?: string };
  const found = await pluginProject(body);
  if ("error" in found) return cors(Response.json({ error: found.error, code: found.code }, { status: found.status }));
  const { project } = found;
  const job = body.jobId ? (await db().listFigmaJobs(project.id)).find((j) => j.id === body.jobId) : undefined;
  if (!job) return cors(Response.json({ error: "Unknown job" }, { status: 404 }));
  const result = String(body.result ?? "").slice(0, 20_000);
  await db().finishFigmaJob(job.id, body.ok ? "done" : "failed", result);
  await db().addEvent({ projectId: project.id, agent: job.agent, kind: body.ok ? "tool" : "error", text: body.ok ? "Figma board built" : `Figma script failed: ${result.slice(0, 200)}` });
  await resumeHook(`figma:${job.id}`, { done: true }).catch(() => undefined); // only exists while an agent waits on it
  await resumeFigmaIfClear(project.id);
  return cors(Response.json({ ok: true }));
}

export const OPTIONS = preflight;
