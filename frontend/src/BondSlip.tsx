import { type Bond, bondStatus, claimableFrom, noticeUntil } from "paydaybond-off-chain";

import { isEmployer, isWorker, type Session } from "./chain";
import { duration, money, shortAddress, shortDate } from "./format";
import { PaydayStrip } from "./PaydayStrip";

export type BondAction = "pay" | "claim" | "notice" | "close";

const headline = {
  active: (b: Bond, now: number) => `Payday in ${duration(b.state.nextPayday - now)}`,
  due: (b: Bond, now: number) => `Payday is here. ${duration(claimableFrom(b.state) - now)} left to pay`,
  missed: () => "Payday missed. The reserve can pay now",
  closable: () => "Every protected payday is settled",
};

export function BondSlip({ bond, now, session, busy, selected, onSelect, onAct, shared }: {
  bond: Bond;
  now: number;
  session: Session | null;
  busy: boolean;
  selected: boolean;
  onSelect(): void;
  onAct(action: BondAction): void;
  /** Show only this bond, at an address that can be shared. */
  shared: boolean;
}) {
  const { state } = bond;
  const status = bondStatus(state, now);
  const employer = isEmployer(state, session);
  const worker = isWorker(state, session);
  const blocked = busy || session === null;

  return (
    <article className={`slip slip-${status}`}>
      <header>
        <div>
          <h3>{headline[status](bond, now)}</h3>
          <p className="who">
            {money(state.salary, state.payUnit)} to {worker ? "you" : shortAddress(state.worker)}
          </p>
          {shared && (
            <dl className="proof">
              <div><dt>Worker</dt><dd>{state.worker}</dd></div>
              {state.payUnit !== "lovelace" && (
                // A token's name can be copied. Its policy id cannot.
                <div><dt>Token policy id. Check it with the token's issuer, since names can be copied</dt><dd>{state.payUnit.slice(0, 56)}</dd></div>
              )}
            </dl>
          )}
        </div>
        {employer && status !== "closable" && (
          <label className="pick">
            <input type="checkbox" checked={selected} onChange={onSelect} /> Add to payroll run
          </label>
        )}
      </header>

      {status !== "closable" && <PaydayStrip state={state} now={now} />}

      <p className="fine">
        {money(state.salary * BigInt(state.covered), state.payUnit)} in reserve.{" "}
        {state.lastPayday === null
          ? `If the employer gives notice now, it stays locked until the ${shortDate(noticeUntil(state), state.period)} payday is settled.`
          : `Notice given. It stays locked until the ${shortDate(state.lastPayday, state.period)} payday is settled.`}
      </p>

      <footer>
        {status === "missed" && (
          <button className="primary" disabled={blocked} onClick={() => onAct("claim")}>
            {worker ? "Claim my salary" : "Pay the worker from the reserve"}
          </button>
        )}
        {status !== "closable" && !(worker && !employer) && (
          <button className={status === "missed" ? "" : "primary"} disabled={blocked} onClick={() => onAct("pay")}>Pay salary</button>
        )}
        {employer && state.lastPayday === null && status !== "missed" && (
          <button disabled={blocked} onClick={() => onAct("notice")}>Give notice</button>
        )}
        {employer && status === "closable" && (
          <button className="primary" disabled={blocked} onClick={() => onAct("close")}>Take back the reserve</button>
        )}
        {!shared && <a className="share" href={`#bond=${state.bondId}`}>Open its page</a>}
      </footer>
    </article>
  );
}
