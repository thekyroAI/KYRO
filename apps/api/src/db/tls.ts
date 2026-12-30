import type { TLSSocket } from "node:tls";
import type { ClientConfig } from "pg";
import { parse, toClientConfig } from "pg-connection-string";

// The driver reads the address, so the driver's own parser says here what an address means. It takes many settings from the
// part after "?", where the last of two wins and some beat those in front of it or in the code.
const REDIRECTS = ["host", "hostaddr", "port", "ssl", "uselibpqcompat"];
const ONCE = ["sslmode", "sslrootcert", "sslcert", "sslkey", "sslnegotiation"];

const LOCAL = /^(127(\.\d{1,3}){3}|localhost|::1|\/.*)$/i;

/** Whether what is sent to this database stays on this machine. A private network does not count, because others are on it. */
function isLocal(url: string): boolean {
  try {
    // Without a host, the driver takes one from the environment.
    return LOCAL.test(parse(url).host ?? "");
  } catch {
    return false;
  }
}

/** Why a connection to this address might be read or answered by somebody else, or null. Never quotes the address. */
function weakness(url: string): string | null {
  if (!/^postgres(ql)?:\/\//.test(url) || !URL.canParse(url)) return "is not a valid address";
  const given = new URL(url).searchParams;
  const redirect = REDIRECTS.find((name) => given.has(name));
  if (redirect) return `must not set ${redirect} after the "?", because that overrides the rest of the address`;
  const twice = ONCE.find((name) => given.getAll(name).length > 1);
  if (twice) return `must not set ${twice} twice`;
  if (given.get("sslmode") !== "verify-full") return "must end with ?sslmode=verify-full, so that it is encrypted and the server has to prove who it is. No other sslmode will do, and no private network is exempt";
  try {
    return parse(url).host ? null : "must name its server";
  } catch {
    return "names a certificate or key that cannot be read";
  }
}

/**
 * What is wrong with the address of a database on Robinhood Chain. Outside production, one on this machine may do without
 * encryption. An API in production needs Postgres. The commands may name a file, because some of them open no database.
 */
export function databaseProblem(url: string, { isProduction, isService }: { isProduction: boolean; isService: boolean }): string | null {
  if (!url.startsWith("postgres")) return isProduction && isService ? "must be Postgres in production, because a database in a file or in memory is lost with the container" : null;
  return !isProduction && isLocal(url) ? null : weakness(url);
}

/** Throws unless this connection is encrypted and the server has proved its name. Asks the connection, and not the database. */
function assertSecure(client: object): void {
  const { stream } = (client as { connection: { stream: Partial<TLSSocket> } }).connection;
  if (stream.encrypted !== true || stream.authorized !== true) throw new Error("the connection to the database is not encrypted and verified");
}

/** How to reach a database. `check` is to be called with each new connection before it is used. */
export function connectionTo(url: string): { config: ClientConfig; check(client: object): void } {
  if (weakness(url) !== null) return { config: { connectionString: url }, check: () => {} };
  const { ssl, ...config } = toClientConfig(parse(url));
  // Said outright, because NODE_TLS_REJECT_UNAUTHORIZED=0 would otherwise switch the check of the certificate off.
  return { config: { ...config, ssl: { ...(typeof ssl === "object" ? ssl : {}), rejectUnauthorized: true } }, check: assertSecure };
}
