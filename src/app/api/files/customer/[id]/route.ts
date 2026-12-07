import { db } from "@/lib/store";
import { ownCustomer, requireSession } from "@/lib/session";
import { zipProjects, zipResponse } from "@/lib/downloads";

/** All of a customer's project files as one zip. Only for members of the customer's workspace. */
export async function GET(_req: Request, { params }: RouteContext<"/api/files/customer/[id]">) {
  const { id } = await params;
  const s = await requireSession();
  const customer = await ownCustomer(s, id);
  return zipResponse(await zipProjects(s.workspace, customer, await db().listProjects(s.workspace.id, id)), customer.slug);
}
