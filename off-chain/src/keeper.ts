import type { BuiltTx } from "@meshsdk/core";

import { type Bond, bondStatus, type PaydayBonds } from "./bond.js";

// The contract cannot start a transaction, so someone has to send a claim. The
// keeper is that someone: it looks for missed paydays and claims them. It needs
// no permission and is trusted with nothing, because a claim can only pay the
// worker. Anyone can run one, and two keepers racing cost each other nothing.

/** Claims per transaction. 16 fitted when measured; the rest is room for long token names. */
export const CLAIMS_PER_TX = 10;

export type Sweep = { claimed: string[]; failed: { bondId: string; reason: string }[] };

/** Missed bonds, the longest overdue first. */
export function missedBonds(bonds: readonly Bond[], now: number): Bond[] {
  return bonds
    .filter((b) => bondStatus(b.state, now) === "missed")
    .sort((a, b) => a.state.nextPayday + a.state.grace - (b.state.nextPayday + b.state.grace));
}

/**
 * Claim one missed payday of every bond that has one. A batch that fails is
 * retried one bond at a time, so a bond that someone else just claimed, or that
 * cannot be paid, never holds the others back.
 */
export async function sweep(
  bonds: Pick<PaydayBonds, "list" | "claim">,
  now: number,
  send: (built: BuiltTx) => Promise<unknown>,
): Promise<Sweep> {
  const missed = missedBonds(await bonds.list(), now);
  const result: Sweep = { claimed: [], failed: [] };
  for (let i = 0; i < missed.length; i += CLAIMS_PER_TX) {
    const batch = missed.slice(i, i + CLAIMS_PER_TX);
    try {
      await send(await bonds.claim(batch));
      result.claimed.push(...batch.map((b) => b.state.bondId));
    } catch (error) {
      if (batch.length === 1) {
        result.failed.push({ bondId: batch[0]!.state.bondId, reason: String(error) });
        continue;
      }
      for (const bond of batch) {
        try {
          await send(await bonds.claim([bond]));
          result.claimed.push(bond.state.bondId);
        } catch (reason) {
          result.failed.push({ bondId: bond.state.bondId, reason: String(reason) });
        }
      }
    }
  }
  return result;
}
