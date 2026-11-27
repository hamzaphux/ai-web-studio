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
 * The team's Figma plugin key, built into the plugin people download. Derived from the team password, so
 * changing the password retires every downloaded plugin. Locally (no password) it is a fixed dev key.
 */
export async function pluginKey(): Promise<string> {
  const secret = process.env.APP_PASSWORD || "aiws-local-dev";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("aiws-figma-plugin-v1"));
  return Array.from(new Uint8Array(sig).slice(0, 18), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function checkPluginKey(given: unknown): Promise<boolean> {
  if (typeof given !== "string") return false;
  const want = await pluginKey();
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
