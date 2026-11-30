import { db } from "@/lib/store";
import { zipProjects, zipResponse } from "@/lib/downloads";

/** All of a customer's project files as one zip. Signed-in only (the proxy guards /api). */
export async function GET(_req: Request, { params }: RouteContext<"/api/files/customer/[id]">) {
  const { id } = await params;
  const customer = await db().getCustomer(id);
  if (!customer) return new Response("No such customer", { status: 404 });
  return zipResponse(await zipProjects(customer, await db().listProjects(id)), customer.slug);
}
