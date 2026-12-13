import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, type NetworkInput, YaciProvider } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { bondStatus, type BondTerms, claimableFrom, PaydayBonds } from "./bond.js";
import { chainTime, hasBundledBlueprint } from "./chain.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

// The whole life of a bond on a real local node (Yaci DevKit): paid on time,
// missed, claimed by a stranger, ended by notice. Needs INDEXER_URL, which
// `just test` sets, and a bundled blueprint; otherwise it skips.

for (const path of ["../.env", ".env.local"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const required = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";
const canRun = indexerUrl !== "" && hasBundledBlueprint();

if (required && indexerUrl !== "" && !hasBundledBlueprint()) {
  it("needs a bundled blueprint when the devnet is required", () => {
    throw new Error("Build the on-chain component first.");
  });
}

(canRun ? describe : describe.skip)("payday bonds on a Yaci devnet", () => {
  const provider = new YaciProvider(indexerUrl || "http://localhost", adminUrl);
  let network: NetworkInput;
  let employer: Awaited<ReturnType<typeof actor>>;
  let worker: Awaited<ReturnType<typeof actor>>;
  let stranger: Awaited<ReturnType<typeof actor>>;

  async function wallet() {
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const w = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await w.init();
    const address = await w.getChangeAddress();
    for (const ada of ["20", "5000"]) await provider.addressTopup(address, ada);
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length < 2; i++) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { wallet: w, address };
  }

  async function actor(deployment: Parameters<typeof makeSettings>[1]) {
    const who = await wallet();
    const settings = makeSettings(who.wallet, deployment);
    return { ...who, settings, bonds: new PaydayBonds({ provider, network, wallet: who.wallet, settings }) };
  }

  function makeSettings(w: MeshWallet, deployment: ConstructorParameters<typeof ProtocolSettings>[0]["deployment"]) {
    return new ProtocolSettings({ provider, wallet: w, network, deployment });
  }

  async function send(built: BuiltTx) {
    await built.sign();
    await built.submit().catch((error: unknown) => {
      // Mesh keeps the ledger's own reason in `cause`; without it a refusal says nothing.
      throw new Error(`${String(error)}\n${String((error as { cause?: unknown }).cause)}`);
    });
    await waitForTx(provider, built.txHash);
    return built.txHash;
  }

  const paidTo = async (address: string, txHash: string) =>
    (await provider.fetchUTxOs(txHash))
      .filter((u) => u.output.address === address)
      .reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity), 0n);

  const terms = async (over: Partial<BondTerms> = {}): Promise<BondTerms> => ({
    worker: worker.address,
    payUnit: "lovelace",
    salary: 100_000_000n,
    period: 35_000,
    grace: 5_000,
    firstPayday: (await chainTime(provider)) + 35_000,
    covered: 1,
    ...over,
  });

  beforeAll(async () => {
    network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: [] },
      provider,
    );
    const admin = await wallet();
    const launch = await launchSettings({
      provider,
      wallet: admin.wallet,
      network,
      params: { paused: false, feeBps: 100, treasury: admin.address, minPeriod: 10_000 },
    });
    await send(launch.built);
    employer = await actor(launch.deployment);
    worker = await actor(launch.deployment);
    stranger = await actor(launch.deployment);
    Object.assign(employer, { admin: makeSettings(admin.wallet, launch.deployment) });
  }, 240_000);

  it("pays on time, then pays the worker from the reserve when the employer stops", async () => {
    const { built, bondId } = await employer.bonds.open(await terms());
    await send(built);

    // On time: the reserve is untouched and the bond moves one payday on.
    const before = await employer.bonds.find(bondId);
    const payHash = await send(await employer.bonds.pay([before]));
    expect(await paidTo(worker.address, payHash)).toBe(100_000_000n);
    const paid = await employer.bonds.find(bondId);
    expect(paid.state.nextPayday).toBe(before.state.nextPayday + before.state.period);
    expect(paid.state.covered).toBe(1);

    // Nobody can touch the reserve early.
    await expect(stranger.bonds.claim(paid)).rejects.toThrow("not missed yet");

    // The employer stops paying. A stranger triggers the payout; the worker gets
    // the salary and the deposit, and the bond is gone.
    await waitUntil(provider, claimableFrom(paid.state) + 2_000);
    expect(bondStatus(paid.state, await chainTime(provider))).toBe("missed");
    const claimHash = await send(await stranger.bonds.claim(paid));
    expect(await paidTo(worker.address, claimHash)).toBe(103_000_000n);
    expect((await employer.bonds.list()).some((b) => b.state.bondId === bondId)).toBe(false);
  }, 400_000);

  it("runs batch payroll, keeps a notice honest and returns the reserve", async () => {
    const opened: string[] = [];
    for (const address of [worker.address, stranger.address]) {
      const { built, bondId } = await employer.bonds.open(await terms({ worker: address, period: 600_000, firstPayday: (await chainTime(provider)) + 600_000 }));
      await send(built);
      opened.push(bondId);
    }
    const both = () => Promise.all(opened.map((id) => employer.bonds.find(id)));

    const hash = await send(await employer.bonds.pay(await both()));
    expect(await paidTo(worker.address, hash)).toBe(100_000_000n);
    expect(await paidTo(stranger.address, hash)).toBe(100_000_000n);

    const [bond] = await both();
    await expect(employer.bonds.close(bond!)).rejects.toThrow("stays locked");
    // Not just a client check: the script itself refuses someone else's notice.
    await expect(stranger.bonds.giveNotice(bond!).then(send)).rejects.toThrow();

    await send(await employer.bonds.giveNotice(bond!));
    for (let i = 0; i < 2; i++) {
      const open = await employer.bonds.find(opened[0]!);
      await expect(employer.bonds.close(open)).rejects.toThrow("stays locked");
      await send(await employer.bonds.pay([open]));
    }
    const closeHash = await send(await employer.bonds.close(await employer.bonds.find(opened[0]!)));
    expect(closeHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await employer.bonds.list()).some((b) => b.state.bondId === opened[0])).toBe(false);
  }, 400_000);

  it("pays several missed paydays one by one", async () => {
    const { built, bondId } = await employer.bonds.open(
      await terms({ covered: 2, grace: 0 }),
    );
    await send(built);
    for (const left of [1, 0]) {
      const bond = await stranger.bonds.find(bondId);
      await waitUntil(provider, claimableFrom(bond.state) + 2_000);
      await send(await stranger.bonds.claim(bond));
      if (left > 0) expect((await stranger.bonds.find(bondId)).state.covered).toBe(left);
    }
    await expect(stranger.bonds.find(bondId)).rejects.toThrow("No live bond");
  }, 400_000);
});
