import type { BuiltTx } from "@meshsdk/core";
import type { Bond, BondTerms } from "paydaybond-off-chain";
import { useCallback, useEffect, useRef, useState } from "react";

import { type BondAction, BondSlip } from "./BondSlip";
import {
  connectWallet,
  deployment,
  explain,
  explorerTx,
  installedWallets,
  isEmployer,
  isWorker,
  protocol,
  readChain,
  type Session,
  type Snapshot,
  waitForTx,
} from "./chain";
import { money, shortAddress } from "./format";
import { OpenBond } from "./OpenBond";
import { PaydayStrip } from "./PaydayStrip";

type View = "mine" | "all" | "open";
type Notice = { tone: "info" | "good" | "bad"; text: string; tx?: string };

const REFRESH_MS = 20_000;
const DONE: Record<BondAction, string> = {
  pay: "Salary paid.",
  claim: "The reserve paid the worker.",
  notice: "Notice given.",
  close: "Bond closed. The reserve is back in your wallet.",
};

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<View>("all");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [clock, setClock] = useState(Date.now());
  const [only, setOnly] = useState(sharedBond());
  const now = clock + (snapshot?.skew ?? 0);

  const refresh = useCallback(async () => {
    try {
      setSnapshot(await readChain());
      setReadError(null);
    } catch (e) {
      setReadError(explain(e));
    }
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 1_000);
    if (deployment === null) return () => clearInterval(tick);
    void refresh();
    const poll = setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [refresh]);

  useEffect(() => {
    const follow = () => setOnly(sharedBond());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  /** Build, sign, send and wait, with one status line the whole way. */
  async function run(done: string, build: () => Promise<BuiltTx>) {
    setBusy(true);
    try {
      setNotice({ tone: "info", text: "Preparing the transaction..." });
      const built = await build();
      setNotice({ tone: "info", text: "Check and sign it in your wallet." });
      await built.sign();
      await built.submit();
      setNotice({ tone: "info", text: "Sent. Waiting for a block, usually under a minute.", tx: built.txHash });
      await waitForTx(built.txHash, protocol(session!.wallet));
      await refresh();
      setNotice({ tone: "good", text: done, tx: built.txHash });
      return true;
    } catch (e) {
      setNotice({ tone: "bad", text: explain(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function act(bond: Bond, action: BondAction) {
    const bonds = protocol(session!.wallet);
    void run(DONE[action], () =>
      action === "pay" ? bonds.pay([bond])
        : action === "claim" ? bonds.claim([bond])
          : action === "notice" ? bonds.giveNotice(bond)
            : bonds.close(bond));
  }

  async function open(terms: BondTerms) {
    const ok = await run("Bond opened. The worker can see it now.", async () => (await protocol(session!.wallet).open(terms)).built);
    if (ok) setView("mine");
  }

  const bonds = snapshot?.bonds ?? [];
  const mine = bonds.filter((b) => isEmployer(b.state, session) || isWorker(b.state, session));
  const payroll = mine.filter((b) => picked.has(b.state.bondId) && isEmployer(b.state, session));
  const listed = only !== null ? bonds.filter((b) => b.state.bondId === only) : view === "mine" ? mine : bonds;

  async function runPayroll() {
    const ok = await run(`Payroll done. ${payroll.length} salaries paid in one transaction.`, () => protocol(session!.wallet).pay(payroll));
    if (ok) setPicked(new Set());
  }

  return (
    <>
      <header className="top">
        <a className="brand" href="./">PaydayBond</a>
        <Wallet session={session} onConnect={(s) => { setSession(s); setView("mine"); }} onError={(text) => setNotice({ tone: "bad", text })} />
      </header>

      <main>
        {session === null && only === null && <section className="intro">
          <div>
            <h1>If payday is missed, the reserve pays you.</h1>
            <p>
              An employer locks a few salaries on Cardano before work starts. Pay on time and the reserve never moves.
              Miss a payday and its grace period, and anyone can trigger the payout. It can only go to the worker.
            </p>
          </div>
          <Example now={now} />
        </section>}

        {only !== null ? (
          <section className="shared">
            <h2>A salary bond on Cardano preprod</h2>
            <p>Read live from the chain. Compare the worker's address with your own before you start work.</p>
            <div>
              <button onClick={() => void navigator.clipboard.writeText(location.href).then(() => setNotice({ tone: "good", text: "Link copied." }))}>Copy link</button>
              <a href="#">See every bond</a>
            </div>
          </section>
        ) : <nav className="views" aria-label="Bonds">
          <button aria-pressed={view === "all"} onClick={() => setView("all")}>Every bond</button>
          <button aria-pressed={view === "mine"} onClick={() => setView("mine")}>My bonds</button>
          <button aria-pressed={view === "open"} onClick={() => setView("open")}>Protect a salary</button>
        </nav>}

        <div aria-live="polite">
          {notice && (
            <p className={`notice notice-${notice.tone}`}>
              <span>{notice.text} {notice.tx && <a href={explorerTx(notice.tx)} target="_blank" rel="noreferrer">View transaction</a>}</span>
              {!busy && <button className="plain" onClick={() => setNotice(null)}>Dismiss</button>}
            </p>
          )}
        </div>

        {deployment === null ? (
          <Empty title="Not deployed on preprod yet" text="Run settings-init in off-chain to launch the protocol, then reload." />
        ) : readError && !snapshot ? (
          <Empty title="Could not read preprod" text={readError} action={<button onClick={() => void refresh()}>Try again</button>} />
        ) : !snapshot ? (
          <Empty title="Reading bonds from preprod" text="This takes a few seconds." />
        ) : only !== null && listed.length === 0 ? (
          <Empty title="No live bond at this link" text="It may have ended, or the link may be wrong. Do not start work because of it." />
        ) : view === "open" && only === null ? (
          <OpenBond snapshot={snapshot} now={now} busy={busy} tokens={session?.tokens ?? new Map()} connected={session !== null} onOpen={(t) => void open(t)} />
        ) : listed.length === 0 ? (
          <Empty
            title={view === "mine" && !session ? "Connect a wallet to see your bonds" : "No bonds here yet"}
            text={view === "mine" && !session ? "Bonds you opened and bonds that protect your pay both show up here." : "Protect the first salary and it appears here for the worker to check."}
            action={<button onClick={() => setView("open")}>Protect a salary</button>}
          />
        ) : (
          <div className="slips">
            {listed.map((bond) => (
              <BondSlip
                key={bond.state.bondId}
                bond={bond}
                now={now}
                session={session}
                shared={only !== null}
                busy={busy}
                selected={picked.has(bond.state.bondId)}
                onSelect={() => setPicked((old) => {
                  const next = new Set(old);
                  if (!next.delete(bond.state.bondId)) next.add(bond.state.bondId);
                  return next;
                })}
                onAct={(action) => act(bond, action)}
              />
            ))}
          </div>
        )}

        {payroll.length > 1 && (
          <div className="payroll">
            <span>{payroll.length} salaries, {totals(payroll)}</span>
            <button className="primary" disabled={busy} onClick={() => void runPayroll()}>Run payroll in one transaction</button>
          </div>
        )}
      </main>

      <footer className="bottom">
        Preprod testnet only. The contract has not been audited, so do not use it with real money.
      </footer>
    </>
  );
}

/** The bond named in the address bar, when someone followed a shared link. */
function sharedBond(): string | null {
  return /^#bond=([0-9a-f]{64})$/.exec(location.hash)?.[1] ?? null;
}

function Example({ now }: { now: number }) {
  // Illustrates a missed payday; live bonds are listed below.
  const start = useRef(now).current;
  const day = 86_400_000;
  return (
    <figure className="example">
      <PaydayStrip state={{ nextPayday: start - 4 * day, period: 30 * day, grace: 3 * day, covered: 3, lastPayday: null }} now={now} />
      <figcaption>Example: the first stub was missed, so the contract lets anyone send that salary to the worker. Two more stay locked.</figcaption>
    </figure>
  );
}

/** What a payroll run costs, one sum per asset. */
function totals(bonds: Bond[]): string {
  const sums = new Map<string, bigint>();
  for (const { state } of bonds) sums.set(state.payUnit, (sums.get(state.payUnit) ?? 0n) + state.salary);
  return [...sums].map(([unit, sum]) => money(sum, unit)).join(" and ");
}

function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><h2>{title}</h2><p>{text}</p>{action}</div>;
}

function Wallet({ session, onConnect, onError }: { session: Session | null; onConnect(s: Session): void; onError(text: string): void }) {
  const [choices, setChoices] = useState<ReturnType<typeof installedWallets> | null>(null);
  if (session) return <p className="account">{shortAddress(session.address)}</p>;

  async function choose(id: string) {
    try {
      onConnect(await connectWallet(id));
    } catch (e) {
      onError(explain(e));
    }
  }
  function start() {
    const found = installedWallets();
    if (found.length === 0) onError("No Cardano wallet found. Install Lace or Eternl, switch it to preprod and reload.");
    else if (found.length === 1) void choose(found[0]!.id);
    else setChoices(found);
  }
  return choices ? (
    <div className="choices">
      {choices.map((w) => <button key={w.id} onClick={() => void choose(w.id)}><img src={w.icon} alt="" width={18} height={18} />{w.name}</button>)}
    </div>
  ) : (
    <button onClick={start}>Connect wallet</button>
  );
}
