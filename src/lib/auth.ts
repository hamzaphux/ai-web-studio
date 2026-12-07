/**
 * One shared team password (APP_PASSWORD). The session cookie holds an HMAC of it, never the password itself.
 * With no APP_PASSWORD the app is open, which is only allowed on a local machine.
 */
export const SESSION_COOKIE = "aiws_session";

export function authRequired(): boolean {
  return !!process.env.APP_PASSWORD || !!process.env.VERCEL;
}

export async function sessionValue(): Promise<string> {
  const secret = process.env.APP_PASSWORD;
  if (!secret) return "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("aiws-session-v1"));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A workspace's Figma plugin key, built into the plugin its members download. Each workspace has its own, so
 * a plugin only ever reaches its own workspace's projects. Derived from a server secret: changing the secret
 * retires every downloaded plugin.
 */
export async function pluginKey(workspaceId: string): Promise<string> {
  const secret = process.env.PLUGIN_SECRET || process.env.CLERK_SECRET_KEY || process.env.APP_PASSWORD || "aiws-local-dev";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`aiws-figma-plugin-v2:${workspaceId}`));
  return Array.from(new Uint8Array(sig).slice(0, 18), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True when the key is the one built into this workspace's plugin download. */
export async function checkPluginKey(workspaceId: unknown, given: unknown): Promise<boolean> {
  if (typeof given !== "string" || typeof workspaceId !== "string" || !workspaceId) return false;
  const want = await pluginKey(workspaceId);
  if (given.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export async function isSignedIn(cookieValue: string | undefined): Promise<boolean> {
  if (!authRequired()) return true;
  if (!process.env.APP_PASSWORD || !cookieValue) return false;
  const want = await sessionValue();
  if (cookieValue.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ cookieValue.charCodeAt(i);
  return diff === 0;
}
