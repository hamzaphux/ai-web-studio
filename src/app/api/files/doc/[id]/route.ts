import { db } from "@/lib/store";
import { ownProject, requireSession } from "@/lib/session";

/** One document as a .md file: the latest, or ?v=<n> for an older version. */
export async function GET(req: Request, { params }: RouteContext<"/api/files/doc/[id]">) {
  const { id } = await params;
  await ownProject(await requireSession(), id);
  const url = new URL(req.url);
  const path = url.searchParams.get("path") ?? "";
  const v = Number(url.searchParams.get("v"));
  const doc = v ? await db().getDocVersion(id, path, v) : await db().getDoc(id, path);
  if (!doc) return new Response("No such document", { status: 404 });
  const name = path.split("/").pop()!.replace(/\.md$/, "") + (v ? `.v${v}` : "") + ".md";
  return new Response(doc.content, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="${name.replace(/[^\w.-]+/g, "-")}"`,
      "cache-control": "no-store",
    },
  });
}
