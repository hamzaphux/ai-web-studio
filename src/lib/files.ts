import { promises as fs } from "node:fs";
import path from "node:path";
import { put } from "@vercel/blob";
import { db } from "./store";
import type { Customer, Doc, Project, Workspace } from "./types";

/**
 * Every project document is also kept as a real .md file, laid out as
 *   workspaces/<workspace>/customers/<customer>/<project>/<doc path>
 *   e.g. workspaces/phoenux/customers/crumb-and-co/website-1a2b/brief/PRD.md
 * On Vercel that's Vercel Blob (private: only this app can read it). On this computer it's .data/files/.
 * The database stays the source of truth, with every version; the files always hold the latest one.
 */

export function slugify(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "untitled";
}

export const projectSlug = (p: Pick<Project, "id" | "name" | "slug">) => p.slug ?? `${slugify(p.name)}-${p.id.slice(0, 4)}`;

export const filePath = (w: Pick<Workspace, "slug">, c: Pick<Customer, "slug">, p: Pick<Project, "id" | "name" | "slug">, docPath: string) =>
  `workspaces/${w.slug}/customers/${c.slug}/${projectSlug(p)}/${docPath}`;

export type FileStorage = "blob" | "local" | "none";
export function fileStorage(): FileStorage {
  // A Blob store connected to the project sets BLOB_READ_WRITE_TOKEN, or BLOB_STORE_ID when it signs in through
  // Vercel's own (OIDC) identity, which @vercel/blob picks up by itself on Vercel.
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return "blob";
  return process.env.VERCEL ? "none" : "local";
}

const LOCAL_ROOT = path.join(process.cwd(), ".data", "files");

async function writeFile(rel: string, content: string) {
  const mode = fileStorage();
  if (mode === "blob") {
    await put(rel, content, { access: "private", allowOverwrite: true, contentType: "text/markdown; charset=utf-8", addRandomSuffix: false });
  } else if (mode === "local") {
    const abs = path.join(LOCAL_ROOT, rel);
    if (!abs.startsWith(LOCAL_ROOT + path.sep)) throw new Error("Bad file path");
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
}

/**
 * Saves a document: a new version in the database, then the file copy. A file that fails to save doesn't
 * fail the agent (the database has it); it's noted in the project's activity instead.
 */
export async function saveDoc(projectId: string, docPath: string, content: string, author: Doc["author"]): Promise<Doc> {
  const store = db();
  const doc = await store.putDoc(projectId, docPath, content, author);
  if (fileStorage() === "none") return doc;
  try {
    const project = await store.getProject(projectId);
    const [customer, workspace] = project
      ? await Promise.all([store.getCustomer(project.customerId), store.getWorkspace(project.workspaceId)])
      : [null, null];
    if (project && customer && workspace) await writeFile(filePath(workspace, customer, project, docPath), content);
  } catch (e) {
    await store.addEvent({ projectId, agent: author, kind: "error", text: `Saved ${docPath}, but its file copy failed: ${(e as Error).message.slice(0, 200)}` });
  }
  return doc;
}
