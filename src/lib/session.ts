import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth, clerkClient, currentUser } from "@clerk/nextjs/server";
import { DEFAULT_WORKSPACE, db } from "./store";
import { SESSION_COOKIE, isSignedIn } from "./auth";
import { slugify } from "./files";
import type { Customer, Project, Workspace } from "./types";

/**
 * Who is signed in, and which workspace they're working in.
 *
 * With Clerk keys set, people sign up themselves and every workspace is a Clerk organization (members,
 * invites and roles are Clerk's). Without them, the app runs in team-password mode with one workspace.
 * Every page, action and download gets its workspace from here, and only ever reads that workspace's data.
 */
export const clerkOn = () => !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!process.env.CLERK_SECRET_KEY;

export interface Session {
  workspace: Workspace;
  userId: string;
  /** Can manage the workspace (Clerk org admin; everyone in password mode). */
  workspaceAdmin: boolean;
  /** Runs the platform: sees every workspace and sets their limits (PLATFORM_ADMIN_EMAILS, or password mode). */
  platformAdmin: boolean;
}

const defaultLimit = () => Math.max(Number(process.env.DEFAULT_WORKSPACE_LIMIT_USD) || 25, 0);

export async function getSession(): Promise<Session | null> {
  if (!clerkOn()) {
    if (!(await isSignedIn((await cookies()).get(SESSION_COOKIE)?.value))) return null;
    const store = db();
    let ws = await store.getWorkspace(DEFAULT_WORKSPACE.id);
    if (!ws) { await store.createWorkspace(DEFAULT_WORKSPACE); ws = DEFAULT_WORKSPACE; }
    return { workspace: ws, userId: "team", workspaceAdmin: true, platformAdmin: true };
  }
  const a = await auth();
  if (!a.userId || !a.orgId) return null;
  return {
    workspace: await workspaceFor(a.orgId, a.orgSlug ?? undefined),
    userId: a.userId,
    workspaceAdmin: a.orgRole === "org:admin",
    platformAdmin: await isPlatformAdmin(),
  };
}

/** The signed-in session, or off to sign in (or to pick a workspace) first. */
export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (s) return s;
  // Someone signed in without a workspace yet counts as signed out (Clerk's pending session); the sign-in
  // page then asks them to create or pick one.
  redirect(clerkOn() ? "/sign-in" : "/login");
}

export async function requirePlatformAdmin(): Promise<Session> {
  const s = await requireSession();
  if (!s.platformAdmin) notFound();
  return s;
}

/** A project of the signed-in workspace; anything else is "not found", never someone else's data. */
export async function ownProject(s: Session, id: string): Promise<Project> {
  const p = await db().getProject(id);
  if (!p || p.workspaceId !== s.workspace.id) notFound();
  return p;
}
export async function ownCustomer(s: Session, id: string): Promise<Customer> {
  const c = await db().getCustomer(id);
  if (!c || c.workspaceId !== s.workspace.id) notFound();
  return c;
}

/** The workspace for a Clerk organization, created the first time someone opens it. */
async function workspaceFor(orgId: string, orgSlug?: string): Promise<Workspace> {
  const store = db();
  const found = await store.getWorkspace(orgId);
  if (found) return found;
  let name = orgSlug ?? "Workspace";
  try { name = (await (await clerkClient()).organizations.getOrganization({ organizationId: orgId })).name; } catch { /* keep the slug */ }
  const taken = new Set((await store.listWorkspaces()).map((w) => w.slug));
  const base = slugify(orgSlug || name);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  const ws: Workspace = { id: orgId, slug, name, monthlyLimitUsd: defaultLimit(), createdAt: new Date().toISOString() };
  await store.createWorkspace(ws);
  return (await store.getWorkspace(orgId)) ?? ws;
}

async function isPlatformAdmin() {
  const allowed = (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return false;
  const u = await currentUser();
  return !!u?.emailAddresses.some((e) => e.verification?.status === "verified" && allowed.includes(e.emailAddress.toLowerCase()));
}
