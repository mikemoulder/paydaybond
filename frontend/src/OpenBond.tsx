import { BOND_DEPOSIT, type BondTerms, checkTerms, openingFee } from "paydaybond-off-chain";
import { type FormEvent, useState } from "react";

import type { Snapshot } from "./chain";
import { assetName, DAY, money, parseAmount } from "./format";
import { PaydayStrip } from "./PaydayStrip";

const SCHEDULES = [
  { label: "Every month (30 days)", period: 30 * DAY, grace: 3 * DAY },
  { label: "Every two weeks", period: 14 * DAY, grace: 2 * DAY },
  { label: "Every week", period: 7 * DAY, grace: DAY },
  { label: "Every 5 minutes (for testing)", period: 5 * 60_000, grace: 60_000 },
];

export function OpenBond({ snapshot, now, busy, tokens, connected, onOpen }: {
  snapshot: Snapshot;
  now: number;
  busy: boolean;
  /** Tokens the wallet holds, as unit to amount. */
  tokens: Map<string, bigint>;
  connected: boolean;
  onOpen(terms: BondTerms): void;
}) {
  const [worker, setWorker] = useState("");
  const [salary, setSalary] = useState("10");
  const [payUnit, setPayUnit] = useState("lovelace");
  const [covered, setCovered] = useState(2);
  const [schedule, setSchedule] = useState(3);
  const [error, setError] = useState<string | null>(null);

  const { period, grace } = SCHEDULES[schedule]!;
  const firstPayday = now + period;
  let amount = 0n;
  try {
    amount = parseAmount(salary, payUnit);
  } catch {
    // Reported on submit.
  }
  const reserve = amount * BigInt(covered);

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const terms: BondTerms = { worker: worker.trim(), payUnit, salary: parseAmount(salary, payUnit), period, grace, firstPayday, covered };
      if (!/^addr_test1[a-z0-9]+$/.test(terms.worker)) throw new Error("Paste the worker's preprod address. It starts with addr_test1.");
      const held = tokens.get(payUnit) ?? 0n;
      if (payUnit !== "lovelace" && held < terms.salary * BigInt(covered)) {
        throw new Error(`This wallet holds ${money(held, payUnit)}, less than the reserve needs.`);
      }
      checkTerms(terms, snapshot.params, now);
      setError(null);
      onOpen(terms);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <form className="open-form" onSubmit={submit} onChange={() => setError(null)} noValidate>
      <div className="fields">
        <label className="wide">
          Worker's address
          <input value={worker} onChange={(e) => setWorker(e.target.value)} placeholder="addr_test1..." spellCheck={false} autoComplete="off" />
        </label>
        <label className="wide">
          Pay in
          <select value={payUnit} onChange={(e) => { setPayUnit(e.target.value); setSalary(e.target.value === "lovelace" ? "10" : "100"); }}>
            <option value="lovelace">ada</option>
            {[...tokens.keys()].map((unit) => <option key={unit} value={unit}>{assetName(unit)} ({unit.slice(0, 10)}...)</option>)}
          </select>
        </label>
        <label>
          {payUnit === "lovelace" ? "Salary per payday, in ada" : `Salary, in the smallest unit of ${assetName(payUnit)}`}
          <input value={salary} onChange={(e) => setSalary(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          Payday
          <select value={schedule} onChange={(e) => setSchedule(Number(e.target.value))}>
            {SCHEDULES.map((s, i) => (
              <option key={s.label} value={i} disabled={s.period < snapshot.params.minPeriod}>{s.label}</option>
            ))}
          </select>
        </label>
        <label className="wide">
          Paydays to protect: {covered}
          <input type="range" min={1} max={12} value={covered} onChange={(e) => setCovered(Number(e.target.value))} />
        </label>
      </div>

      <div className="preview">
        <PaydayStrip state={{ nextPayday: firstPayday, period, grace, covered, lastPayday: null }} now={now} />
        <dl className="sums">
          <div><dt>Locked as reserve</dt><dd>{money(reserve, payUnit)}</dd></div>
          <div><dt>Refundable deposit</dt><dd>{money(BOND_DEPOSIT, "lovelace")}</dd></div>
          <div><dt>Opening fee ({snapshot.params.feeBps / 100}%, once)</dt><dd>{money(openingFee(amount, covered, snapshot.params.feeBps), payUnit)}</dd></div>
        </dl>
        <p className="fine">
          Pay each salary from this page, so the contract can see it. The reserve moves only if you miss a payday, and it comes back to you when you end the bond.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !connected}>{connected ? "Open bond" : "Connect a wallet to open a bond"}</button>
      </div>
    </form>
  );
}
