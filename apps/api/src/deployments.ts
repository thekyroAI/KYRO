import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ROBINHOOD_CHAIN_ID } from "@kyro/core";
import { type Address, type Hex, getAddress, isAddress, zeroAddress } from "viem";

/** What packages/contracts/script/Deploy.s.sol writes after a broadcast. */
interface Deployment {
  chainId: number;
  broadcast: boolean;
  registry: string;
  feeVault: string;
  staking: string;
  oracleSigner: string;
}

/** The directory that Deploy.s.sol writes to, from src/ and from dist/ alike, in the repository and in Dockerfile.production. */
const DEFAULT_DIR = fileURLToPath(new URL("../../../packages/contracts/deployments/", import.meta.url));

const real = (value: unknown): string | null => (typeof value === "string" && isAddress(value) && value !== zeroAddress ? getAddress(value) : null);

/**
 * Fills REGISTRY_ADDRESS, STAKING_ADDRESS and FEE_VAULT_ADDRESS from the record of the deployment on CHAIN_ID, where they
 * are not set. What the environment says always wins. Without DEPLOYMENTS_FILE, a missing record changes nothing; a file
 * that is named and missing, or that is for another chain or from a simulation, is refused.
 */
export function withDeployments(source: Record<string, string | undefined>, dir = DEFAULT_DIR): { env: Record<string, string | undefined>; file: string | null; filled: string[] } {
  const chainId = Number(source.CHAIN_ID || ROBINHOOD_CHAIN_ID);
  const named = source.DEPLOYMENTS_FILE || undefined;
  const file = named ?? `${dir}${chainId}.json`;
  if (!existsSync(file)) {
    if (named) throw new Error("DEPLOYMENTS_FILE: no such file");
    return { env: source, file: null, filled: [] };
  }
  let record: Partial<Deployment>;
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`DEPLOYMENTS_FILE: ${file} is not valid JSON`);
  }
  if (Number(record.chainId) !== chainId) throw new Error(`DEPLOYMENTS_FILE: ${file} is for chain ${record.chainId}, and CHAIN_ID is ${chainId}`);
  if (record.broadcast !== true) throw new Error(`DEPLOYMENTS_FILE: ${file} is from a simulation, not a broadcast`);
  const found: Record<string, string | null> = { REGISTRY_ADDRESS: real(record.registry), STAKING_ADDRESS: real(record.staking), FEE_VAULT_ADDRESS: real(record.feeVault) };
  const env = { ...source };
  const filled: string[] = [];
  for (const [name, value] of Object.entries(found))
    if (!env[name] && value) {
      env[name] = value;
      filled.push(name);
    }
  return { env, file, filled };
}

/**
 * forge writes the record before it sends the transactions, so a broadcast that failed leaves one too. Each address taken
 * from it must hold code on the chain, or the API does not start.
 */
export async function assertDeployed(client: { getCode(args: { address: Address }): Promise<Hex | undefined> }, env: Record<string, unknown>, filled: string[], file: string | null): Promise<void> {
  for (const name of filled) {
    const address = env[name] as Address;
    const code = await client.getCode({ address });
    if (!code || code === "0x")
      throw new Error(`${name}: ${file} names ${address}, which holds no contract on this chain. If the broadcast did not finish, delete the file or set ${name}`);
  }
}
