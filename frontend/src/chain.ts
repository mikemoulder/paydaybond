import { BlockfrostProvider, deserializeAddress, KoiosProvider, type NetworkInput, type TxWallet, YaciProvider } from "@meshsdk/core";
import {
  type Bond,
  type BondState,
  type ChainAccess,
  chainTime,
  devnetNetwork,
  PaydayBonds,
  type ProtocolParams,
  ProtocolSettings,
  type SettingsDeployment,
} from "paydaybond-off-chain";

const env = import.meta.env;
const blockfrostKey = (env.VITE_BLOCKFROST_PROJECT_ID ?? "").trim();
/** Set only to develop against a local Yaci devnet instead of preprod. */
const devnetUrl = (env.VITE_DEVNET_URL ?? "").trim();

export const provider: ChainAccess = devnetUrl
  ? new YaciProvider(devnetUrl)
  : blockfrostKey
    ? new BlockfrostProvider(blockfrostKey)
    : new KoiosProvider(`${location.origin}/koios/api/v1`);

const network: NetworkInput = devnetUrl ? await devnetNetwork(provider) : "preprod";

export const explorerTx = (hash: string) => `https://preprod.cardanoscan.io/transaction/${hash}`;

// Absent until the protocol is launched; a glob import tolerates that.
const files = import.meta.glob<SettingsDeployment>("../../deployments/*.json", {
  eager: true,
  import: "default",
});
export const deployment = files[`../../deployments/${devnetUrl ? "devnet" : "preprod"}.json`] ?? null;

/** The protocol as one wallet sees it. Without a wallet it can only read. */
export function protocol(wallet?: TxWallet): PaydayBonds {
  if (deployment === null) throw new Error("PaydayBond is not deployed on preprod yet.");
  const shared = { provider, network, wallet };
  return new PaydayBonds({ ...shared, settings: new ProtocolSettings({ ...shared, deployment }) });
}

export type Snapshot = { bonds: Bond[]; params: ProtocolParams; skew: number };

/** Everything the page shows. `skew` turns the local clock into chain time. */
export async function readChain(): Promise<Snapshot> {
  if (deployment === null) throw new Error("PaydayBond is not deployed on preprod yet.");
  const settings = new ProtocolSettings({ provider, network, deployment });
  const [bonds, { params }, time] = await Promise.all([
    protocol().list(),
    settings.read(),
    chainTime(provider),
  ]);
  bonds.sort((a, b) => a.state.nextPayday - b.state.nextPayday);
  return { bonds, params, skew: time - Date.now() };
}

type InjectedWallet = { name: string; icon: string; enable(): Promise<TxWallet & { getNetworkId(): Promise<number> }> };

export function installedWallets(): { id: string; name: string; icon: string }[] {
  const injected = (window as { cardano?: Record<string, InjectedWallet> }).cardano ?? {};
  return Object.entries(injected)
    .filter(([, w]) => typeof w?.enable === "function" && typeof w.name === "string")
    .map(([id, w]) => ({ id, name: w.name, icon: w.icon }));
}

export type Session = { wallet: TxWallet; tokens: Map<string, bigint>; address: string; keyHash: string; name: string };

export async function connectWallet(id: string): Promise<Session> {
  const injected = (window as { cardano?: Record<string, InjectedWallet> }).cardano?.[id];
  if (!injected) throw new Error("That wallet is no longer available. Reload the page.");
  const wallet = await injected.enable();
  if ((await wallet.getNetworkId()) !== 0) {
    throw new Error(`Switch ${injected.name} to the preprod testnet, then connect again.`);
  }
  const bonds = protocol(wallet);
  const [{ address }, tokens] = await Promise.all([bonds.account(), bonds.tokens()]);
  return { wallet, tokens, address, keyHash: deserializeAddress(address).pubKeyHash, name: injected.name };
}

export const isEmployer = (s: BondState, who: Session | null) => who?.keyHash === s.employer.hash;
export const isWorker = (s: BondState, who: Session | null) =>
  who !== null && deserializeAddress(s.worker).pubKeyHash === who.keyHash;

/**
 * Wait until the wallet holds the transaction's change. Waiting for the
 * transaction alone is not enough: the next one would reuse spent coins.
 */
export async function waitForTx(hash: string, bonds: PaydayBonds): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    // Providers answer 404 for a transaction they have not indexed yet.
    const outputs = await provider.fetchUTxOs(hash).catch(() => []);
    if (outputs.length > 0 && (await bonds.walletHas(hash))) return;
    await new Promise((resolve) => setTimeout(resolve, 4_000));
  }
  throw new Error("The transaction was sent but has not confirmed after 5 minutes. Check it on the explorer.");
}

/** The line a person can act on, out of whatever was thrown. */
export function explain(error: unknown): string {
  const e = error as { message?: string; info?: string };
  const text = e?.info ?? e?.message ?? String(error);
  if (/ERR_NETWORK|network error|failed to fetch/i.test(text)) {
    return "The Cardano data provider did not answer. Check your connection and try again.";
  }
  if (/declin|reject|cancel/i.test(text)) return "You cancelled the signature. Nothing was sent.";
  if (/insufficient|not enough/i.test(text)) {
    return "This wallet does not hold enough test ada for that. Get more from the Cardano testnet faucet.";
  }
  if (/ledger refused|unknown.*input|already.*spent/i.test(text)) {
    console.error(error);
    return "The network refused this transaction and nothing was charged. The bond or your wallet changed a moment ago. Wait a few seconds and try again.";
  }
  return text.length > 260 ? `${text.slice(0, 260)}...` : text;
}
