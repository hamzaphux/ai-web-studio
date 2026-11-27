import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isSignedIn } from "@/lib/auth";

/** Everything needs the team sign-in, except the sign-in page and the Figma plugin's token-checked routes. */
export async function proxy(request: NextRequest) {
  if (await isSignedIn(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const url = new URL("/login", request.url);
  url.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    { source: "/((?!_next/static|_next/image|favicon.ico|login|api/login|api/logout|api/figma/|figma-plugin/|.well-known/workflow/).*)" },
  ],
};
