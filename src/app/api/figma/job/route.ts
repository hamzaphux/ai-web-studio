import { db } from "@/lib/store";
import { cors, preflight } from "../cors";
import { pluginProject, resumeFigmaIfClear, type PluginBody } from "../plugin-auth";

/**
 * The Figma plugin polls this every few seconds. It marks the plugin as connected, hands over the next
 * waiting board script, and lets a run that paused for Figma carry on once everything is built.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as PluginBody;
  const found = await pluginProject(body);
  if ("error" in found) return cors(Response.json({ error: found.error, code: found.code }, { status: found.status }));
  const { project } = found;
  await db().updateProject(project.id, { figmaSeenAt: new Date().toISOString() });
  const job = await db().claimFigmaJob(project.id);
  if (!job) await resumeFigmaIfClear(project.id);
  const waiting = (await db().listFigmaJobs(project.id)).filter((j) => j.status === "queued").length;
  return cors(Response.json({
    project: project.name, projectId: project.id, waiting,
    job: job ? { id: job.id, script: job.script, agent: job.agent } : null,
  }));
}

export const OPTIONS = preflight;
