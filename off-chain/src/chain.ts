import type { IFetcher, ISubmitter, UTxO } from "@meshsdk/core";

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
  try {
    const block = await fetcher.get("blocks/latest");
    if (Number(block?.time) > 0) return Number(block.time) * 1000;
  } catch {
    // Koios has no Blockfrost-style route; it serves the same fact as `tip`.
  }
  const tip = await fetcher.get("tip");
  const time = Number((Array.isArray(tip) ? tip[0] : tip)?.block_time);
  if (!(time > 0)) throw new Error("The provider returned no latest block time");
  return time * 1000;
}

/** Amount of `unit` in a UTxO. */
export function quantityIn(utxo: UTxO, unit: string): bigint {
  const entry = utxo.output.amount.find((a) => a.unit === unit);
  return entry === undefined ? 0n : BigInt(entry.quantity);
}
