import { db } from "@/lib/store";
import { projectSlug } from "@/lib/files";
import { zipProjects, zipResponse } from "@/lib/downloads";

/** One project's files as a zip, inside its customer/project folders. */
export async function GET(_req: Request, { params }: RouteContext<"/api/files/project/[id]">) {
  const { id } = await params;
  const project = await db().getProject(id);
  const customer = project ? await db().getCustomer(project.customerId) : null;
  if (!project || !customer) return new Response("No such project", { status: 404 });
  return zipResponse(await zipProjects(customer, [project]), `${customer.slug}-${projectSlug(project)}`);
}
