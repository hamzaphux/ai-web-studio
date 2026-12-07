import { pluginKey } from "@/lib/auth";
import { requireSession } from "@/lib/session";
import { PLUGIN_FILES } from "@/lib/plugin-files.generated";
import { zip } from "@/lib/zip";

/**
 * The workspace's Figma plugin, with this studio's address and the workspace's plugin key written in, so
 * nobody types an address or a code. Signed-in members only, since the key lets a plugin read board scripts.
 */
export async function GET(request: Request) {
  const s = await requireSession();
  const config = { server: studioAddress(request), key: await pluginKey(s.workspace.id), workspace: s.workspace.id };
  const ui = PLUGIN_FILES["ui.html"].replace("<!--AIWS-CONFIG-->", `<script>window.AIWS = ${JSON.stringify(config)};</script>`);
  const body = zip({ ...PLUGIN_FILES, "ui.html": ui }, "AI Web Studio plugin");
  return new Response(body as BodyInit, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="AI Web Studio plugin.zip"',
      "cache-control": "no-store",
    },
  });
}

/**
 * The address the plugin talks to. On Vercel, the project's production domain: a deployment's own long
 * address sits behind Vercel's login, which the plugin can't pass.
 */
function studioAddress(request: Request) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return new URL(request.url).origin;
}
