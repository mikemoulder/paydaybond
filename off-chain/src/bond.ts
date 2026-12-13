import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  mint,
  networkConfig,
  type NetworkInput,
  output,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import {
  addressToData,
  authorizationParts,
  type Credential,
  credentialToData,
  nftNameFromRef,
  option,
} from "@contracts-library/meshjs";

import { bondCode, type ChainAccess, chainTime, LANGUAGE_VERSION, quantityIn } from "./chain.js";
import type { ProtocolParams, ProtocolSettings, SettingsRef } from "./settings.js";

// Transaction builders for the payday bond (see ../../spec/paydaybond.md).
// Each returns a built, UNSIGNED transaction: `await built.sign()`, then
// `await built.submit()`. No Node-only dependencies.

/** Ada that travels with the reserve: the ledger's minimum for the bond UTxO, with room. */
export const BOND_DEPOSIT = 3_000_000n;
/** Smallest ada salary the builders accept, so every payout clears the ledger minimum. */
export const MIN_ADA_SALARY = 2_000_000n;
/**
 * How long a built opening stays valid. The ledger refuses a script transaction
 * whose end it cannot place on the clock yet, which on a devnet is minutes away.
 */
const OPEN_TTL_MS = 3 * 60_000;

/** Mirrors `BondDatum` on chain. Times are POSIX ms. */
export type BondState = {
  bondId: string;
  employer: Credential;
  /** Bech32 address every salary goes to. */
  worker: string;
  /** "lovelace", or policy id + hex asset name. */
  payUnit: string;
  salary: bigint;
  period: number;
  grace: number;
  nextPayday: number;
  covered: number;
  lastPayday: number | null;
};

export type Bond = { state: BondState; utxo: UTxO };

/** What an employer chooses when opening a bond. */
export type BondTerms = {
  worker: string;
  payUnit: string;
  salary: bigint;
  period: number;
  grace: number;
  firstPayday: number;
  covered: number;
};

/** Where a bond stands at `now`. Every label is derived from chain data. */
export type BondStatus = "active" | "due" | "missed" | "closable";

const splitUnit = (unit: string): [string, string] =>
  unit === "lovelace" ? ["", ""] : [unit.slice(0, 56), unit.slice(56)];

export function bondDatum(s: BondState): Data {
  const [policy, name] = splitUnit(s.payUnit);
  return mConStr0([
    s.bondId,
    credentialToData(s.employer),
    addressToData(s.worker),
    policy,
    name,
    s.salary,
    s.period,
    s.grace,
    s.nextPayday,
    s.covered,
    option(s.lastPayday, (v) => v),
  ]);
}

type Json = { constructor?: number | bigint; fields?: Json[]; int?: number | bigint; bytes?: string };

const index = (v: Json | undefined) =>
  typeof v?.constructor === "number" || typeof v?.constructor === "bigint"
    ? Number(v.constructor)
    : null;

/** Decode a bond's inline datum. Throws on anything that is not one. */
export function decodeBond(cbor: string, networkId: 0 | 1): BondState {
  const f = deserializeDatum<Json>(cbor).fields ?? [];
  const bytes = (i: number) => {
    const value = f[i]?.bytes;
    if (value === undefined) throw new Error("Not a bond datum");
    return value;
  };
  const int = (v: Json | undefined) => {
    if (v?.int === undefined) throw new Error("Not a bond datum");
    return BigInt(v.int);
  };
  const employerHash = f[1]?.fields?.[0]?.bytes;
  if (f.length !== 11 || employerHash === undefined) throw new Error("Not a bond datum");
  return {
    bondId: bytes(0),
    employer: { kind: index(f[1]) === 0 ? "key" : "script", hash: employerHash } as Credential,
    worker: serializeAddressObj(f[2] as never, networkId),
    payUnit: bytes(3) === "" ? "lovelace" : bytes(3) + bytes(4),
    salary: int(f[5]),
    period: Number(int(f[6])),
    grace: Number(int(f[7])),
    nextPayday: Number(int(f[8])),
    covered: Number(int(f[9])),
    lastPayday: index(f[10]) === 0 ? Number(int(f[10]!.fields![0])) : null,
  };
}

/** The opening fee, rounded up as on chain. */
export const openingFee = (salary: bigint, covered: number, feeBps: number): bigint =>
  (salary * BigInt(covered) * BigInt(feeBps) + 9_999n) / 10_000n;

/** The last protected payday if notice is given now. */
export const noticeUntil = (s: BondState): number => s.nextPayday + s.covered * s.period;

export const noticeIsOver = (s: BondState): boolean =>
  s.lastPayday !== null && s.nextPayday > s.lastPayday;

/** When the reserve opens to the worker if the next payday is not paid. */
export const claimableFrom = (s: BondState): number => s.nextPayday + s.grace;

export function bondStatus(s: BondState, now: number): BondStatus {
  if (noticeIsOver(s)) return "closable";
  if (now > claimableFrom(s)) return "missed";
  return now >= s.nextPayday ? "due" : "active";
}

/** Reject terms the validator would refuse, with a reason a person can act on. */
export function checkTerms(t: BondTerms, params: ProtocolParams, now: number): void {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  if (params.paused) fail("New bonds are paused right now. Existing bonds still work.");
  if (t.salary <= 0n) fail("The salary must be above zero.");
  if (t.payUnit === "lovelace" && t.salary < MIN_ADA_SALARY) fail("An ada salary must be at least 2 ada.");
  if (!Number.isInteger(t.covered) || t.covered < 1 || t.covered > 24)
    fail("A bond covers between 1 and 24 paydays.");
  if (t.period < params.minPeriod)
    fail(`Paydays must be at least ${Math.round(params.minPeriod / 1000)} seconds apart.`);
  if (t.grace < 0 || t.grace > t.period) fail("The grace period cannot be longer than the pay period.");
  if (t.firstPayday <= now + 20_000) fail("The first payday is too close. Leave at least 20 seconds.");
  if (!deserializeAddress(t.worker).pubKeyHash) fail("The worker needs a normal wallet address.");
}

export type PaydayBondsInput = {
  provider: ChainAccess;
  network: NetworkInput;
  /** Pays fees, gets the change and signs. Leave it out to only read. */
  wallet?: TxWallet;
  settings: ProtocolSettings;
};

export class PaydayBonds {
  readonly policyId: string;
  readonly address: string;
  private readonly provider: ChainAccess;
  private readonly connected: TxWallet | undefined;
  private readonly settings: ProtocolSettings;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly script: { code: string; version: typeof LANGUAGE_VERSION };

  constructor(input: PaydayBondsInput) {
    this.provider = input.provider;
    this.connected = input.wallet;
    this.settings = input.settings;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.script = { code: bondScript(input.settings.ref), version: LANGUAGE_VERSION };
    this.policyId = resolveScriptHash(this.script.code, LANGUAGE_VERSION);
    this.address = this.builder.scriptAddress(this.script);
  }

  private get wallet(): TxWallet {
    if (this.connected === undefined) throw new Error("Connect a wallet first.");
    return this.connected;
  }

  /** The connected wallet's address, in bech32. Its key is the employer key of bonds it opens. */
  async account(): Promise<{ address: string }> {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    return { address: changeAddress };
  }

  /**
   * Whether the wallet already lists an output of `txHash`. A transaction can be
   * on chain before the wallet's coin list catches up, and one built in between
   * spends coins that are gone.
   */
  async walletHas(txHash: string): Promise<boolean> {
    const { utxos } = await this.builder.readPayer(this.wallet);
    return utxos.some((u) => u.txHash === txHash);
  }

  /** Every token the connected wallet holds, with ada left out, as unit to amount. */
  async tokens(): Promise<Map<string, bigint>> {
    const { utxos } = await this.builder.readPayer(this.wallet);
    const held = new Map<string, bigint>();
    for (const utxo of utxos) {
      for (const [unit, amount] of Object.entries(utxo.value)) {
        if (unit !== "lovelace") held.set(unit, (held.get(unit) ?? 0n) + BigInt(amount as bigint));
      }
    }
    return held;
  }

  /** Every live bond. UTxOs without the state token are not bonds and are skipped. */
  async list(): Promise<Bond[]> {
    const utxos = await this.provider.fetchAddressUTxOs(this.address);
    return utxos.flatMap((utxo) => {
      if (utxo.output.plutusData === undefined) return [];
      try {
        const state = decodeBond(utxo.output.plutusData, this.networkId);
        return quantityIn(utxo, this.policyId + state.bondId) === 1n ? [{ state, utxo }] : [];
      } catch {
        return [];
      }
    });
  }

  async find(bondId: string): Promise<Bond> {
    const bond = (await this.list()).find((b) => b.state.bondId === bondId);
    if (bond === undefined) throw new Error(`No live bond ${bondId}`);
    return bond;
  }

  /** Open a bond: lock the reserve, mint its state token and pay the opening fee. */
  async open(terms: BondTerms): Promise<{ built: BuiltTx; bondId: string }> {
    const now = await chainTime(this.provider);
    const { utxo: settingsUtxo, state: settings } = await this.settings.fetch();
    checkTerms(terms, settings.params, now);

    const { utxos, changeAddress } = await this.builder.readPayer(this.wallet);
    const seed = utxos[0];
    if (seed === undefined) throw new Error("This wallet is empty. Add test ada first.");
    const { pubKeyHash } = deserializeAddress(changeAddress);
    const bondId = nftNameFromRef({ txHash: seed.txHash, outputIndex: seed.outputIndex });
    const state: BondState = {
      bondId,
      employer: { kind: "key", hash: pubKeyHash },
      worker: terms.worker,
      payUnit: terms.payUnit,
      salary: terms.salary,
      period: terms.period,
      grace: terms.grace,
      nextPayday: terms.firstPayday,
      covered: terms.covered,
      lastPayday: null,
    };
    const fee = openingFee(terms.salary, terms.covered, settings.params.feeBps);

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: toMeshUtxo(seed), label: "seed" }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        mint.plutus({
          script: this.script,
          redeemer: {
            data: (tx) =>
              mConStr0([
                mConStr0([seed.txHash, seed.outputIndex]),
                tx.output("bond"),
                tx.output("fee"),
              ]),
          },
          assets: { [bondId]: 1n },
        }),
        output({
          label: "bond",
          address: this.address,
          value: this.reserveValue(state),
          datum: { type: "inline", data: bondDatum(state) },
        }),
        output({
          label: "fee",
          address: settings.params.treasury,
          value: payment(terms.payUnit, fee),
          datum: { type: "inline", data: bondId },
        }),
        validity({ until: Math.min(now + OPEN_TTL_MS, terms.firstPayday - 1_000) }),
      ],
      { payer: this.wallet },
    );
    return { built, bondId };
  }

  /**
   * Pay the next payday of one or more bonds in one transaction. Each salary is
   * tagged with the bond it settles, so a batch can never pay one worker and
   * settle two.
   */
  async pay(bonds: Bond[]): Promise<BuiltTx> {
    if (bonds.length === 0) throw new Error("Choose at least one bond to pay.");
    const parts = bonds.flatMap(({ state, utxo }, i) => {
      if (noticeIsOver(state)) throw new Error("This bond has ended. Close it instead.");
      return [
        this.spendBond(utxo, (tx) => mConStr0([tx.output(`bond${i}`), tx.output(`worker${i}`)])),
        this.continuing(`bond${i}`, { ...state, nextPayday: state.nextPayday + state.period }, utxo.output.amount),
        output({
          label: `worker${i}`,
          address: state.worker,
          value: payment(state.payUnit, state.salary),
          datum: { type: "inline", data: refData(utxo) },
        }),
      ];
    });
    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Pay the missed payday of one or more bonds out of their reserves. Anyone may
   * send this; the money can only go to the workers. The last covered payday of a
   * bond also ends it. Each payment is tagged like in `pay`, so claims batch too.
   */
  async claim(bonds: Bond[]): Promise<BuiltTx> {
    if (bonds.length === 0) throw new Error("Choose at least one bond to claim.");
    const now = await chainTime(this.provider);
    const parts = bonds.flatMap(({ state, utxo }, i) => {
      if (bondStatus(state, now) !== "missed") {
        throw new Error("This payday is not missed yet. The grace period has to run out first.");
      }
      const last = state.covered === 1;
      const [bond, worker] = [`bond${i}`, `worker${i}`];
      const token = this.policyId + state.bondId;
      const paid = last
        ? utxo.output.amount.filter((a) => a.unit !== token)
        : payment(state.payUnit, state.salary);
      return [
        // A last claim has no next bond, so the script ignores that index.
        this.spendBond(utxo, (tx) => mConStr1([tx.output(last ? worker : bond), tx.output(worker)])),
        last
          ? this.burn(state)
          : this.continuing(
              bond,
              { ...state, nextPayday: state.nextPayday + state.period, covered: state.covered - 1 },
              utxo.output.amount.map((a) =>
                a.unit === state.payUnit
                  ? { unit: a.unit, quantity: (BigInt(a.quantity) - state.salary).toString() }
                  : a,
              ),
            ),
        output({
          label: worker,
          address: state.worker,
          value: paid,
          datum: { type: "inline", data: refData(utxo) },
        }),
      ];
    });
    return this.builder.build([...parts, validity({ from: now })], { payer: this.wallet });
  }

  /** The employer announces the last protected payday. */
  async giveNotice({ state, utxo }: Bond): Promise<BuiltTx> {
    if (state.lastPayday !== null) throw new Error("Notice was already given on this bond.");
    return this.builder.build(
      [
        authorizationParts(state.employer, undefined),
        this.spendBond(utxo, (tx) => mConStr2([tx.output("bond")])),
        this.continuing("bond", { ...state, lastPayday: noticeUntil(state) }, utxo.output.amount),
      ],
      { payer: this.wallet },
    );
  }

  /** The employer takes the reserve back once every protected payday is settled. */
  async close({ state, utxo }: Bond): Promise<BuiltTx> {
    if (!noticeIsOver(state)) {
      throw new Error("The reserve stays locked until every payday in the notice is settled.");
    }
    return this.builder.build(
      [
        authorizationParts(state.employer, undefined),
        this.spendBond(utxo, () => mConStr3([])),
        this.burn(state),
      ],
      { payer: this.wallet },
    );
  }

  private reserveValue(s: BondState): Record<string, bigint> {
    const reserve = s.salary * BigInt(s.covered);
    const token = { [this.policyId + s.bondId]: 1n };
    return s.payUnit === "lovelace"
      ? { lovelace: BOND_DEPOSIT + reserve, ...token }
      : { lovelace: BOND_DEPOSIT, [s.payUnit]: reserve, ...token };
  }

  private spendBond(utxo: UTxO, data: (tx: { output(label: string): number }) => Data) {
    return spend.plutus({ utxo, script: this.script, redeemer: { data } });
  }

  private continuing(label: string, state: BondState, value: UTxO["output"]["amount"]) {
    return output({
      label,
      address: this.address,
      value,
      datum: { type: "inline", data: bondDatum(state) },
    });
  }

  private burn(state: BondState) {
    return mint.plutus({
      script: this.script,
      redeemer: { data: mConStr1([]) },
      assets: { [state.bondId]: -1n },
    });
  }
}

/** The bond script bound to one Settings instance. */
export function bondScript(settings: SettingsRef): string {
  return applyParamsToScript(bondCode(), [settings.policyId, settings.tokenName], "Mesh");
}

/** An `OutputReference` as Plutus data: the tag of a salary. */
function refData(utxo: UTxO): Data {
  return mConStr0([utxo.input.txHash, utxo.input.outputIndex]);
}

/**
 * A payment of `amount`. Token payments leave lovelace out, so the builder adds
 * the ledger minimum; an ada payment below that minimum is topped up to it.
 */
function payment(unit: string, amount: bigint): Record<string, bigint> {
  if (unit !== "lovelace") return amount === 0n ? {} : { [unit]: amount };
  const floor = 1_500_000n;
  return { lovelace: amount < floor ? floor : amount };
}
