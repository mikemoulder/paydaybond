import type { BondState } from "paydaybond-off-chain";

import { shortDate } from "./format";

/**
 * The payday strip: one stub per payday the reserve still covers, as a book of
 * perforated payslips. The first stub is the next payday, and its state is the
 * bond's state. Stubs past a given notice are not drawn.
 */
export function PaydayStrip({ state, now }: { state: Pick<BondState, "nextPayday" | "period" | "grace" | "covered" | "lastPayday">; now: number }) {
  const all = Array.from({ length: state.covered }, (_, i) => state.nextPayday + i * state.period);
  const days = state.lastPayday === null ? all : all.filter((d) => d <= state.lastPayday!);
  const shown = days.slice(0, 6);
  return (
    <ol className="strip" aria-label="Paydays the reserve covers">
      {shown.map((day, i) => {
        const missed = now > day + state.grace;
        const due = !missed && now >= day;
        return (
          <li key={day} className={`stub ${missed ? "is-missed" : due ? "is-due" : ""}`}>
            <span className="stub-date">{shortDate(day, state.period)}</span>
            <span className="stub-state">
              {missed ? "Missed" : due ? "Due now" : i === 0 ? "Next payday" : "Reserved"}
            </span>
          </li>
        );
      })}
      {days.length > shown.length && (
        <li className="stub stub-more">
          <span className="stub-date">+{days.length - shown.length}</span>
          <span className="stub-state">more</span>
        </li>
      )}
    </ol>
  );
}
