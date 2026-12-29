import { type ChainConfig, type EndpointPath, ROBINHOOD_CHAIN_ID, addressOfOther, chainName, profileOf, serverOfOther } from "@kyro/core";
import { type Address, type Hex, getAddress, isAddress, isAddressEqual, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { type SharedRange, parseSharedRanges } from "./callers.js";
import { databaseProblem } from "./db/tls.js";

// An empty value in a .env file means "not set".
const unset = (value: unknown) => (value === "" ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(unset, schema.optional());
const withDefault = <T extends z.ZodType>(schema: T, value: z.input<T>) => z.preprocess((v) => unset(v) ?? value, schema);

const address = z.string().refine((v) => isAddress(v), "must be a valid address").transform((v): Address => getAddress(v));
// "off" as well as nothing: a venue without an address is not read.
const venueAddress = z.preprocess((v) => unset(v) ?? "off", z.union([z.literal("off").transform(() => null), address]));
const privateKey = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "must be a 0x-prefixed 32-byte hex key").transform((v) => v as Hex);
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const usdg = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/, "must be a USDG amount with at most 6 decimals");
const httpUrl = z.url({ protocol: /^https?$/ }).transform((v) => v.replace(/\/$/, ""));
const fourInts = z.string().regex(/^\d+(,\d+){3}$/, "must be four comma-separated integers").transform((v) => v.split(",").map(Number) as [number, number, number, number]);

const schema = z.object({
  NODE_ENV: withDefault(z.enum(["development", "test", "production"]), "development"),
  HOST: withDefault(z.string(), "127.0.0.1"),
  PORT: withDefault(int(0, 65_535), 4000),
  LOG_LEVEL: withDefault(z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]), "info"),
  PUBLIC_API_URL: optional(httpUrl),
  CORS_ORIGINS: withDefault(z.string(), "http://localhost:3000"),
  TRUST_PROXY_HOPS: withDefault(int(0, 10), 0),
  MAINTENANCE_INTERVAL_SECONDS: withDefault(int(5, 3600), 30),
  CLIENT_IP_HEADER: optional(z.enum(["x-real-ip"])),
  PROXY_SECRET: optional(z.string().refine((v) => v.length >= 32, "must have at least 32 characters")),
  SHARED_IPV6_RANGES: withDefault(
    z.string().transform((text, ctx): SharedRange[] => {
      const ranges = parseSharedRanges(text);
      if (!ranges) ctx.addIssue({ code: "custom", message: "must be entries like 2001:db8::/32=124, where one customer gets a /65 to /128" });
      return ranges ?? z.NEVER;
    }),
    "",
  ),
  DATABASE_URL: withDefault(z.string().regex(/^(file:|postgres(ql)?:\/\/|:memory:$)/, "must start with file: or postgres://"), "file:./kyro.db"),

  CHAIN_ID: withDefault(int(1, Number.MAX_SAFE_INTEGER), ROBINHOOD_CHAIN_ID),
  // From here to EQUITY_LISTINGS, what is not set comes from the profile of the chain, if it has one: see `withProfile`.
  RPC_URL: httpUrl,
  RPC_URL_FALLBACK: optional(httpUrl),
  RPC_URL_SECOND: optional(httpUrl),
  EXPLORER_URL: optional(httpUrl),
  WALLET_HISTORY_BLOCKS: withDefault(int(0, 1_000_000), 10_000),
  USDG_ADDRESS: address,
  WETH_ADDRESS: optional(address),
  UNISWAP_V2_FACTORY: venueAddress,
  UNISWAP_V3_FACTORY: venueAddress,
  UNISWAP_V4_STATE_VIEW: venueAddress,
  AERO_SLIPSTREAM_FACTORY: venueAddress,
  AERO_VOLATILE_FACTORY: venueAddress,
  RAMSES_V3_FACTORY: venueAddress,
  RAMSES_PAIR_FACTORY: venueAddress,
  RAMSES_DLMM_FACTORY: venueAddress,
  EQUITY_LISTINGS: withDefault(
    z.string().transform((text, ctx) => {
      try {
        return z.record(z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/), z.strictObject({ token: address, feed: address, cik: z.string().regex(/^[1-9]\d{0,9}$/).optional() })).parse(JSON.parse(text));
      } catch {
        ctx.addIssue({ code: "custom", message: 'must be JSON like {"AAPL":{"token":"0x…","feed":"0x…"}}' });
        return z.NEVER;
      }
    }),
    "{}",
  ),

  ORACLE_PRIVATE_KEY: optional(privateKey),
  // Signs what nobody paid for, so that the checker and the payers of a call can tell it apart by its signer.
  FREE_SIGNER_PRIVATE_KEY: optional(privateKey),
  ENVELOPE_TTL_SECONDS: withDefault(int(5, 86_400), 300),

  FINNHUB_API_KEY: optional(z.string()),
  TWELVE_DATA_API_KEY: optional(z.string()),
  QUOTE_MAX_AGE_SECONDS: withDefault(int(1, 604_800), 86_400),
  QUOTE_SHARE_SECONDS: withDefault(int(0, 30), 5),
  SEC_USER_AGENT: optional(z.string().regex(/@/, "must include a contact email, as the SEC requires")),
  OUTBOUND_USE_ENV_PROXY: withDefault(flag, "false"),
  HTTP_TIMEOUT_MS: withDefault(int(500, 60_000), 10_000),

  WITNESS_DATABASE_URL: optional(z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres://")),

  // The list of operators that this installation trusts, as `operator hash` prints it. Later lists have to follow from it.
  OPERATOR_LIST: optional(z.string().regex(/^[1-9]\d{0,8}:0x[0-9a-f]{64}$/, "must be a version and a hash, like 1:0x…")),

  // Signs what the API adds to the history of the witness. Operators approve its address in their list.
  HISTORY_PRIVATE_KEY: optional(privateKey),
  HISTORY_SIGNER_URL: optional(httpUrl),
  HISTORY_SIGNER_TOKEN: optional(z.string()),

  // The payment checker, which has to confirm each decision that the API proposes: see apps/checker.
  CHECKER_URL: optional(httpUrl),
  CHECKER_TOKEN: optional(z.string().min(32, "must have at least 32 characters")),

  // The two keepers, first and second, who record the outcome of each payment: see apps/keeper.
  KEEPER_URLS: optional(z.string().transform((text, ctx): [string, string] => {
    const urls = text.split(",").map((url) => url.trim().replace(/\/$/, ""));
    if (urls.length !== 2 || urls.some((url) => !URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))) ctx.addIssue({ code: "custom", message: "must be two URLs with a comma between them" });
    return urls as [string, string];
  })),

  X402_ENFORCE: withDefault(flag, "false"),
  X402_PAY_TO: optional(address),
  X402_FACILITATOR_URL: optional(httpUrl),
  X402_FACILITATOR_TOKEN: optional(z.string()),
  X402_FACILITATOR_PRIVATE_KEY: optional(privateKey),
  X402_MAX_SETTLEMENT_GAS: withDefault(int(50_000, 5_000_000), 250_000),
  X402_ASSET_NAME: withDefault(z.string(), "Global Dollar"),
  X402_ASSET_VERSION: withDefault(z.string(), "1"),
  X402_CONFIRMATIONS: withDefault(int(1, 10_000), 10),
  // `single-operator` is a small launch without the witness and the keepers, and within the limits below: see docs/SINGLE-OPERATOR.md.
  X402_MODE: withDefault(z.enum(["full", "single-operator"]), "full"),
  X402_PAUSED: withDefault(flag, "false"),
  X402_MAX_PRICE: withDefault(usdg, "0.02"),
  X402_DAILY_CAP: withDefault(usdg, "5"),
  X402_MIN_GAS_ETH: withDefault(z.string().regex(/^\d{1,3}(\.\d{1,18})?$/, "must be an amount of ETH"), "0.0005"),
  PRICE_NORMALIZE: withDefault(usdg, "0.01"),
  PRICE_QUOTE: withDefault(usdg, "0.005"),
  PRICE_DEX: withDefault(usdg, "0.005"),
  PRICE_WALLET: withDefault(usdg, "0.002"),
  PRICE_TX: withDefault(usdg, "0.002"),

  REGISTRY_ADDRESS: optional(address),
  STAKING_ADDRESS: optional(address),
  FEE_VAULT_ADDRESS: optional(address),
  // Where REGISTRY_ADDRESS, STAKING_ADDRESS and FEE_VAULT_ADDRESS come from when they are not set: see src/deployments.ts.
  DEPLOYMENTS_FILE: optional(z.string()),
  CHECKPOINT_PRIVATE_KEY: optional(privateKey),
  CHECKPOINT_INTERVAL_SECONDS: withDefault(int(0, 604_800), 0),
  TIER_RATE_LIMITS: withDefault(fourInts, "60,300,1200,6000"),
  TIER_DISCOUNT_BPS: withDefault(fourInts, "0,500,1500,3000"),
  MAX_CONCURRENT_READS: withDefault(int(1, 10_000), 32),
  MAX_CONCURRENT_DOCUMENTS: withDefault(int(1, 1_000), 16),
  MAX_DOCUMENTS_PER_CALLER: withDefault(int(1, 1_000), 4),
  MAX_CONCURRENT_PROVIDER_READS: withDefault(int(1, 1_000), 8),
  MAX_PROVIDER_READS_PER_CALLER: withDefault(int(1, 1_000), 4),
  READ_QUEUE_SIZE: withDefault(int(0, 100_000), 500),
  READ_QUEUE_TIMEOUT_MS: withDefault(int(100, 30_000), 10_000),
});

export type Env = z.infer<typeof schema>;

export interface Config {
  env: Env;
  chain: ChainConfig;
  /** Base price of each endpoint, in USDG units. */
  prices: Record<EndpointPath, bigint>;
  /** Endpoints that are not offered here. A call to one is refused before anything is read, and before any payment is asked for or looked at. */
  disabled: readonly EndpointPath[];
  corsOrigins: string[];
  publicUrl: string;
  /** Set if one operator takes payments alone. Then every one of these limits applies. */
  single: SingleOperator | null;
  /** Answers only what comes straight from this machine: see `isForwarded`. */
  localOnly?: boolean;
}

export interface SingleOperator {
  /** No new payment is taken. Those on record are still finished and collected. */
  paused: boolean;
  /** In USDG units. */
  maxPrice: bigint;
  /** In USDG units, for any 24 hours. */
  dailyCap: bigint;
  /** In wei. */
  minGas: bigint;
}
/** What no setting can raise: more than this takes the witness, the keepers and a look at the code. */
export const [MAX_PRICE_CEILING, DAILY_CAP_CEILING, MIN_GAS_FLOOR] = ["0.05", "25", "0.0001"] as const;
/** What calls cost in this mode if nothing else is set, also those that are not offered yet. Each covers the fee of its own settlement. */
const SINGLE_PRICES = { PRICE_NORMALIZE: "0.01", PRICE_QUOTE: "0.01", PRICE_DEX: "0.02", PRICE_WALLET: "0.01", PRICE_TX: "0.01" };
/** Not sold in this mode, whatever the settings say: both use price data from Chainlink, and no licence covers selling it. */
const SINGLE_DISABLED: readonly EndpointPath[] = ["/v1/quote", "/v1/dex/liquidity"];
/** What belongs to the full design. Half of it would look like protection, and be none. */
const FULL_ONLY = ["WITNESS_DATABASE_URL", "KEEPER_URLS", "CHECKER_URL", "CHECKER_TOKEN", "OPERATOR_LIST", "HISTORY_PRIVATE_KEY", "HISTORY_SIGNER_URL", "HISTORY_SIGNER_TOKEN"] as const;

const sameServer = (a: string, b: string) => URL.canParse(a) && URL.canParse(b) && new URL(a).host === new URL(b).host;
/** Two names under one domain are most likely one company. That two companies share nothing, nobody can check here. */
const provider = (url: string) => {
  const hostname = new URL(url).hostname.replace(/\.$/, "");
  return /^[\d.]+$|:/.test(hostname) ? hostname : hostname.split(".").slice(-2).join(".");
};
const USDG_DECIMALS = 6;
const toUnits = (decimal: string): bigint => {
  const [whole = "0", fraction = ""] = decimal.split(".");
  return BigInt(whole + fraction.padEnd(USDG_DECIMALS, "0"));
};

/**
 * Fills in what is known about the chain of CHAIN_ID, and nothing that is known about another one. A chain without a
 * profile, such as a private one for tests, has to be given all of its own values.
 */
function withProfile(source: Record<string, string | undefined>): Record<string, string | undefined> {
  const known = profileOf(Number(source.CHAIN_ID || ROBINHOOD_CHAIN_ID));
  if (!known) return source;
  const { uniswapV2Factory, uniswapV3Factory, uniswapV4StateView, aero, ramses } = known;
  const values: Record<string, string | null> = {
    RPC_URL: known.rpcUrl, EXPLORER_URL: known.explorerUrl, USDG_ADDRESS: known.usdg, WETH_ADDRESS: known.weth,
    UNISWAP_V2_FACTORY: uniswapV2Factory, UNISWAP_V3_FACTORY: uniswapV3Factory, UNISWAP_V4_STATE_VIEW: uniswapV4StateView,
    AERO_SLIPSTREAM_FACTORY: aero.slipstreamFactory, AERO_VOLATILE_FACTORY: aero.volatileFactory,
    RAMSES_V3_FACTORY: ramses.v3Factory, RAMSES_PAIR_FACTORY: ramses.pairFactory, RAMSES_DLMM_FACTORY: ramses.dlmmFactory,
    EQUITY_LISTINGS: JSON.stringify(known.equities),
  };
  return { ...source, ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, source[name] || (value ?? undefined)])) };
}

/** What payments without a witness and keepers need, besides all that payments need anyway. */
function singleProblems(env: Env, strict: boolean): string[] {
  const problems: string[] = [];
  for (const name of FULL_ONLY) if (env[name]) problems.push(`${name}: must be empty with X402_MODE=single-operator, which has no witness and no keepers`);
  if (env.X402_FACILITATOR_URL || env.X402_FACILITATOR_TOKEN) problems.push("X402_FACILITATOR_URL and X402_FACILITATOR_TOKEN: must be empty with X402_MODE=single-operator. It settles with a gas wallet of its own, X402_FACILITATOR_PRIVATE_KEY");
  if (toUnits(env.X402_MAX_PRICE) > toUnits(MAX_PRICE_CEILING)) problems.push(`X402_MAX_PRICE: cannot be over ${MAX_PRICE_CEILING} USDG with X402_MODE=single-operator`);
  for (const name of ["PRICE_NORMALIZE", "PRICE_QUOTE", "PRICE_DEX", "PRICE_WALLET", "PRICE_TX"] as const) if (toUnits(env[name]) > toUnits(env.X402_MAX_PRICE)) problems.push(`${name}: is over X402_MAX_PRICE`);
  if (toUnits(env.X402_DAILY_CAP) > toUnits(DAILY_CAP_CEILING)) problems.push(`X402_DAILY_CAP: cannot be over ${DAILY_CAP_CEILING} USDG with X402_MODE=single-operator`);
  if (toUnits(env.X402_DAILY_CAP) < toUnits(env.X402_MAX_PRICE)) problems.push("X402_DAILY_CAP: must be at least X402_MAX_PRICE. To stop payments, set X402_PAUSED=true");
  if (parseEther(env.X402_MIN_GAS_ETH) < parseEther(MIN_GAS_FLOOR)) problems.push(`X402_MIN_GAS_ETH: must be at least ${MIN_GAS_FLOOR}`);
  // The other wallets have their keys on this server, so what they hold can be lost with it.
  for (const name of ["X402_FACILITATOR_PRIVATE_KEY", "ORACLE_PRIVATE_KEY", "FREE_SIGNER_PRIVATE_KEY", "CHECKPOINT_PRIVATE_KEY"] as const)
    if (env[name] && env.X402_PAY_TO && isAddressEqual(privateKeyToAccount(env[name]).address, env.X402_PAY_TO)) problems.push(`X402_PAY_TO: must not be the wallet of ${name}, whose key is on this server`);
  if (env.ORACLE_PRIVATE_KEY && [env.FREE_SIGNER_PRIVATE_KEY, env.X402_FACILITATOR_PRIVATE_KEY].some((key) => key?.toLowerCase() === env.ORACLE_PRIVATE_KEY?.toLowerCase())) problems.push("ORACLE_PRIVATE_KEY: must be a key of its own");
  if (strict && !env.DATABASE_URL.startsWith("postgres")) problems.push("DATABASE_URL: must be Postgres in production when payments are on");
  return problems;
}

/** Settings that belong to another public chain than the one of CHAIN_ID. */
function mixedUp(env: Env): string[] {
  const other = (name: string, whose: string | null) => (whose ? [`${name}: this belongs to ${whose}, and CHAIN_ID is ${env.CHAIN_ID}`] : []);
  const servers = ["RPC_URL", "RPC_URL_FALLBACK", "RPC_URL_SECOND", "EXPLORER_URL"] as const;
  const contracts = [
    "USDG_ADDRESS", "WETH_ADDRESS", "UNISWAP_V2_FACTORY", "UNISWAP_V3_FACTORY", "UNISWAP_V4_STATE_VIEW", "AERO_SLIPSTREAM_FACTORY",
    "AERO_VOLATILE_FACTORY", "RAMSES_V3_FACTORY", "RAMSES_PAIR_FACTORY", "RAMSES_DLMM_FACTORY",
  ] as const;
  return [
    ...servers.flatMap((name) => (env[name] ? other(name, serverOfOther(env.CHAIN_ID, env[name])) : [])),
    ...contracts.flatMap((name) => (env[name] ? other(name, addressOfOther(env.CHAIN_ID, env[name])) : [])),
    ...Object.entries(env.EQUITY_LISTINGS).flatMap(([symbol, { token, feed }]) => other(`EQUITY_LISTINGS (${symbol})`, addressOfOther(env.CHAIN_ID, token) ?? addressOfOther(env.CHAIN_ID, feed))),
  ];
}

/** Of whoever runs the chain's public endpoint, under any of its names. */
const isPublicEndpoint = (url: string, chainId: number) => {
  const known = profileOf(chainId);
  return known !== null && provider(url) === provider(known.rpcUrl);
};
const isLoopback = (url: string) => URL.canParse(url) && /^(127(\.\d+){3}|localhost|\[::1\])$/.test(new URL(url).hostname);

/** What only code can say about the environment, so that no setting can switch a check off. */
export interface LoadOptions {
  /**
   * For the tests, whose throwaway chain has Robinhood Chain's ID. It counts only with NODE_ENV=test, and only while every
   * server of the chain is on this machine. No program that Kyro ships passes it.
   */
  localChain?: boolean;
  /**
   * Which program is about to answer requests. It only ever adds checks. On Robinhood Chain a `deployment` runs in production
   * mode or not at all, because no setting shows whether a proxy makes it public. `development` is `pnpm dev`, which is not
   * part of the build: it answers this machine only and gets none of Kyro's keys.
   */
  serves?: "deployment" | "development";
}

/** Reads and checks the environment. Error messages name variables but never print their values. */
export function loadConfig(source: Record<string, string | undefined>, { localChain = false, serves }: LoadOptions = {}): Config {
  const given: Record<string, string | undefined> = { ...(source.X402_MODE === "single-operator" && SINGLE_PRICES), ...Object.fromEntries(Object.entries(withProfile(source)).filter(([, value]) => value)) };
  const parsed = schema.safeParse(given);
  if (!parsed.success) {
    // Only what no chain but this one can say has neither a default nor the right to be missing.
    const why = ({ code, message, path }: z.core.$ZodIssue) =>
      code === "invalid_value" && path[0] === "NODE_ENV" ? "must be development, test or production" : !given[String(path[0])] ? `required, because no verified value is known for ${chainName(Number(given.CHAIN_ID))}` : code === "custom" || code === "invalid_format" ? message : "has an invalid value";
    throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${why(i)}`).join("\n")}`);
  }
  const env = parsed.data;
  const problems: string[] = [];
  const chainServers = [env.RPC_URL, env.RPC_URL_FALLBACK, env.RPC_URL_SECOND, env.X402_FACILITATOR_URL].filter((url) => url !== undefined);
  const isLocal = localChain && env.NODE_ENV === "test" && chainServers.every(isLoopback);
  /** Calls cost real money. Then every check of production applies, whatever NODE_ENV says, and it has to say production. */
  const chargesOnMainnet = env.X402_ENFORCE && env.CHAIN_ID === ROBINHOOD_CHAIN_ID && !isLocal;
  const strict = env.NODE_ENV === "production" || chargesOnMainnet;
  const servesMainnet = serves !== undefined && env.CHAIN_ID === ROBINHOOD_CHAIN_ID;
  const localOnly = servesMainnet && serves === "development" && env.NODE_ENV !== "production";
  if (servesMainnet && !chargesOnMainnet) {
    const mode = source.NODE_ENV ? env.NODE_ENV : "not set";
    if (serves === "deployment" && env.NODE_ENV !== "production")
      problems.push(`NODE_ENV: must be set to production for an API on ${chainName(ROBINHOOD_CHAIN_ID)}, and it is ${mode}. For development on this machine there is pnpm dev`);
    if (serves === "development" && !source.NODE_ENV) problems.push(`NODE_ENV: must be set on ${chainName(ROBINHOOD_CHAIN_ID)}. For development on this machine, set it to development, as .env.example does`);
  }
  if (localOnly) {
    const why = `because development on ${chainName(ROBINHOOD_CHAIN_ID)} is for this machine only. A public API needs NODE_ENV=production`;
    if (!isLoopback(`http://${env.HOST.includes(":") ? `[${env.HOST}]` : env.HOST}`)) problems.push(`HOST: must be empty or 127.0.0.1, ${why}`);
    if (env.PUBLIC_API_URL && !isLoopback(env.PUBLIC_API_URL)) problems.push(`PUBLIC_API_URL: must be empty or on this machine, ${why}`);
    if (env.TRUST_PROXY_HOPS > 0) problems.push(`TRUST_PROXY_HOPS: must be 0, ${why}`);
    // Some proxies cannot be told from a caller on this machine. Behind one, nothing that is signed here may pass for Kyro's.
    for (const name of ["ORACLE_PRIVATE_KEY", "FREE_SIGNER_PRIVATE_KEY", "CHECKPOINT_PRIVATE_KEY"] as const)
      if (env[name]) problems.push(`${name}: must be empty, because development on ${chainName(ROBINHOOD_CHAIN_ID)} signs with a temporary key only`);
  }
  if (chargesOnMainnet || (servesMainnet && env.NODE_ENV === "production")) {
    if (isPublicEndpoint(env.RPC_URL, ROBINHOOD_CHAIN_ID))
      problems.push(`RPC_URL: must be a server of your own on ${chainName(ROBINHOOD_CHAIN_ID)}, such as one from a dedicated RPC provider. Without a value it is the chain's public endpoint, which is not meant for production`);
  }
  if (servesMainnet && env.NODE_ENV === "production" && !env.X402_ENFORCE && !env.RPC_URL_FALLBACK)
    problems.push(`RPC_URL_FALLBACK: must be set on ${chainName(ROBINHOOD_CHAIN_ID)}, to another provider than RPC_URL, because one provider alone would take the API down with it. The chain's public endpoint will do here`);
  if (env.X402_ENFORCE && env.MAINTENANCE_INTERVAL_SECONDS > 30) problems.push("MAINTENANCE_INTERVAL_SECONDS: must be at most 30 with payments, because it also decides about refunds");
  if (env.RPC_URL_FALLBACK) {
    // Where money moves, a second provider has to check the first one, and not take its place.
    if (env.X402_ENFORCE || env.CHECKPOINT_INTERVAL_SECONDS > 0) problems.push("RPC_URL_FALLBACK: must be empty with payments or checkpoints. It is for an API that only reads");
    if (sameServer(env.RPC_URL, env.RPC_URL_FALLBACK) || (strict && provider(env.RPC_URL) === provider(env.RPC_URL_FALLBACK))) problems.push("RPC_URL_FALLBACK: must be another provider than RPC_URL, because it answers when that one does not");
  }
  // A wrong guess shows only once strangers have used up each other's limit, so there is none.
  if (servesMainnet && env.NODE_ENV === "production" && (!env.X402_ENFORCE || env.X402_MODE === "single-operator") && !source.TRUST_PROXY_HOPS && !env.CLIENT_IP_HEADER)
    problems.push(`CLIENT_IP_HEADER or TRUST_PROXY_HOPS: set one on ${chainName(ROBINHOOD_CHAIN_ID)}, so that each visitor gets a limit of their own. On Railway, CLIENT_IP_HEADER=x-real-ip. Without any proxy, TRUST_PROXY_HOPS=0`);
  if (env.CLIENT_IP_HEADER && env.TRUST_PROXY_HOPS > 0) problems.push("CLIENT_IP_HEADER and TRUST_PROXY_HOPS: set only one, because they answer the same question");
  if (env.CHAIN_ID === ROBINHOOD_CHAIN_ID)
    for (const name of ["DATABASE_URL", "WITNESS_DATABASE_URL"] as const) {
      const problem = env[name] && databaseProblem(env[name], { isProduction: strict, isService: servesMainnet });
      if (problem) problems.push(`${name}: ${problem}`);
    }
  if (chargesOnMainnet) {
    if (env.NODE_ENV !== "production")
      problems.push(`NODE_ENV: must be set to production for payments on ${chainName(ROBINHOOD_CHAIN_ID)}, and it is ${source.NODE_ENV ? env.NODE_ENV : "not set"}. To run without payments, set X402_ENFORCE=false. To test payments, use a test chain with a CHAIN_ID of its own`);
    // Defaults are enough to read this chain, and not to take money on it.
    if (!source.CHAIN_ID) problems.push(`CHAIN_ID: must be set to ${ROBINHOOD_CHAIN_ID} for payments on ${chainName(ROBINHOOD_CHAIN_ID)}, because its default does not count as a decision to charge there`);
    if (env.USDG_ADDRESS !== profileOf(ROBINHOOD_CHAIN_ID)?.usdg) problems.push(`USDG_ADDRESS: is not the USDG of ${chainName(ROBINHOOD_CHAIN_ID)}. Leave it empty`);
  }
  const corsOrigins = env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  for (const origin of corsOrigins)
    if (origin !== "*" && (!URL.canParse(origin) || new URL(origin).origin !== origin)) problems.push("CORS_ORIGINS: each entry must be a bare origin such as https://example.com, or * for a test environment that every website may call");
  if (corsOrigins.includes("*") && strict) problems.push("CORS_ORIGINS: * is refused in production. Name the websites that may call");
  if (env.X402_ENFORCE) {
    if (!env.X402_PAY_TO) problems.push("X402_PAY_TO: required when X402_ENFORCE=true");
    if (!env.X402_FACILITATOR_URL === !env.X402_FACILITATOR_PRIVATE_KEY)
      problems.push("X402_FACILITATOR_URL or X402_FACILITATOR_PRIVATE_KEY: set exactly one when X402_ENFORCE=true");
  }
  const isSingle = env.X402_ENFORCE && env.X402_MODE === "single-operator";
  if (isSingle) problems.push(...singleProblems(env, strict));
  else if (env.X402_ENFORCE && env.X402_PAUSED) problems.push("X402_PAUSED: only for X402_MODE=single-operator");
  if (env.X402_ENFORCE && env.WITNESS_DATABASE_URL && !env.OPERATOR_LIST) problems.push("OPERATOR_LIST: required with WITNESS_DATABASE_URL, because the witness cannot check who its operators are");
  if (env.X402_ENFORCE && env.WITNESS_DATABASE_URL && !env.HISTORY_PRIVATE_KEY === !env.HISTORY_SIGNER_URL) problems.push("HISTORY_SIGNER_URL or HISTORY_PRIVATE_KEY: set exactly one with WITNESS_DATABASE_URL");
  if (env.X402_ENFORCE && env.WITNESS_DATABASE_URL && !(env.CHECKER_URL && env.CHECKER_TOKEN)) problems.push("CHECKER_URL and CHECKER_TOKEN: required with WITNESS_DATABASE_URL, because the API cannot decide anything alone");
  if (env.KEEPER_URLS && sameServer(...env.KEEPER_URLS)) problems.push("KEEPER_URLS: must be two keepers, on two servers");
  if (env.X402_ENFORCE && env.KEEPER_URLS && !env.WITNESS_DATABASE_URL) problems.push("KEEPER_URLS: needs WITNESS_DATABASE_URL, because the keepers record what was decided there");
  if (env.X402_ENFORCE && env.KEEPER_URLS && !env.ORACLE_PRIVATE_KEY) problems.push("KEEPER_URLS: needs ORACLE_PRIVATE_KEY, because the operators approve its address");
  if (env.HISTORY_PRIVATE_KEY && [env.ORACLE_PRIVATE_KEY, env.CHECKPOINT_PRIVATE_KEY, env.X402_FACILITATOR_PRIVATE_KEY].some((key) => key?.toLowerCase() === env.HISTORY_PRIVATE_KEY?.toLowerCase())) problems.push("HISTORY_PRIVATE_KEY: must be a key of its own");
  if (env.FREE_SIGNER_PRIVATE_KEY && [env.ORACLE_PRIVATE_KEY, env.CHECKPOINT_PRIVATE_KEY, env.X402_FACILITATOR_PRIVATE_KEY, env.HISTORY_PRIVATE_KEY].some((key) => key?.toLowerCase() === env.FREE_SIGNER_PRIVATE_KEY?.toLowerCase())) problems.push("FREE_SIGNER_PRIVATE_KEY: must be a key of its own");
  // The gas wallet's nonces are planned ahead, so nothing else may send transactions from it.
  if (env.X402_FACILITATOR_PRIVATE_KEY && [env.ORACLE_PRIVATE_KEY, env.CHECKPOINT_PRIVATE_KEY].some((key) => key?.toLowerCase() === env.X402_FACILITATOR_PRIVATE_KEY?.toLowerCase()))
    problems.push("X402_FACILITATOR_PRIVATE_KEY: must be a wallet of its own, not the signer or the checkpoint wallet");
  if (env.CHECKPOINT_INTERVAL_SECONDS > 0 && !(env.REGISTRY_ADDRESS && (env.CHECKPOINT_PRIVATE_KEY ?? env.ORACLE_PRIVATE_KEY)))
    problems.push("CHECKPOINT_INTERVAL_SECONDS: needs REGISTRY_ADDRESS and ORACLE_PRIVATE_KEY or CHECKPOINT_PRIVATE_KEY");
  if (env.TIER_DISCOUNT_BPS.some((bps) => bps > 10_000)) problems.push("TIER_DISCOUNT_BPS: values cannot exceed 10000");
  if (env.TIER_RATE_LIMITS.some((n, i, all) => n < 1 || (i > 0 && n <= (all[i - 1] as number)))) problems.push("TIER_RATE_LIMITS: values must be positive, and each tier must allow more than the one below");
  problems.push(...mixedUp(env));
  if (env.RPC_URL_SECOND && (sameServer(env.RPC_URL, env.RPC_URL_SECOND) || (strict && provider(env.RPC_URL) === provider(env.RPC_URL_SECOND))))
    problems.push("RPC_URL_SECOND: must be another provider than RPC_URL, because it checks what that one says");
  if (strict) {
    // Node then accepts every certificate, so https no longer shows who answers. Node looks for exactly this value.
    if (env.CHAIN_ID === ROBINHOOD_CHAIN_ID && source.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      problems.push(`NODE_TLS_REJECT_UNAUTHORIZED: must not be 0 on ${chainName(ROBINHOOD_CHAIN_ID)}, because anybody on the way could then pass for the RPC provider, and false data would be signed here. Remove it. For a server whose certificate is from an authority of its own, set NODE_EXTRA_CA_CERTS to the file with that authority's certificate`);
    // Over plain http, anybody on the way could read the token, change what gets signed here, or say that a payment was made.
    const needHttps = [...(env.X402_ENFORCE || env.CHAIN_ID === ROBINHOOD_CHAIN_ID ? (["RPC_URL", "RPC_URL_FALLBACK", "RPC_URL_SECOND"] as const) : []), ...(env.X402_ENFORCE ? (["X402_FACILITATOR_URL"] as const) : [])];
    for (const name of needHttps) if (env[name] && !env[name].startsWith("https://")) problems.push(`${name}: an https URL is required in production`);
    if (env.CHAIN_ID === ROBINHOOD_CHAIN_ID && !env.X402_ENFORCE) {
      if (!env.FREE_SIGNER_PRIVATE_KEY && (servesMainnet || !env.ORACLE_PRIVATE_KEY))
        problems.push(`FREE_SIGNER_PRIVATE_KEY: required in production on ${chainName(ROBINHOOD_CHAIN_ID)} without payments. Make a new key for it, and never use the one that is meant for ORACLE_PRIVATE_KEY`);
      if (servesMainnet && env.ORACLE_PRIVATE_KEY)
        problems.push(`ORACLE_PRIVATE_KEY: must be empty on ${chainName(ROBINHOOD_CHAIN_ID)} without payments, so that the key for paid responses is never on a server that does not need it`);
    } else if (!env.ORACLE_PRIVATE_KEY) problems.push("ORACLE_PRIVATE_KEY: required in production");
    if (env.X402_ENFORCE && !env.FREE_SIGNER_PRIVATE_KEY) problems.push("FREE_SIGNER_PRIVATE_KEY: required in production when X402_ENFORCE=true");
    if (env.CHECKER_URL && !env.CHECKER_URL.startsWith("https://")) problems.push("CHECKER_URL: an https URL is required in production");
    if (env.X402_ENFORCE && !isSingle && !env.KEEPER_URLS) problems.push("KEEPER_URLS: required in production when X402_ENFORCE=true, because no paid response counts without both keepers");
    if (env.KEEPER_URLS?.some((url) => !url.startsWith("https://"))) problems.push("KEEPER_URLS: https URLs are required in production");
    if (env.X402_ENFORCE && !isSingle && !env.WITNESS_DATABASE_URL) problems.push("WITNESS_DATABASE_URL: required in production when X402_ENFORCE=true");
    if (env.WITNESS_DATABASE_URL && !env.DATABASE_URL.startsWith("postgres")) problems.push("DATABASE_URL: must be Postgres in production when payments are on");
    if (env.WITNESS_DATABASE_URL && sameServer(env.WITNESS_DATABASE_URL, env.DATABASE_URL)) problems.push("WITNESS_DATABASE_URL: must not be on the same server as DATABASE_URL, or one failure affects both");
    if (env.HISTORY_PRIVATE_KEY) problems.push("HISTORY_PRIVATE_KEY: refused in production. The key has to stay in a service of its own: use HISTORY_SIGNER_URL");
    if (env.HISTORY_SIGNER_URL && !env.HISTORY_SIGNER_URL.startsWith("https://")) problems.push("HISTORY_SIGNER_URL: an https URL is required in production");
    if (!env.PUBLIC_API_URL?.startsWith("https://")) problems.push("PUBLIC_API_URL: an https URL is required in production");
  }
  if (problems.length) throw new Error(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join("\n")}`);

  return {
    env,
    corsOrigins,
    localOnly,
    single: isSingle ? { paused: env.X402_PAUSED, maxPrice: toUnits(env.X402_MAX_PRICE), dailyCap: toUnits(env.X402_DAILY_CAP), minGas: parseEther(env.X402_MIN_GAS_ETH) } : null,
    disabled: isSingle ? SINGLE_DISABLED : [],
    publicUrl: env.PUBLIC_API_URL ?? `http://localhost:${env.PORT}`,
    prices: {
      "/v1/normalize": toUnits(env.PRICE_NORMALIZE),
      "/v1/quote": toUnits(env.PRICE_QUOTE),
      "/v1/dex/liquidity": toUnits(env.PRICE_DEX),
      "/v1/wallet/state": toUnits(env.PRICE_WALLET),
      "/v1/tx/decode": toUnits(env.PRICE_TX),
    },
    chain: {
      chainId: env.CHAIN_ID, rpcUrl: env.RPC_URL, explorerUrl: env.EXPLORER_URL ?? null, usdg: env.USDG_ADDRESS, weth: env.WETH_ADDRESS ?? null,
      uniswapV2Factory: env.UNISWAP_V2_FACTORY, uniswapV3Factory: env.UNISWAP_V3_FACTORY, uniswapV4StateView: env.UNISWAP_V4_STATE_VIEW,
      aero: { slipstreamFactory: env.AERO_SLIPSTREAM_FACTORY, volatileFactory: env.AERO_VOLATILE_FACTORY },
      ramses: { v3Factory: env.RAMSES_V3_FACTORY, pairFactory: env.RAMSES_PAIR_FACTORY, dlmmFactory: env.RAMSES_DLMM_FACTORY },
      equities: env.EQUITY_LISTINGS, timeoutMs: env.HTTP_TIMEOUT_MS, historyBlocks: env.WALLET_HISTORY_BLOCKS,
    },
  };
}
