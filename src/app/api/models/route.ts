import { modelCatalog } from "@/lib/model-catalog";

/** OpenRouter's models that can use tools, for the model pickers. Signed-in only (the proxy guards it). */
export async function GET() {
  return Response.json({ models: await modelCatalog() });
}
