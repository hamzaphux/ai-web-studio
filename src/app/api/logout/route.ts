import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";

/** Signs out: clears the session cookie and goes to the sign-in page. POST only, so a link can't sign anyone out. */
export async function POST(request: Request) {
  const res = NextResponse.redirect(new URL("/login?signedOut=1", request.url), 303);
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 0,
  });
  return res;
}
