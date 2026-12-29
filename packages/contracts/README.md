# Kyro contracts

| Contract | What it does |
| --- | --- |
| `KyroRegistry` | Holds the authorized oracle signers and the Merkle roots of receipts (checkpoints) |
| `KyroFeeVault` | Takes USDG fees and routes them to the treasury, and optionally to a second recipient |
| `KyroStaking` | Holds stakes of a token and gives callers an access tier |

```bash
pnpm --filter @kyro/contracts build
pnpm --filter @kyro/contracts test    # forge test, with the pinned forge and solc
```

## Deploying on Robinhood Chain (4663)

`script/Deploy.s.sol` deploys all three contracts, authorizes `ORACLE_SIGNER` in `KyroRegistry`, checks that it is authorized, and writes the addresses to `deployments/4663.json`. The API reads that file by itself (see [The API](#the-api)). The script refuses any chain but `CHAIN_ID` (4663 by default) and a fee token without 6 decimals.

Nothing here sends a transaction unless forge is given `--broadcast`. All commands run from this directory.

### 1. Settings

```bash
cd packages/contracts
export RPC_URL=https://rpc.mainnet.chain.robinhood.com        # or your own provider for chain 4663
export CHAIN_ID=4663
export CONTRACT_OWNER=0x...        # a multisig. It can change signers, fee shares and tiers
export ORACLE_SIGNER=0x...         # the address of ORACLE_PRIVATE_KEY on the API
export USDG_ADDRESS=0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
export FEE_TREASURY=0x...          # receives the fees from KyroFeeVault
# Optional second fee recipient, in basis points of each fee:
# export FEE_OPERATIONS=0x... FEE_OPERATIONS_BPS=2000
export STAKING_TOKEN_ADDRESS=0x... # the token that is staked
export TIER_1_THRESHOLD=... TIER_2_THRESHOLD=... TIER_3_THRESHOLD=...   # in the token's smallest units, rising
export DEPLOYER=0x...              # the address that pays the gas, and holds a little ETH
```

`KyroStaking` needs a staking token. To deploy without it on purpose, set `SKIP_STAKING=true` instead of the four staking settings: every caller is then in the public tier.

### 2. Dry run

This simulates every transaction against the chain and sends nothing. It writes `deployments/4663.dry-run.json`, which git ignores and the API never reads.

```bash
node tools/forge.mjs script script/Deploy.s.sol:Deploy --rpc-url "$RPC_URL" --sender "$DEPLOYER" -vvv
```

### 3. Broadcast, with verification on Blockscout

**This sends irreversible transactions and spends ETH.** `--interactive` asks for the deployer's private key, so that it is never in the shell's history or environment. With a keystore made by Foundry's `cast wallet import`, use `--account <name>` instead of `--interactive`.

```bash
node tools/forge.mjs script script/Deploy.s.sol:Deploy \
  --rpc-url "$RPC_URL" --sender "$DEPLOYER" --interactive \
  --broadcast --slow \
  --verify --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
```

The addresses are then in `deployments/4663.json`, and the transactions in `broadcast/Deploy.s.sol/4663/run-latest.json`. Commit `deployments/4663.json`.

If verification did not finish, run it again for each contract. It sends no transaction. The constructor arguments are in `run-latest.json`:

```bash
node tools/forge.mjs verify-contract <address> src/KyroRegistry.sol:KyroRegistry \
  --chain 4663 --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/ \
  --constructor-args $(cast abi-encode "constructor(address,address)" "$CONTRACT_OWNER" "$ORACLE_SIGNER")
```

Do the same for `src/KyroFeeVault.sol:KyroFeeVault` and `src/KyroStaking.sol:KyroStaking`. Without `cast`, add `--guess-constructor-args` instead of `--constructor-args`.

Check the result on https://robinhoodchain.blockscout.com/address/<address>.

### The API

The API takes `REGISTRY_ADDRESS`, `FEE_VAULT_ADDRESS` and `STAKING_ADDRESS` from `deployments/<CHAIN_ID>.json` where the environment does not set them, so committing the file is enough. `DEPLOYMENTS_FILE` names another file. `/v1/oracle/info` then shows them under `contracts`, and whether the signer is authorized onchain.

Checkpoints commit a Merkle root of receipts to `KyroRegistry`. They need `CHECKPOINT_INTERVAL_SECONDS` (3600, say) on one instance, `REGISTRY_ADDRESS`, and ETH at the address of `ORACLE_PRIVATE_KEY` (or of `CHECKPOINT_PRIVATE_KEY`, if the owner authorized that one with `setSigner`). Without ETH a run is skipped with a warning in the log, and the next one tries again. `/v1/oracle/info` shows the signer's balance under `checkpoints`, and the latest checkpoint's transaction.

Checkpoints are only for an API that takes payments. A free API on Robinhood Chain refuses `ORACLE_PRIVATE_KEY`.
