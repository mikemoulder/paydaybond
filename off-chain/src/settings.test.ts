import { mConStr0, serializeData } from "@meshsdk/core";
import { settingsDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  decodeSettings,
  protocolSettingsData,
  type SettingsDeployment,
  settingsRefFor,
  type ProtocolParams,
} from "./settings.js";

// Offline: Settings script derivation and datum encoding are pure.
const DEPLOYMENT: SettingsDeployment = {
  seedUtxo: {
    txHash: "0000000000000000000000000000000000000000000000000000000000000000",
    outputIndex: 0,
  },
  authKeyHash: "00000000000000000000000000000000000000000000000000000000",
  applyDelay: 0,
};

describe("ProtocolSettings off-chain", () => {
  it("derives the settings NFT and address from a deployment", () => {
    const ref = settingsRefFor(DEPLOYMENT, 0);
    expect(ref.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(ref.tokenName).toBe("73657474696e6773"); // "settings"
    expect(ref.address.startsWith("addr_test")).toBe(true);
  });

  it("binds the instance to its seed UTxO", () => {
    const other = { ...DEPLOYMENT, seedUtxo: { ...DEPLOYMENT.seedUtxo, outputIndex: 1 } };
    expect(settingsRefFor(other, 0).policyId).not.toBe(
      settingsRefFor(DEPLOYMENT, 0).policyId,
    );
  });

  const params = (paused: boolean): ProtocolParams => ({
    paused,
    feeBps: 100,
    treasury:
      "addr_test1qzysmcq423wumpwmpuvkwx0ffaq5qmx4euwkhdcawm9ldr2ss7pfmpyqgnve8cjj6603latcptg2y0lcyh70ta3rt33sqv0qwd",
    minPeriod: 120_000,
  });

  it.each([true, false])("round-trips the parameters with paused = %s", (paused) => {
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(params(paused)),
        next: protocolSettingsData(params(!paused)),
        nextApply: 1_700_000_000_000,
      }),
      "Mesh",
    );
    expect(decodeSettings(cbor).state).toEqual({
      params: params(paused),
      pending: { params: params(!paused), applyAfter: 1_700_000_000_000 },
    });
  });

  it("refuses a value that is not a ProtocolSettings record", () => {
    const cbor = serializeData(
      settingsDatumToData({ current: mConStr0([mConStr0([])]), next: null, nextApply: null }),
      "Mesh",
    );
    expect(() => decodeSettings(cbor)).toThrow("not a ProtocolSettings record");
  });
});
