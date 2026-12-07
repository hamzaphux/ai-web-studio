import { db } from "@/lib/store";
import { checkPluginKey } from "@/lib/auth";
import { cors, preflight } from "../cors";

/**
 * Links the open Figma file to a project, once per file. Without a projectId it suggests one: the project
 * whose Figma link matches this file, and the open projects to pick from.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { key?: string; workspace?: string; projectId?: string; fileKey?: string };
  if (!(await checkPluginKey(body.workspace, body.key))) {
    return cors(Response.json({ error: "This plugin belongs to an older setup. Download it again from the studio (Workspace page).", code: "bad_key" }, { status: 401 }));
  }
  const workspaceId = body.workspace as string;
  const store = db();
  const fileKey = typeof body.fileKey === "string" && /^[A-Za-z0-9]{10,64}$/.test(body.fileKey) ? body.fileKey : undefined;
  if (body.projectId) {
    const project = await store.getProject(body.projectId);
    if (!project || project.workspaceId !== workspaceId) return cors(Response.json({ error: "That project is gone.", code: "unlinked" }, { status: 404 }));
    await store.updateProject(project.id, { figmaSeenAt: new Date().toISOString(), ...(fileKey ? { figmaFileKey: fileKey } : {}) });
    await store.addEvent({ projectId: project.id, agent: "owner", kind: "info", text: "Linked a Figma file to this project" });
    return cors(Response.json({ project: { id: project.id, name: project.name } }));
  }
  const match = fileKey ? await store.projectByFigmaFile(workspaceId, fileKey) : null;
  const projects = (await store.listProjects(workspaceId))
    .filter((p) => p.status !== "done" && p.status !== "stopped")
    .slice(0, 30)
    .map((p) => ({ id: p.id, name: p.name, phase: p.phase }));
  return cors(Response.json({ match: match ? { id: match.id, name: match.name } : null, projects }));
}

export const OPTIONS = preflight;
