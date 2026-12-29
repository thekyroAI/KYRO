/** For the server only: sends machines that ask this website for the API on to the API itself. */
import { backendOf } from "./hosted";

type Env = Record<string, string | undefined>;

/**
 * The origin of the API: KYRO_API_REDIRECT_URL, which only the server reads, or else NEXT_PUBLIC_API_URL. Null unless it is an
 * absolute https:// address, or http:// on this machine outside a hosted build, and another origin than this website's.
 */
export function apiOrigin(env: Env, self?: string): string | null {
  const url = env.KYRO_API_REDIRECT_URL || env.NEXT_PUBLIC_API_URL || "";
  if (!URL.canParse(url)) return null;
  const { origin, protocol, hostname } = new URL(url);
  const local = protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname) && !(env.VERCEL || env.VERCEL_ENV);
  if (protocol !== "https:" && !local) return null;
  // The same origin would send every request back here, without end.
  if (self && URL.canParse(self) && new URL(self).origin === origin) return null;
  return origin;
}

/** True for a person's browser that opens the page, and for the website's own navigation, which must reach the page. */
const wantsPage = (request: Request): boolean => {
  if (!["GET", "HEAD"].includes(request.method)) return false;
  const { headers } = request;
  if (headers.has("rsc") || headers.has("next-router-prefetch") || headers.has("next-router-state-tree") || new URL(request.url).searchParams.has("_rsc")) return true;
  return (headers.get("accept") ?? "").toLowerCase().includes("text/html");
};

/**
 * Where a request for the API should go instead, or null to let this website answer it. /mcp stays the page for people,
 * and only machine requests (any method but GET and HEAD, or an Accept without text/html) go on. /api/* stays with the
 * staging backend where one is configured, because that one needs the password that only this server has.
 */
export function apiRedirect(request: Request, env: Env = process.env): string | null {
  const url = new URL(request.url);
  const { pathname, search } = url;
  let path: string;
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (backendOf(env)) return null;
    path = pathname.slice("/api".length) || "/";
  } else if (pathname === "/mcp") {
    if (wantsPage(request)) return null;
    path = pathname;
  } else if (["/openapi.json", "/llms.txt", "/health"].includes(pathname)) path = pathname;
  else return null;
  const origin = apiOrigin(env, url.origin);
  return origin ? origin + path + search : null;
}
