import { type Bond, bondStatus, type BondTerms, claimableFrom } from "./bond.js";
import { chainTime, hasBundledBlueprint } from "./chain.js";
import {
  type BondEnv,
  connectFromEnv,
  createWalletFromEnv,
  deploymentFile,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { sweep } from "./keeper.js";
import { launchSettings, type ProtocolParams } from "./settings.js";
import type { BuiltTx } from "@meshsdk/core";

// Command line for the protocol. Run `npx tsx src/cli.ts` for the list.

const USAGE = `Commands:
  address                                     the wallet's address and balance
  settings-init [feeBps] [minPeriodSeconds]   launch Settings (default 100, 120)
  pause | unpause                             stop or allow new bonds
  list                                        every live bond
  open <worker> <amount> <periodSeconds> <graceSeconds> <paydays> [token]
  pay <bondId> [bondId ...]                   pay the next payday, in one transaction
  claim <bondId> [bondId ...]                 pay missed paydays from the reserves
  keeper [seconds]                            claim every missed payday, once or on repeat
  notice <bondId>                             announce the last protected payday
  close <bondId>                              take the reserve back after the notice`;

function requireEnv(): BondEnv {
  if (!hasBundledBlueprint()) throw new Error("No blueprint bundled. Run `just build` first.");
  const env = loadEnv();
  if (!env.ok) throw new Error(`Set ${env.missing.join(", ")}. See off-chain/.env.example.`);
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment(deploymentFile(env));
  if (deployment === null) {
    throw new Error(`${deploymentFile(env)} is missing. Run settings-init first.`);
  }
  return connectFromEnv({ env, deployment });
}

type Connection = Awaited<ReturnType<typeof connect>>;

async function send(c: Pick<Connection, "provider" | "wallet">, what: string, built: BuiltTx) {
  await built.sign();
  await built.submit();
  console.log(`${what}\n  tx: ${built.txHash}`);
  await waitForTx(c.provider, built.txHash, await c.wallet.getChangeAddress());
}

async function settingsInit(feeBps: number, minPeriodSeconds: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  await topupOnDevnet(provider, address, "10000");
  const params: ProtocolParams = {
    paused: false,
    feeBps,
    treasury: address,
    minPeriod: minPeriodSeconds * 1000,
  };
  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    params,
  });
  await send({ provider, wallet }, "Settings launched.", built);
  saveDeployment(deployment, deploymentFile(env));
  const { bonds, settings } = await connectFromEnv({ env, deployment });
  console.log(`  settings policy: ${settings.ref.policyId}\n  settings address: ${settings.ref.address}`);
  console.log(`  bond policy: ${bonds.policyId}\n  bond address: ${bonds.address}`);
}

async function setPaused(paused: boolean): Promise<void> {
  const c = await connect();
  const { params } = await c.settings.read();
  const { built, applyAfter } = await c.settings.propose({ ...params, paused });
  await send(c, `Proposed paused = ${paused}.`, built);
  await waitUntil(c.provider, applyAfter);
  await send(c, `Applied paused = ${paused}.`, await c.settings.apply());
}

function describe({ state, utxo }: Bond, now: number): string {
  const amount = state.payUnit === "lovelace" ? `${Number(state.salary) / 1e6} ada` : `${state.salary} ${state.payUnit}`;
  return [
    `${state.bondId}  ${bondStatus(state, now)}`,
    `  worker ${state.worker}`,
    `  ${amount} every ${state.period / 1000}s, ${state.covered} covered`,
    `  next payday ${new Date(state.nextPayday).toISOString()}, claimable after ${new Date(claimableFrom(state)).toISOString()}`,
    `  utxo ${utxo.input.txHash}#${utxo.input.outputIndex}`,
  ].join("\n");
}

/** Sweep once, or every `seconds` until stopped. A failed round is reported and retried. */
async function keep(c: Connection, seconds: number | null): Promise<void> {
  if (seconds !== null && !(seconds >= 5)) throw new Error("Give at least 5 seconds between rounds.");
  for (;;) {
    try {
      const { claimed, failed } = await sweep(c.bonds, await chainTime(c.provider), (built) =>
        send(c, "Claimed from the reserve.", built));
      console.log(`${new Date().toISOString()}  ${claimed.length} claimed, ${failed.length} failed`);
      for (const f of failed) console.log(`  ${f.bondId}: ${f.reason}`);
    } catch (error) {
      if (seconds === null) throw error;
      console.error(`Round failed, trying again: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (seconds === null) return;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const bondId = args[0] ?? "";
  switch (command) {
    case "address": {
      const { wallet, provider } = await createWalletFromEnv(requireEnv());
      const address = await wallet.getChangeAddress();
      const utxos = await provider.fetchAddressUTxOs(address);
      const ada = utxos.reduce((sum, u) => sum + Number(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0);
      console.log(`${address}\n  ${ada / 1e6} ada in ${utxos.length} UTxOs`);
      return;
    }
    case "settings-init":
      return settingsInit(Number(args[0] ?? 100), Number(args[1] ?? 120));
    case "pause":
    case "unpause":
      return setPaused(command === "pause");
    case "list": {
      const { bonds, provider } = await connect();
      const now = await chainTime(provider);
      const all = await bonds.list();
      console.log(all.length === 0 ? "No live bonds." : all.map((b) => describe(b, now)).join("\n"));
      return;
    }
    case "open": {
      const [worker, amount, period, grace, covered, token] = args;
      if (covered === undefined) throw new Error(USAGE);
      const c = await connect();
      const terms: BondTerms = {
        worker: worker!,
        payUnit: token ?? "lovelace",
        // Ada is given in ada. A token (policy id + hex name) in its smallest unit.
        salary: token ? BigInt(amount!) : BigInt(Math.round(Number(amount) * 1e6)),
        period: Number(period) * 1000,
        grace: Number(grace) * 1000,
        firstPayday: (await chainTime(c.provider)) + Number(period) * 1000,
        covered: Number(covered),
      };
      const { built, bondId: id } = await c.bonds.open(terms);
      return send(c, `Opened bond ${id}.`, built);
    }
    case "pay": {
      const c = await connect();
      const chosen = await Promise.all(args.map((id) => c.bonds.find(id)));
      return send(c, `Paid ${chosen.length} salaries.`, await c.bonds.pay(chosen));
    }
    case "claim": {
      const c = await connect();
      const chosen = await Promise.all(args.map((id) => c.bonds.find(id)));
      return send(c, `Paid ${chosen.length} missed paydays from the reserves.`, await c.bonds.claim(chosen));
    }
    case "keeper":
      return keep(await connect(), args[0] === undefined ? null : Number(args[0]));
    case "notice": {
      const c = await connect();
      return send(c, "Notice given.", await c.bonds.giveNotice(await c.bonds.find(bondId)));
    }
    case "close": {
      const c = await connect();
      return send(c, "Bond closed, reserve returned.", await c.bonds.close(await c.bonds.find(bondId)));
    }
    default:
      console.log(USAGE);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
