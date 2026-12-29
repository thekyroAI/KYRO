import { ROBINHOOD_CHAIN_ID, profileOf } from "@kyro/core/networks";

/** What a build for a hosted preview must have. */
type Env = Record<string, string | undefined>;

/** The one branch that may be built there as a preview. The same as in vercel.json. */
export const PREVIEW_BRANCH = "claude/magical-mccarthy-w1y9i8";
/** The branch of the mainnet website, on Vercel too. The same as in vercel.json. */
export const MAINNET_BRANCH = "claude/adoring-bell-kuzaf7";
/** The private chain of `pnpm stack:staging`. */
export const PREVIEW_CHAIN_ID = "846630999";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PUBLIC: Record<string, RegExp> = {
  NEXT_PUBLIC_CHAIN_ID: new RegExp(`^${PREVIEW_CHAIN_ID}$`),
  // Through this website's own server, so that the browser never learns where the backend is or how to get in.
  NEXT_PUBLIC_API_URL: /^\/api$/,
  NEXT_PUBLIC_RPC_URL: /^\/rpc$/,
  NEXT_PUBLIC_KYRO_SIGNER: ADDRESS,
  NEXT_PUBLIC_KYRO_VAULT: ADDRESS,
  NEXT_PUBLIC_TEST_TOKEN: ADDRESS,
  NEXT_PUBLIC_USDG_ADDRESS: ADDRESS,
  NEXT_PUBLIC_OPERATOR_LIST: /^\d+:0x[0-9a-fA-F]{64}$/,
};

/** Any one of these says so. Vercel leaves its own out if the project is set to hide them, and vercel.json sets the last one. */
export const isHosted = (env: Env) => Boolean(env.VERCEL || env.VERCEL_ENV || env.KYRO_HOSTED_PREVIEW);

/** Next.js would put these into the files that every visitor gets. A test wallet's key is made in the browser instead. */
const sharedSecrets = (env: Env) => Object.keys(env).filter((name) => /^NEXT_PUBLIC_.*(KEY|SECRET|PASSWORD|PRIVATE|SEED)/.test(name)).map((name) => `${name} sounds like a secret, and every visitor could read it`);

/** For any build, hosted or not: a wallet that all visitors share has no place on a chain that others use too, the testnet included. */
export const publicChainProblems = (env: Env): string[] => (profileOf(Number(env.NEXT_PUBLIC_CHAIN_ID)) ? sharedSecrets(env) : []);

/** The website of the free API on Robinhood Chain. Dockerfile.website sets this, and on Vercel the project's settings do. */
export const isMainnetWebsite = (env: Env) => env.KYRO_MAINNET_WEBSITE === "true";
/** By name, never with a value. */
export function mainnetProblems(env: Env): string[] {
  const problems = publicChainProblems(env);
  const { NEXT_PUBLIC_API_URL: api = "", NEXT_PUBLIC_KYRO_SIGNER: signer = "" } = env;
  if (env.NEXT_PUBLIC_CHAIN_ID !== String(ROBINHOOD_CHAIN_ID)) problems.push(`NEXT_PUBLIC_CHAIN_ID must be ${ROBINHOOD_CHAIN_ID}`);
  if (!URL.canParse(api) || new URL(api).protocol !== "https:" || new URL(api).origin !== api.replace(/\/$/, "")) problems.push("NEXT_PUBLIC_API_URL must be the https:// address of the API, without a path");
  // Where proxy.ts sends /api/*, /mcp, /openapi.json, /llms.txt and /health. NEXT_PUBLIC_API_URL if it is not set.
  const redirect = env.KYRO_API_REDIRECT_URL;
  if (redirect && (!URL.canParse(redirect) || new URL(redirect).protocol !== "https:" || new URL(redirect).origin !== redirect.replace(/\/$/, ""))) problems.push("KYRO_API_REDIRECT_URL must be the https:// address of the API, without a path");
  // Without it, visitors would take whatever key the API names for Kyro's.
  if (!ADDRESS.test(signer) || /^0x0+$/.test(signer)) problems.push("NEXT_PUBLIC_KYRO_SIGNER must be the address of FREE_SIGNER_PRIVATE_KEY");
  if (env.NEXT_PUBLIC_FREE !== "true") problems.push("NEXT_PUBLIC_FREE must be true, because this API takes no payments");
  // What belongs to payments or to a test. The free website has neither.
  for (const name of ["NEXT_PUBLIC_TEST_ENVIRONMENT", "NEXT_PUBLIC_TEST_TOKEN", "NEXT_PUBLIC_USDG_ADDRESS", "NEXT_PUBLIC_KYRO_VAULT", "NEXT_PUBLIC_OPERATOR_LIST", "BACKEND_URL", "BACKEND_PASSWORD"]) if (env[name]) problems.push(`${name} must not be set`);
  if (isHosted(env) && env.VERCEL_ENV !== "production") problems.push("VERCEL_ENV is not production: the API answers one address of this website only");
  if (isHosted(env) && env.VERCEL_GIT_COMMIT_REF !== MAINNET_BRANCH) problems.push(`VERCEL_GIT_COMMIT_REF is not ${MAINNET_BRANCH}`);
  return problems;
}

/** The backend and what opens its door, or null. For the server only: neither name starts with NEXT_PUBLIC_. */
export function backendOf(env: Env): { origin: string; authorization: string } | null {
  const { BACKEND_URL: url = "", BACKEND_PASSWORD: password = "" } = env;
  if (!URL.canParse(url) || password.length < 12) return null;
  const { origin, protocol, hostname } = new URL(url);
  const safe = protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname) && !isHosted(env));
  if (!safe || origin !== url.replace(/\/$/, "") || env.VERCEL_ENV === "production") return null;
  return { origin, authorization: `Basic ${Buffer.from(`website:${password}`).toString("base64")}` };
}

/** Everything that is wrong, by name. Never with a value, because build logs are kept. */
export function previewProblems(env: Env): string[] {
  const problems = Object.entries(PUBLIC).filter(([name, shape]) => !shape.test(env[name] ?? "")).map(([name]) => `${name} is missing or not one for the staging chain`);
  if (env.VERCEL_ENV !== "preview") problems.push("VERCEL_ENV is not preview: nothing else may be built from this repository yet");
  if (env.VERCEL_GIT_COMMIT_REF !== PREVIEW_BRANCH) problems.push(`VERCEL_GIT_COMMIT_REF is not ${PREVIEW_BRANCH}`);
  if (!backendOf(env)) problems.push("BACKEND_URL must be an https:// address without a path, and BACKEND_PASSWORD must have at least 12 characters");
  problems.push(...sharedSecrets(env));
  const secret = env.BACKEND_PASSWORD;
  if (secret) {
    const forms = [secret, Buffer.from(secret).toString("base64").replace(/=+$/, ""), encodeURIComponent(secret), backendOf(env)?.authorization].filter(Boolean) as string[];
    for (const [name, value] of Object.entries(env)) if (name.startsWith("NEXT_PUBLIC_") && forms.some((form) => value?.includes(form))) problems.push(`${name} contains BACKEND_PASSWORD, and every visitor could read it`);
  }
  return problems;
}
