use aiken/collection/list
use aiken/fuzz
use aiken/interval
use aiken/math
use cardano/address.{Address, Pointer, Script, VerificationKey}
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use payday_bond
use paydaybond/bond
use paydaybond/fixture as f
use paydaybond/types.{
  BondDatum, Burn, ClaimMissed, Close, GiveNotice, Open, Pay,
}
use protocol_settings.{Params}

// Every attack starts from an honest transaction that passes and changes one
// thing, so it can only fail for that reason.

fn open(tx: Transaction) -> Bool {
  payday_bond.payday_bond.mint(
    f.settings_policy,
    f.settings_name,
    Open { seed: f.seed(), bond_ix: 0, fee_ix: 1 },
    f.policy,
    tx,
  )
}

fn spend(d: BondDatum, action, tx: Transaction) -> Bool {
  payday_bond.payday_bond.spend(
    f.settings_policy,
    f.settings_name,
    Some(d),
    action,
    f.own_ref(),
    tx,
  )
}

fn pay(d: BondDatum, tx: Transaction) -> Bool {
  spend(d, Pay { bond_ix: 0, worker_ix: 1 }, tx)
}

fn claim(d: BondDatum, tx: Transaction) -> Bool {
  spend(d, ClaimMissed { bond_ix: 0, worker_ix: 1 }, tx)
}

fn last_claim(d: BondDatum, tx: Transaction) -> Bool {
  spend(d, ClaimMissed { bond_ix: 0, worker_ix: 0 }, tx)
}

fn opens_with(d: BondDatum) -> Bool {
  open(f.open_tx(d, f.params()))
}

fn one_left() -> BondDatum {
  BondDatum { ..f.datum(), covered: 1 }
}

// ---------------------------------- Open --------------------------------------

test open_works() {
  opens_with(f.datum())
}

test open_works_with_an_ada_salary() {
  opens_with(BondDatum { ..f.datum(), pay_policy: "", pay_name: "" })
}

test open_works_for_a_script_employer() {
  opens_with(f.script_employer())
}

test open_while_paused_fails() {
  !open(f.open_tx(f.datum(), Params { ..f.params(), paused: True }))
}

test open_without_settings_fails() fail {
  open(Transaction { ..f.open_tx(f.datum(), f.params()), reference_inputs: [] })
}

test open_without_spending_the_seed_fails() {
  !open(
    Transaction {
      ..f.open_tx(f.datum(), f.params()),
      inputs: [f.wallet_input(f.ref(5))],
    },
  )
}

test open_underfunded_by_one_unit_fails() {
  let d = f.datum()
  let out = f.bond_output(d)
  let short = Output { ..out, value: add(out.value, f.usd, f.usd_name, -1) }
  let tx = f.open_tx(d, f.params())
  !open(
    Transaction {
      ..tx,
      outputs: [short, f.fee_output(d, bond.opening_fee(d.salary, 2, 50))],
    },
  )
}

test open_with_a_short_fee_fails() {
  let d = f.datum()
  let tx = f.open_tx(d, f.params())
  !open(
    Transaction {
      ..tx,
      outputs: [
        f.bond_output(d),
        f.fee_output(d, bond.opening_fee(d.salary, 2, 50) - 1),
      ],
    },
  )
}

test open_minting_two_tokens_fails() {
  let tx = f.open_tx(f.datum(), f.params())
  !open(Transaction { ..tx, mint: add(tx.mint, f.policy, "second", 1) })
}

test open_keeping_the_state_token_fails() {
  let d = f.datum()
  let out = f.bond_output(d)
  let tx = f.open_tx(d, f.params())
  let bare = Output { ..out, value: add(out.value, f.policy, d.bond_id, -1) }
  !open(Transaction { ..tx, outputs: [bare, f.fee_output(d, f.salary)] })
}

test open_with_a_foreign_token_fails() {
  let d = f.datum()
  let out = f.bond_output(d)
  let tx = f.open_tx(d, f.params())
  let dusty = Output { ..out, value: add(out.value, f.stranger, "dust", 1) }
  !open(Transaction { ..tx, outputs: [dusty, f.fee_output(d, f.salary)] })
}

test open_at_another_address_fails() {
  let d = f.datum()
  let out = f.bond_output(d)
  let tx = f.open_tx(d, f.params())
  let elsewhere = Output {
    ..out,
    address: address.from_verification_key(f.employer),
  }
  !open(Transaction { ..tx, outputs: [elsewhere, f.fee_output(d, f.salary)] })
}

test open_after_the_first_payday_fails() {
  !open(
    Transaction {
      ..f.open_tx(f.datum(), f.params()),
      validity_range: interval.after(f.payday),
    },
  )
}

test open_with_a_notice_already_given_fails() {
  !opens_with(BondDatum { ..f.datum(), last_payday: Some(0) })
}

test open_with_grace_longer_than_a_period_fails() {
  !opens_with(BondDatum { ..f.datum(), grace: f.period + 1 })
}

test open_with_negative_grace_fails() {
  !opens_with(BondDatum { ..f.datum(), grace: -1 })
}

test open_below_the_minimum_period_fails() {
  !opens_with(BondDatum { ..f.datum(), period: 59_999, grace: 0 })
}

test open_with_zero_salary_fails() {
  !opens_with(BondDatum { ..f.datum(), salary: 0 })
}

test open_covering_nothing_fails() {
  !opens_with(BondDatum { ..f.datum(), covered: 0 })
}

test open_covering_too_many_paydays_fails() {
  !opens_with(BondDatum { ..f.datum(), covered: bond.max_covered + 1 })
}

test open_with_an_unpayable_worker_fails() {
  !opens_with(
    BondDatum { ..f.datum(), worker: address.from_verification_key("") },
  )
}

test open_with_a_pointer_address_fails() {
  !opens_with(
    BondDatum {
      ..f.datum(),
      worker: Address {
        payment_credential: VerificationKey(f.worker),
        stake_credential: Some(
          Pointer { slot_number: 0, transaction_index: 0, certificate_index: 0 },
        ),
      },
    },
  )
}

test open_with_the_bond_script_as_worker_fails() {
  !opens_with(BondDatum { ..f.datum(), worker: address.from_script(f.policy) })
}

test open_with_a_fee_above_the_hard_cap_fails() {
  !open(f.open_tx(f.datum(), Params { ..f.params(), fee_bps: 201 }))
}

// ---------------------------------- Pay ---------------------------------------

test pay_works() {
  pay(f.datum(), f.pay_tx(f.datum()))
}

test anyone_can_pay() {
  pay(
    f.datum(),
    Transaction { ..f.pay_tx(f.datum()), extra_signatories: [f.stranger] },
  )
}

test pay_while_overdue_works() {
  pay(
    f.datum(),
    Transaction {
      ..f.pay_tx(f.datum()),
      validity_range: interval.after(f.payday + f.grace + 1),
    },
  )
}

fn pay_with_outputs(outputs) -> Bool {
  pay(f.datum(), Transaction { ..f.pay_tx(f.datum()), outputs })
}

fn paid_bond() -> BondDatum {
  BondDatum { ..f.datum(), next_payday: f.payday + f.period }
}

test pay_one_unit_short_fails() {
  let out = f.salary_output(f.datum(), f.own_ref())
  !pay_with_outputs(
    [
      f.bond_output(paid_bond()),
      Output { ..out, value: add(out.value, f.usd, f.usd_name, -1) },
    ],
  )
}

test pay_to_the_employer_fails() {
  let out = f.salary_output(f.datum(), f.own_ref())
  !pay_with_outputs(
    [
      f.bond_output(paid_bond()),
      Output { ..out, address: address.from_verification_key(f.employer) },
    ],
  )
}

test pay_redirecting_the_worker_stake_fails() {
  let out = f.salary_output(f.datum(), f.own_ref())
  !pay_with_outputs(
    [
      f.bond_output(paid_bond()),
      Output { ..out, address: address.from_verification_key(f.worker) },
    ],
  )
}

test pay_tagged_for_another_bond_fails() {
  !pay_with_outputs(
    [f.bond_output(paid_bond()), f.salary_output(f.datum(), f.ref(7))],
  )
}

test pay_out_of_the_reserve_fails() {
  let out = f.bond_output(paid_bond())
  !pay_with_outputs(
    [
      Output { ..out, value: add(out.value, f.usd, f.usd_name, -f.salary) },
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_skimming_the_ada_deposit_fails() {
  let out = f.bond_output(paid_bond())
  !pay_with_outputs(
    [
      Output { ..out, value: add(out.value, "", "", -1) },
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_skipping_two_paydays_fails() {
  !pay_with_outputs(
    [
      f.bond_output(
        BondDatum { ..f.datum(), next_payday: f.payday + 2 * f.period },
      ),
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_changing_the_worker_fails() {
  !pay_with_outputs(
    [
      f.bond_output(
        BondDatum {
          ..paid_bond(),
          worker: address.from_verification_key(f.employer),
        },
      ),
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_lowering_the_salary_fails() {
  let out = f.bond_output(paid_bond())
  let cheaper: Data = BondDatum { ..paid_bond(), salary: 1 }
  !pay_with_outputs(
    [
      Output { ..out, datum: InlineDatum(cheaper) },
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_moving_the_bond_away_fails() {
  let out = f.bond_output(paid_bond())
  !pay_with_outputs(
    [
      Output { ..out, address: address.from_verification_key(f.employer) },
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_attaching_a_script_to_the_bond_fails() {
  let out = f.bond_output(paid_bond())
  !pay_with_outputs(
    [
      Output { ..out, reference_script: Some(f.stranger) },
      f.salary_output(f.datum(), f.own_ref()),
    ],
  )
}

test pay_after_the_notice_ran_out_fails() {
  !pay(f.finished(), f.pay_tx(f.finished()))
}

// One salary output must never settle two bonds paid in the same transaction.
fn second_bond() -> BondDatum {
  BondDatum { ..f.datum(), bond_id: bond.bond_name(f.ref(3)) }
}

fn batch(outputs) -> Bool {
  let second_ref = f.ref(4)
  let tx = Transaction {
    ..f.pay_tx(f.datum()),
    inputs: [
      f.bond_input(f.datum()),
      Input {
        output_reference: second_ref,
        output: f.bond_output(second_bond()),
      },
      f.wallet_input(f.ref(6)),
    ],
    outputs,
  }
  pay(f.datum(), tx) && payday_bond.payday_bond.spend(
    f.settings_policy,
    f.settings_name,
    Some(second_bond()),
    Pay { bond_ix: 2, worker_ix: 3 },
    second_ref,
    tx,
  )
}

fn second_paid() {
  f.bond_output(BondDatum { ..second_bond(), next_payday: f.payday + f.period })
}

test batch_payroll_works() {
  batch(
    [
      f.bond_output(paid_bond()),
      f.salary_output(f.datum(), f.own_ref()),
      second_paid(),
      f.salary_output(second_bond(), f.ref(4)),
    ],
  )
}

test one_salary_for_two_bonds_fails() {
  !batch(
    [
      f.bond_output(paid_bond()),
      f.salary_output(f.datum(), f.own_ref()),
      second_paid(),
      f.salary_output(second_bond(), f.own_ref()),
    ],
  )
}

// ------------------------------- ClaimMissed ----------------------------------

test claim_works_for_anyone() {
  claim(f.datum(), f.claim_tx(f.datum()))
}

test claim_at_the_end_of_grace_fails() {
  !claim(
    f.datum(),
    Transaction {
      ..f.claim_tx(f.datum()),
      validity_range: interval.after(f.payday + f.grace),
    },
  )
}

test claim_without_a_start_time_fails() {
  !claim(
    f.datum(),
    Transaction {
      ..f.claim_tx(f.datum()),
      validity_range: interval.before(f.payday + f.grace + 10),
    },
  )
}

test claim_to_a_stranger_fails() {
  let tx = f.claim_tx(f.datum())
  let next = BondDatum {
    ..f.datum(),
    next_payday: f.payday + f.period,
    covered: 1,
  }
  let out = f.salary_output(f.datum(), f.own_ref())
  !claim(
    f.datum(),
    Transaction {
      ..tx,
      outputs: [
        f.bond_output(next),
        Output { ..out, address: address.from_verification_key(f.stranger) },
      ],
    },
  )
}

test claim_taking_two_salaries_fails() {
  let next = BondDatum {
    ..f.datum(),
    next_payday: f.payday + f.period,
    covered: 1,
  }
  let out = f.bond_output(next)
  !claim(
    f.datum(),
    Transaction {
      ..f.claim_tx(f.datum()),
      outputs: [
        Output { ..out, value: add(out.value, f.usd, f.usd_name, -f.salary) },
        f.salary_output(f.datum(), f.own_ref()),
      ],
    },
  )
}

test claim_without_lowering_the_cover_fails() {
  let out = f.bond_output(paid_bond())
  !claim(
    f.datum(),
    Transaction {
      ..f.claim_tx(f.datum()),
      outputs: [
        Output { ..out, value: add(out.value, f.usd, f.usd_name, -f.salary) },
        f.salary_output(f.datum(), f.own_ref()),
      ],
    },
  )
}

test claim_the_same_payday_twice_fails() {
  let after_first = BondDatum {
    ..f.datum(),
    next_payday: f.payday + f.period,
    covered: 1,
  }
  !last_claim(
    after_first,
    Transaction {
      ..f.last_claim_tx(after_first),
      validity_range: interval.after(f.payday + f.grace + 1),
    },
  )
}

test claim_after_the_notice_ran_out_fails() {
  !claim(f.finished(), f.claim_tx(f.finished()))
}

test last_claim_works_and_ends_the_bond() {
  last_claim(one_left(), f.last_claim_tx(one_left()))
}

test last_claim_keeping_the_deposit_fails() {
  let tx = f.last_claim_tx(one_left())
  let out = f.salary_output(one_left(), f.own_ref())
  !last_claim(
    one_left(),
    Transaction {
      ..tx,
      outputs: [
        Output {
          ..out,
          value: from_lovelace(f.deposit - 1)
            |> add(f.usd, f.usd_name, f.salary),
        },
      ],
    },
  )
}

test last_claim_without_burning_fails() {
  !last_claim(
    one_left(),
    Transaction { ..f.last_claim_tx(one_left()), mint: assets.zero },
  )
}

// --------------------------------- Notice -------------------------------------

fn notice(d: BondDatum, tx: Transaction) -> Bool {
  spend(d, GiveNotice { bond_ix: 0 }, tx)
}

test notice_works() {
  notice(f.datum(), f.notice_tx(f.datum()))
}

test notice_by_a_script_employer_works() {
  notice(
    f.script_employer(),
    Transaction {
      ..f.notice_tx(f.script_employer()),
      extra_signatories: [],
      withdrawals: [Pair(Script(f.stranger), 0)],
    },
  )
}

test notice_without_the_employer_fails() {
  !notice(
    f.datum(),
    Transaction { ..f.notice_tx(f.datum()), extra_signatories: [f.stranger] },
  )
}

test notice_with_an_earlier_end_fails() {
  let sooner = BondDatum { ..f.datum(), last_payday: Some(f.payday) }
  !notice(
    f.datum(),
    Transaction { ..f.notice_tx(f.datum()), outputs: [f.bond_output(sooner)] },
  )
}

test notice_twice_fails() {
  let noticed = BondDatum {
    ..f.datum(),
    last_payday: Some(bond.notice_until(f.datum())),
  }
  !notice(noticed, f.notice_tx(noticed))
}

test notice_taking_money_fails() {
  let noticed = BondDatum {
    ..f.datum(),
    last_payday: Some(bond.notice_until(f.datum())),
  }
  let out = f.bond_output(noticed)
  !notice(
    f.datum(),
    Transaction {
      ..f.notice_tx(f.datum()),
      outputs: [Output { ..out, value: add(out.value, f.usd, f.usd_name, -1) }],
    },
  )
}

test an_overdue_payday_survives_a_notice() {
  let noticed = BondDatum {
    ..f.datum(),
    last_payday: Some(bond.notice_until(f.datum())),
  }
  claim(noticed, f.claim_tx(noticed))
}

// ---------------------------------- Close -------------------------------------

test close_after_the_notice_works() {
  spend(f.finished(), Close, f.close_tx(f.finished()))
}

test close_by_agreement_works() {
  spend(
    f.datum(),
    Close,
    Transaction {
      ..f.close_tx(f.datum()),
      extra_signatories: [f.employer, f.worker],
    },
  )
}

test close_without_a_notice_fails() {
  !spend(f.datum(), Close, f.close_tx(f.datum()))
}

test close_with_the_last_payday_unsettled_fails() {
  let d = BondDatum {
    ..f.datum(),
    next_payday: f.payday + 2 * f.period,
    last_payday: Some(f.payday + 2 * f.period),
  }
  !spend(d, Close, f.close_tx(d))
}

test close_by_a_stranger_fails() {
  !spend(
    f.finished(),
    Close,
    Transaction {
      ..f.close_tx(f.finished()),
      extra_signatories: [f.stranger, f.worker],
    },
  )
}

test close_without_burning_fails() {
  !spend(
    f.finished(),
    Close,
    Transaction { ..f.close_tx(f.finished()), mint: assets.zero },
  )
}

// -------------------------------- The token -----------------------------------

test a_fake_bond_without_the_token_fails() fail {
  let d = f.finished()
  let out = f.bond_output(d)
  let fake = Input {
    output_reference: f.own_ref(),
    output: Output { ..out, value: add(out.value, f.policy, d.bond_id, -1) },
  }
  spend(d, Close, Transaction { ..f.close_tx(d), inputs: [fake] })
}

test burn_cannot_mint() {
  !payday_bond.payday_bond.mint(
    f.settings_policy,
    f.settings_name,
    Burn,
    f.policy,
    Transaction {
      ..f.close_tx(f.datum()),
      mint: from_asset(f.policy, "fake", 1),
    },
  )
}

// -------------------------------- Properties ----------------------------------

test prop_any_shortfall_fails(short via fuzz.int_between(1, f.salary)) {
  let out = f.salary_output(f.datum(), f.own_ref())
  !pay_with_outputs(
    [
      f.bond_output(paid_bond()),
      Output { ..out, value: add(out.value, f.usd, f.usd_name, -short) },
    ],
  )
}

test prop_never_claimable_before_grace_ends(
  early via fuzz.int_between(0, 2_851_200_000),
) {
  !claim(
    f.datum(),
    Transaction {
      ..f.claim_tx(f.datum()),
      validity_range: interval.after(f.payday + f.grace - early),
    },
  )
}

test prop_fee_is_rounded_up(
  case via fuzz.both(
    fuzz.int_between(1, 1_000_000_000),
    fuzz.int_between(0, 200),
  ),
) {
  let (amount, bps) = case
  let fee = bond.opening_fee(amount, 1, bps)
  and {
    fee * 10_000 >= amount * bps,
    fee * 10_000 < amount * bps + 10_000,
  }
}

test prop_notice_always_outlasts_the_cover(covered via fuzz.int_between(1, 24)) {
  let d = BondDatum { ..f.datum(), covered }
  bond.notice_until(d) >= d.next_payday + covered * d.period
}

// ------------------------------- Whole lives ---------------------------------
// Each property walks a bond through a random history and checks every step with
// the real validator, then checks what must be true of the bond it ends with.

/// One payday: paid on time, or missed and claimed. `None` once the bond ended.
fn step(d: BondDatum, paid: Bool) -> Option<BondDatum> {
  let next_payday = d.next_payday + d.period
  if paid {
    expect pay(d, f.pay_tx(d))
    Some(BondDatum { ..d, next_payday })
  } else if d.covered > 1 {
    expect claim(d, f.claim_tx(d))
    Some(BondDatum { ..d, next_payday, covered: d.covered - 1 })
  } else {
    expect last_claim(d, f.last_claim_tx(d))
    None
  }
}

fn live(d: BondDatum, history: List<Bool>) -> Option<BondDatum> {
  when history is {
    [] -> Some(d)
    [paid, ..rest] ->
      when step(d, paid) is {
        Some(next) -> live(next, rest)
        None -> None
      }
  }
}

fn misses(history: List<Bool>) -> Int {
  list.count(history, fn(paid) { !paid })
}

test prop_any_history_pays_every_payday(
  case via fuzz.both(
    fuzz.int_between(1, 6),
    fuzz.list_between(fuzz.bool(), 0, 8),
  ),
) {
  let (covered, history) = case
  let d = BondDatum { ..f.datum(), covered }
  when live(d, history) is {
    // Alive: one payday settled per step, and the reserve fell by misses only.
    Some(end) -> and {
        end.next_payday == d.next_payday + list.length(history) * d.period,
        end.covered == covered - misses(history),
        end.covered >= 1,
        end.worker == d.worker && end.salary == d.salary,
      }
    // Ended: only because every covered salary reached the worker.
    None -> misses(history) >= covered
  }
}

test prop_no_exit_before_the_notice_runs_out(
  case via fuzz.both(fuzz.int_between(1, 5), fuzz.int_between(0, 5)),
) {
  let (covered, paid) = case
  let open_bond = BondDatum { ..f.datum(), covered }
  expect notice(open_bond, f.notice_tx(open_bond))
  let noticed = BondDatum {
    ..open_bond,
    last_payday: Some(bond.notice_until(open_bond)),
  }
  let settled = math.min(paid, covered + 1)
  expect Some(d) = live(noticed, list.repeat(True, settled))
  // The way out opens after `covered + 1` paydays, not one sooner.
  spend(d, Close, f.close_tx(d)) == ( settled == covered + 1 )
}

test prop_reserve_never_pays_anyone_else(thief via fuzz.bytearray_fixed(28)) {
  let d = f.datum()
  let out = f.salary_output(d, f.own_ref())
  let stolen = Output { ..out, address: address.from_verification_key(thief) }
  let tx = f.claim_tx(d)
  expect [kept, _] = tx.outputs
  !claim(d, Transaction { ..tx, outputs: [kept, stolen] })
}

test prop_reserve_cannot_be_skimmed(skim via fuzz.int_between(1, f.salary)) {
  let d = f.datum()
  let tx = f.claim_tx(d)
  expect [kept, paid] = tx.outputs
  let short = Output {
    ..kept,
    value: add(kept.value, f.usd, f.usd_name, -skim),
  }
  !claim(d, Transaction { ..tx, outputs: [short, paid] })
}
