import { db } from "./store";
import { filePath } from "./files";
import { zip } from "./zip";
import type { Customer, Project, Workspace } from "./types";

/** Every project's latest documents as files laid out like the file storage: customers/<c>/<p>/<path>. */
export async function zipProjects(workspace: Workspace, customer: Customer, projects: Project[]) {
  const files: Record<string, string> = {};
  for (const p of projects) {
    for (const d of await db().listDocs(p.id)) files[filePath(workspace, customer, p, d.path)] = d.content;
  }
  return zip(files);
}

export function zipResponse(body: Uint8Array, name: string) {
  return new Response(body as BodyInit, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${name.replace(/[^\w.-]+/g, "-")}.zip"`,
      "cache-control": "no-store",
    },
  });
}
