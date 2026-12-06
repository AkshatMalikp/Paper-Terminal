import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic check on the session cookie only, so it stays fast.
// Protected pages still validate the session against the database (see lib/session.ts).
// The home page and ticker pages are public.
const authPages = ["/sign-in", "/sign-up"];

export function proxy(request: NextRequest) {
  const hasSession = Boolean(getSessionCookie(request));
  const { pathname, search } = request.nextUrl;

  if (authPages.includes(pathname)) {
    return hasSession ? NextResponse.redirect(new URL("/dashboard", request.url)) : NextResponse.next();
  }
  if (!hasSession) {
    const url = new URL("/sign-in", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Only protected routes and the auth pages run through the proxy.
  matcher: ["/dashboard/:path*", "/portfolio/:path*", "/sign-in", "/sign-up"],
};
