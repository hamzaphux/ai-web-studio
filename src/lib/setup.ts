import { databaseUrl, db } from "./store";
import { baseUrl } from "./models";
import { fileStorage } from "./files";
import { clerkOn } from "./session";

export interface Check { name: string; ok: boolean; detail: string }

/** Never show a connection string or key, even inside an error message. */
export const redact = (s: string) =>
  s.replace(/postgres(ql)?:\/\/\S+/gi, "postgres://…").replace(/sk-or-[\w-]+/g, "sk-or-…").slice(0, 400);

/** What the app needs on Vercel, checked live. Shown on /setup and when the home page can't load. */
export async function setupChecks(): Promise<Check[]> {
  const checks: Check[] = [];

  const conn = databaseUrl();
  if (!conn) {
    checks.push({
      name: "Database", ok: !process.env.VERCEL,
      detail: process.env.VERCEL
        ? "Not connected. Open the project's Storage tab in Vercel, connect the Neon database to this project for all environments, then redeploy."
        : "Local file store (.data/db.json). Fine on this computer.",
    });
  } else {
    try {
      await db().listWorkspaces();
      checks.push({ name: "Database", ok: true, detail: `Connected through ${conn.name}.` });
    } catch (e) {
      checks.push({ name: "Database", ok: false, detail: `${conn.name} is set, but the database refused: ${redact((e as Error).message)}` });
    }
  }

  checks.push({
    name: "Accounts (Clerk)", ok: clerkOn() || !process.env.VERCEL,
    detail: clerkOn()
      ? "Clerk is connected: people sign up, and each workspace (Clerk organization) has its own data."
      : process.env.VERCEL
        ? "Not connected, so the app uses the single team password. To sell it with accounts, add Clerk from the Vercel Marketplace, then redeploy."
        : "Not connected: this computer uses the team password (or no sign-in). Fine for local work.",
  });

  const files = fileStorage();
  checks.push({
    name: "File storage", ok: files !== "none",
    detail: files === "blob"
      ? "Vercel Blob is connected: every document is also saved as a private file at customers/<customer>/<project>/…"
      : files === "local"
        ? "Documents are also saved as files in .data/files/ on this computer."
        : "Not connected. Documents are safe in the database and download as zips; to also keep them as files, open the project's Storage tab in Vercel, create a Blob store (private), connect it, then redeploy.",
  });

  checks.push({
    name: "Team password", ok: !!process.env.APP_PASSWORD || !process.env.VERCEL,
    detail: process.env.APP_PASSWORD ? "Set."
      : process.env.VERCEL ? "APP_PASSWORD is not set. Add it in Settings → Environment Variables, then redeploy."
      : "Not set, so this computer's copy opens without a password. Fine locally.",
  });

  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    checks.push({ name: "OpenRouter", ok: true, detail: "No key yet, so agents run in test mode (canned answers, no cost)." });
  } else {
    try {
      const r = await fetch(`${baseUrl()}/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
      const body = (await r.json().catch(() => ({}))) as { data?: { limit?: number | null; usage?: number; limit_remaining?: number | null } };
      if (!r.ok) checks.push({ name: "OpenRouter", ok: false, detail: `The key was refused (${r.status}). Create a new one and update OPENROUTER_API_KEY.` });
      else {
        const d = body.data ?? {};
        const left = d.limit_remaining ?? (d.limit != null && d.usage != null ? d.limit - d.usage : null);
        checks.push({ name: "OpenRouter", ok: true, detail: `Key works. Used $${(d.usage ?? 0).toFixed(2)}${left != null ? `, $${left.toFixed(2)} left on this key's limit` : ", no limit set on this key"}.` });
      }
    } catch (e) {
      checks.push({ name: "OpenRouter", ok: false, detail: `Could not reach OpenRouter: ${redact((e as Error).message)}` });
    }
  }
  return checks;
}
