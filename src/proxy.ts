import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { clerkMiddleware } from "@clerk/nextjs/server";
import { SESSION_COOKIE, isSignedIn } from "@/lib/auth";

/**
 * With Clerk keys: Clerk reads the session on every request, and each page, action and route checks it
 * itself (src/lib/session.ts), which is how Clerk now recommends doing it.
 * Without them: one team password guards everything except the open paths below.
 */
const clerkOn = !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!process.env.CLERK_SECRET_KEY;
const clerk = clerkMiddleware();

// Reachable without the team password: sign-in, and the routes that check their own key (Figma plugin, workflows).
const OPEN = /^\/(login|api\/login|api\/logout|api\/figma\/(job|result|link)|\.well-known\/workflow\/)/;

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  if (clerkOn) return clerk(request, event);
  if (OPEN.test(request.nextUrl.pathname)) return NextResponse.next();
  if (await isSignedIn(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const url = new URL("/login", request.url);
  url.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
