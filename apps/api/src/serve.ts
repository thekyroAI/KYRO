import { createChain } from "@kyro/core";
import { buildApp } from "./app.js";
import { type Config, type LoadOptions, loadConfig } from "./config.js";
import { openStore } from "./db/store.js";
import { assertDeployed, withDeployments } from "./deployments.js";
import { assertChainAtStart } from "./startup.js";

/** Runs the API until it is told to stop. `serves` says which program this is, so that no setting has to. */
export async function serve(serves: NonNullable<LoadOptions["serves"]>): Promise<void> {
  let config: Config;
  try {
    const { env, file, filled } = withDeployments(process.env);
    if (filled.length) console.error(`${filled.join(", ")}: read from ${file}`);
    config = loadConfig(env, { serves });
    const chain = createChain(config.chain, { fallbackUrl: config.env.RPC_URL_FALLBACK, notify: (message) => console.error(message) });
    await assertChainAtStart(config, chain);
    await assertDeployed(chain.client, config.env, filled, file);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const store = await openStore(config.env.DATABASE_URL, { onConnectionLost: ({ message }) => app.log.warn({ message }, "a database connection was lost") });
  const { app } = await buildApp(config, store);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close().then(() => process.exit(0)));
  await app.listen({ host: config.env.HOST, port: config.env.PORT });
}
