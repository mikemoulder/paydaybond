//// Shared values for the tests: one honest transaction per action. Every attack
//// in `validators/payday_bond.test.ak` changes one thing in one of them.

use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{Assets, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use paydaybond/bond
use paydaybond/types.{BondDatum}
use protocol_settings.{Params, ProtocolSettings}

pub const policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const settings_policy =
  #"11111111111111111111111111111111111111111111111111111111"

pub const settings_name = "settings"

pub const employer = #"e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0e0"

pub const worker = #"f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0"

pub const stranger = #"d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0"

pub const usd = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const usd_name = "USDM"

pub const salary = 1_000_000_000

pub const period = 2_592_000_000

pub const grace = 259_200_000

pub const payday = 1_800_000_000_000

pub const deposit = 3_000_000

pub fn ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn seed() -> OutputReference {
  ref(0)
}

pub fn own_ref() -> OutputReference {
  ref(1)
}

pub fn worker_address() -> Address {
  Address {
    payment_credential: VerificationKey(worker),
    stake_credential: Some(Inline(VerificationKey(worker))),
  }
}

pub fn treasury() -> Address {
  address.from_verification_key(
    #"abababababababababababababababababababababababababababab",
  )
}

pub fn params() -> Params {
  Params {
    paused: False,
    fee_bps: 50,
    treasury: treasury(),
    min_period: 60_000,
  }
}

/// A bond that covers two paydays.
pub fn datum() -> BondDatum {
  BondDatum {
    bond_id: bond.bond_name(seed()),
    employer: VerificationKey(employer),
    worker: worker_address(),
    pay_policy: usd,
    pay_name: usd_name,
    salary,
    period,
    grace,
    next_payday: payday,
    covered: 2,
    last_payday: None,
  }
}

pub fn state_token(d: BondDatum) -> Assets {
  from_asset(policy, d.bond_id, 1)
}

pub fn bond_value(d: BondDatum) -> Assets {
  from_lovelace(deposit)
    |> assets.merge(state_token(d))
    |> add(d.pay_policy, d.pay_name, d.salary * d.covered)
}

pub fn bond_output(d: BondDatum) -> Output {
  Output {
    address: address.from_script(policy),
    value: bond_value(d),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

/// A salary paid to the worker, tagged with the bond it settles.
pub fn salary_output(d: BondDatum, tag: OutputReference) -> Output {
  Output {
    address: d.worker,
    value: from_lovelace(1_500_000) |> add(d.pay_policy, d.pay_name, d.salary),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

pub fn fee_output(d: BondDatum, amount: Int) -> Output {
  Output {
    address: treasury(),
    value: from_lovelace(1_500_000) |> add(d.pay_policy, d.pay_name, amount),
    datum: InlineDatum(d.bond_id),
    reference_script: None,
  }
}

pub fn wallet_input(at: OutputReference) -> Input {
  Input {
    output_reference: at,
    output: Output {
      address: address.from_verification_key(employer),
      value: from_lovelace(50_000_000) |> add(usd, usd_name, salary * 10),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn settings_input(p: Params) -> Input {
  let current: Data = ProtocolSettings { params: p }
  Input {
    output_reference: ref(9),
    output: Output {
      address: address.from_script(settings_policy),
      value: from_lovelace(2_000_000) |> add(settings_policy, settings_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

pub fn open_tx(d: BondDatum, p: Params) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(seed())],
    reference_inputs: [settings_input(p)],
    outputs: [
      bond_output(d),
      fee_output(d, bond.opening_fee(d.salary, d.covered, 50)),
    ],
    mint: state_token(d),
    validity_range: interval.between(payday - 2_000_000, payday - 1_000_000),
  }
}

pub fn bond_input(d: BondDatum) -> Input {
  Input { output_reference: own_ref(), output: bond_output(d) }
}

/// The employer pays on time.
pub fn pay_tx(d: BondDatum) -> Transaction {
  let next = BondDatum { ..d, next_payday: d.next_payday + d.period }
  Transaction {
    ..placeholder,
    inputs: [bond_input(d), wallet_input(ref(2))],
    outputs: [bond_output(next), salary_output(d, own_ref())],
    extra_signatories: [employer],
  }
}

/// Payday and grace are over: a stranger triggers the payout.
pub fn claim_tx(d: BondDatum) -> Transaction {
  let next = BondDatum {
    ..d,
    next_payday: d.next_payday + d.period,
    covered: d.covered - 1,
  }
  Transaction {
    ..placeholder,
    inputs: [bond_input(d), wallet_input(ref(2))],
    outputs: [bond_output(next), salary_output(d, own_ref())],
    validity_range: interval.after(d.next_payday + d.grace + 1),
    extra_signatories: [stranger],
  }
}

/// The last covered salary: the worker gets everything and the bond ends.
pub fn last_claim_tx(d: BondDatum) -> Transaction {
  let paid = Output {
    ..salary_output(d, own_ref()),
    value: from_lovelace(deposit) |> add(d.pay_policy, d.pay_name, d.salary),
  }
  Transaction {
    ..claim_tx(d),
    outputs: [paid],
    mint: from_asset(policy, d.bond_id, -1),
  }
}

pub fn notice_tx(d: BondDatum) -> Transaction {
  let next = BondDatum { ..d, last_payday: Some(bond.notice_until(d)) }
  Transaction {
    ..placeholder,
    inputs: [bond_input(d)],
    outputs: [bond_output(next)],
    extra_signatories: [employer],
  }
}

/// A bond whose notice has run out: every protected payday is settled.
pub fn finished() -> BondDatum {
  BondDatum {
    ..datum(),
    next_payday: payday + 3 * period,
    last_payday: Some(payday + 2 * period),
  }
}

pub fn close_tx(d: BondDatum) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [bond_input(d)],
    outputs: [],
    mint: from_asset(policy, d.bond_id, -1),
    extra_signatories: [employer],
  }
}

/// A bond paid by a script employer, for example a company smart wallet.
pub fn script_employer() -> BondDatum {
  BondDatum { ..datum(), employer: Script(stranger) }
}
