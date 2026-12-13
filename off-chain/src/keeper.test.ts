import { describe, expect, it, vi } from "vitest";

import type { Bond } from "./bond.js";
import { CLAIMS_PER_TX, missedBonds, sweep } from "./keeper.js";

const NOW = 1_800_000_000_000;

const bond = (bondId: string, overdueMs: number, over: Partial<Bond["state"]> = {}): Bond => ({
  state: {
    bondId,
    employer: { kind: "key", hash: "e0".repeat(28) },
    worker: "addr_test1",
    payUnit: "lovelace",
    salary: 5_000_000n,
    period: 100_000,
    grace: 10_000,
    nextPayday: NOW - 10_000 - overdueMs,
    covered: 2,
    lastPayday: null,
    ...over,
  },
  utxo: {} as Bond["utxo"],
});

const ids = (bonds: Bond[]) => bonds.map((b) => b.state.bondId);

describe("missedBonds", () => {
  it("takes only bonds past their grace period, the longest overdue first", () => {
    const list = [bond("fresh", 1), bond("not yet", 0), bond("old", 9_000), bond("future", -50_000)];
    expect(ids(missedBonds(list, NOW))).toEqual(["old", "fresh"]);
  });

  it("leaves a bond whose notice has run out to its employer", () => {
    const ended = bond("ended", 5_000, { lastPayday: NOW - 1_000_000 });
    expect(missedBonds([ended], NOW)).toEqual([]);
  });
});

describe("sweep", () => {
  const market = (bonds: Bond[], broken: string[] = []) => ({
    list: async () => bonds,
    claim: vi.fn(async (batch: Bond[]) => {
      if (batch.some((b) => broken.includes(b.state.bondId))) throw new Error("refused");
      return ids(batch) as never;
    }),
  });

  it("claims in batches", async () => {
    const all = Array.from({ length: CLAIMS_PER_TX + 2 }, (_, i) => bond(`b${i}`, 100 - i));
    const m = market(all);
    const { claimed, failed } = await sweep(m, NOW, async () => {});
    expect(claimed).toHaveLength(CLAIMS_PER_TX + 2);
    expect(failed).toEqual([]);
    expect(m.claim).toHaveBeenCalledTimes(2);
  });

  it("does not let one bad bond hold back the others", async () => {
    const m = market([bond("good", 3), bond("bad", 2), bond("also good", 1)], ["bad"]);
    const { claimed, failed } = await sweep(m, NOW, async () => {});
    expect(claimed).toEqual(["good", "also good"]);
    expect(failed).toEqual([{ bondId: "bad", reason: "Error: refused" }]);
  });

  it("counts a claim the network refused as failed", async () => {
    const { claimed, failed } = await sweep(market([bond("only", 1)]), NOW, async () => {
      throw new Error("all inputs are spent");
    });
    expect(claimed).toEqual([]);
    expect(failed).toHaveLength(1);
  });

  it("sends nothing when every salary is on time", async () => {
    const m = market([bond("on time", -1)]);
    await sweep(m, NOW, async () => {});
    expect(m.claim).not.toHaveBeenCalled();
  });
});
