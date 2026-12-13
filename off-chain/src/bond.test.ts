import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  bondDatum,
  bondScript,
  type BondState,
  bondStatus,
  type BondTerms,
  checkTerms,
  decodeBond,
  noticeUntil,
  openingFee,
} from "./bond.js";
import { hasBundledBlueprint } from "./chain.js";

const WORKER =
  "addr_test1qzysmcq423wumpwmpuvkwx0ffaq5qmx4euwkhdcawm9ldr2ss7pfmpyqgnve8cjj6603latcptg2y0lcyh70ta3rt33sqv0qwd";
const DAY = 86_400_000;

const STATE: BondState = {
  bondId: "ab".repeat(32),
  employer: { kind: "key", hash: "e0".repeat(28) },
  worker: WORKER,
  payUnit: "lovelace",
  salary: 100_000_000n,
  period: 30 * DAY,
  grace: 3 * DAY,
  nextPayday: 1_800_000_000_000,
  covered: 2,
  lastPayday: null,
};

const TERMS: BondTerms = { ...STATE, firstPayday: STATE.nextPayday };
const PARAMS = { paused: false, feeBps: 100, treasury: WORKER, minPeriod: 120_000 };
const NOW = STATE.nextPayday - DAY;

describe("bond datum", () => {
  it.each([
    ["an ada bond", STATE],
    ["a token bond", { ...STATE, payUnit: "cc".repeat(28) + "5553444d" }],
    ["a bond under notice", { ...STATE, lastPayday: noticeUntil(STATE) }],
    ["a script employer", { ...STATE, employer: { kind: "script", hash: "d0".repeat(28) } }],
  ] as [string, BondState][])("round-trips %s", (_, state) => {
    expect(decodeBond(serializeData(bondDatum(state), "Mesh"), 0)).toEqual(state);
  });

  it("refuses a datum that is not a bond", () => {
    expect(() => decodeBond(serializeData("00", "Mesh"), 0)).toThrow();
  });
});

describe("bond status", () => {
  it("is missed only after the grace period, to the millisecond", () => {
    const end = STATE.nextPayday + STATE.grace;
    expect(bondStatus(STATE, STATE.nextPayday - 1)).toBe("active");
    expect(bondStatus(STATE, STATE.nextPayday)).toBe("due");
    expect(bondStatus(STATE, end)).toBe("due");
    expect(bondStatus(STATE, end + 1)).toBe("missed");
  });

  it("is closable only once the last protected payday is settled", () => {
    const last = noticeUntil(STATE);
    expect(bondStatus({ ...STATE, lastPayday: last, nextPayday: last }, NOW)).toBe("active");
    expect(bondStatus({ ...STATE, lastPayday: last, nextPayday: last + STATE.period }, NOW)).toBe("closable");
  });
});

describe("opening terms", () => {
  it("accepts good terms", () => {
    expect(() => checkTerms(TERMS, PARAMS, NOW)).not.toThrow();
  });

  it.each([
    ["while paused", TERMS, { ...PARAMS, paused: true }, /paused/],
    ["a zero salary", { ...TERMS, salary: 0n }, PARAMS, /above zero/],
    ["25 paydays", { ...TERMS, covered: 25 }, PARAMS, /between 1 and 24/],
    ["a long grace period", { ...TERMS, grace: TERMS.period + 1 }, PARAMS, /grace/],
    ["a short period", { ...TERMS, period: 1000, grace: 0 }, PARAMS, /apart/],
    ["a past payday", { ...TERMS, firstPayday: NOW }, PARAMS, /first payday/],
  ] as const)("refuses %s", (_, terms, params, reason) => {
    expect(() => checkTerms(terms, params, NOW)).toThrow(reason);
  });

  it("rounds the fee up, as the validator does", () => {
    expect(openingFee(100_000_000n, 2, 100)).toBe(2_000_000n);
    expect(openingFee(1n, 1, 1)).toBe(1n);
    expect(openingFee(1n, 1, 0)).toBe(0n);
  });
});

(hasBundledBlueprint() ? it : it.skip)("ties the script to one Settings instance", () => {
  const at = (policyId: string) => bondScript({ policyId, tokenName: "73657474696e6773", address: "" });
  expect(at("11".repeat(28))).not.toBe(at("22".repeat(28)));
});
