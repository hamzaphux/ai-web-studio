import { modelCatalog } from "@/lib/model-catalog";
import { requireSession } from "@/lib/session";

/** OpenRouter's models that can use tools, for the model pickers. Signed-in only (the proxy guards it). */
export async function GET() {
  await requireSession();
  return Response.json({ models: await modelCatalog() });
}
