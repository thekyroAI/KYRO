import { toBackend } from "@/lib/backend";
import { apiRedirect } from "@/lib/redirects";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// proxy.ts redirects first. This is for a request that reaches the route all the same.
const handler = (request: Request) => {
  const target = apiRedirect(request);
  return target ? new Response(null, { status: 307, headers: { location: target, "cache-control": "no-store" } }) : toBackend(request);
};
export { handler as DELETE, handler as GET, handler as POST };
