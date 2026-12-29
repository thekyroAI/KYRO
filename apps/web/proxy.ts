import { NextResponse } from "next/server";
import { apiRedirect } from "./lib/redirects";

/** Requests for the API that reach this website go to the API, with their method and body (307). See lib/redirects.ts. */
export function proxy(request: Request) {
  const target = apiRedirect(request);
  if (!target) return NextResponse.next();
  return NextResponse.redirect(target, { status: 307, headers: { "cache-control": "no-store", vary: "accept" } });
}

export const config = { matcher: ["/api", "/api/:path*", "/mcp", "/openapi.json", "/llms.txt", "/health"] };
