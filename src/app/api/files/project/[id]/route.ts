import { db } from "@/lib/store";
import { projectSlug } from "@/lib/files";
import { ownProject, requireSession } from "@/lib/session";
import { zipProjects, zipResponse } from "@/lib/downloads";

/** One project's files as a zip, inside its workspace/customer/project folders. Members only. */
export async function GET(_req: Request, { params }: RouteContext<"/api/files/project/[id]">) {
  const { id } = await params;
  const s = await requireSession();
  const project = await ownProject(s, id);
  const customer = await db().getCustomer(project.customerId);
  if (!customer) return new Response("No such project", { status: 404 });
  return zipResponse(await zipProjects(s.workspace, customer, [project]), `${customer.slug}-${projectSlug(project)}`);
}
