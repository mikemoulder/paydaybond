import {
  customNetwork,
  type IFetcher,
  type ISubmitter,
  KoiosProvider,
  type Network,
  type NetworkInput,
  type UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

// What every module here shares: the bundled blueprint and the chain's clock.
// No Node-only dependencies, so it is safe in a browser.

export const LANGUAGE_VERSION = "V3" as const;

/** Reads chain state and submits. Every Mesh provider is both. */
export type ChainAccess = IFetcher & ISubmitter;

/** The fields of the CIP-57 blueprint this library reads. */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** Compiled code of the validator whose title ends with `suffix`. */
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const found = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!found) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in blueprint. Available: ${known}`);
  }
  return found.compiledCode;
}

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function bondCode(): string {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint was bundled into this build. Run `just build` first.");
  }
  return findValidator(bundledBlueprint, "payday_bond.spend");
}

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against, as the
 * local clock can while the next block is pending.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  // Koios serves the tip under its own name; every other provider follows Blockfrost.
  const koios = fetcher instanceof KoiosProvider;
  const reply = await fetcher.get(koios ? "tip" : "blocks/latest");
  const time = Number(koios ? reply?.[0]?.block_time : reply?.time);
  if (!(time > 0)) throw new Error("The provider returned no latest block time");
  return time * 1000;
}

/**
 * A local devnet as a network. It restarts with a new genesis, so its clock is
 * read from it: slot and epoch length from the indexer's `/genesis` when it
 * serves one (else 1 s slots), and the start from the latest block.
 */
export async function devnetNetwork(provider: IFetcher): Promise<NetworkInput> {
  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * Koios for a public network. Without a token none may be passed at all, though
 * Mesh's types ask for one: Mesh turns an empty string into an `Authorization`
 * header, Koios refuses it, and Mesh reports that as an address with no UTxOs.
 */
export function koiosProvider(network: Network, token: string): KoiosProvider {
  const prefix = { mainnet: "api", preprod: "preprod", preview: "preview" } as const;
  const host = prefix[network as keyof typeof prefix];
  if (host === undefined) throw new Error(`Koios does not serve ${network}`);
  return new KoiosProvider(host, (token || undefined) as string);
}

/** Amount of `unit` in a UTxO. */
export function quantityIn(utxo: UTxO, unit: string): bigint {
  const entry = utxo.output.amount.find((a) => a.unit === unit);
  return entry === undefined ? 0n : BigInt(entry.quantity);
}
