import { resumeHook } from "workflow/api";
import { db } from "@/lib/store";
import { checkPluginKey } from "@/lib/auth";
import { STALE_JOB_MS } from "@/lib/figma";
import type { Project } from "@/lib/types";

export interface PluginBody { token?: string; key?: string; workspace?: string; projectId?: string; fileKey?: string }

/**
 * Which project a plugin call is for. The team plugin sends the key built into it plus the project the open
 * Figma file is linked to; an older plugin sends a per-project code.
 */
export async function pluginProject(body: PluginBody): Promise<{ project: Project } | { error: string; code: string; status: number }> {
  if (body.key !== undefined) {
    if (!(await checkPluginKey(body.workspace, body.key))) {
      return { error: "This plugin belongs to an older setup. Download it again from the studio (Workspace page).", code: "bad_key", status: 401 };
    }
    const project = body.projectId ? await db().getProject(body.projectId) : null;
    // A project of another workspace is treated as gone: a plugin never reaches past its own workspace.
    return project && project.workspaceId === body.workspace ? { project } : { error: "This file's project is gone. Pick another one.", code: "unlinked", status: 404 };
  }
  const project = body.token ? await db().projectByFigmaToken(body.token) : null;
  return project ? { project } : { error: "Unknown project code. Copy it again from the project page.", code: "bad_code", status: 401 };
}

/**
 * A run paused at a gate for Figma carries on once no board is waiting. Called on every plugin poll and
 * result, so it also catches a board that finished just before the run paused.
 */
export async function resumeFigmaIfClear(projectId: string) {
  const project = await db().getProject(projectId);
  if (project?.wait?.kind !== "figma") return;
  const busy = (await db().listFigmaJobs(projectId)).some(
    (j) => j.status === "queued" || (j.status === "running" && Date.now() - Date.parse(j.claimedAt ?? j.createdAt) < STALE_JOB_MS),
  );
  if (!busy) await resumeHook(project.wait.token, {}).catch(() => undefined);
}
