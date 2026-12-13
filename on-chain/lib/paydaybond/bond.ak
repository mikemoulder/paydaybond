//// The rules of a payday bond. `validators/payday_bond.ak` is a thin wrapper.
//// See `spec/paydaybond.md`.

use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/authorization
use paydaybond/types.{BondDatum}
use protocol_settings.{Params}

/// Settings can never charge more than 2% of the reserve.
pub const max_fee_bps = 200

/// Most paydays one bond can cover.
pub const max_covered = 24

/// The state token's name: unique, because `seed` can only be spent once.
pub fn bond_name(seed: OutputReference) -> AssetName {
  blake2b_256(cbor.serialise(seed))
}

/// The opening fee, rounded up so that splitting a bond never lowers it.
pub fn opening_fee(salary: Int, covered: Int, fee_bps: Int) -> Int {
  ( salary * covered * fee_bps + 9_999 ) / 10_000
}

/// The last payday after a notice. The payday already due still counts, plus
/// one more for every salary left in the reserve.
pub fn notice_until(datum: BondDatum) -> Int {
  datum.next_payday + datum.covered * datum.period
}

/// Open: the new bond is complete, funded and has paid its fee.
pub fn validate_open(
  tx: Transaction,
  policy: PolicyId,
  seed: OutputReference,
  bond_ix: Int,
  fee_ix: Int,
  params: Params,
) -> Bool {
  let name = bond_name(seed)
  expect Some(out) = list.at(tx.outputs, bond_ix)
  expect Some(fee_out) = list.at(tx.outputs, fee_ix)
  expect InlineDatum(raw) = out.datum
  expect datum: BondDatum = raw
  let fee_tag: Data = name
  and {
    !params.paused,
    params.fee_bps >= 0 && params.fee_bps <= max_fee_bps,
    list.any(tx.inputs, fn(input) { input.output_reference == seed }),
    only_minted(tx, policy, name, 1),
    out.address == address.from_script(policy),
    out.reference_script == None,
    datum.bond_id == name,
    terms_are_valid(datum, params, policy),
    // The worker is never shown a bond whose first payday has already passed.
    interval.is_entirely_before(tx.validity_range, datum.next_payday),
    holds_only_its_assets(out, policy, datum),
    reserve_in(out, datum) >= datum.salary * datum.covered,
    bond_ix != fee_ix,
    fee_out.address == params.treasury,
    fee_out.datum == InlineDatum(fee_tag),
    assets.quantity_of(fee_out.value, datum.pay_policy, datum.pay_name) >= opening_fee(
      datum.salary,
      datum.covered,
      params.fee_bps,
    ),
  }
}

/// Pay: the worker gets a full salary and the bond moves to the next payday
/// with its reserve untouched.
pub fn validate_pay(
  tx: Transaction,
  own_ref: OutputReference,
  own: Output,
  datum: BondDatum,
  bond_ix: Int,
  worker_ix: Int,
) -> Bool {
  let next = BondDatum {
    ..datum,
    next_payday: datum.next_payday + datum.period,
  }
  and {
    // Nothing is left to pay once the notice has run out.
    !notice_is_over(datum),
    continues(tx, own, next, own.value, bond_ix),
    worker_is_paid(tx, own_ref, datum, worker_ix),
  }
}

/// ClaimMissed: payday and the grace period have passed without a payment, so
/// one salary moves from the reserve to the worker.
pub fn validate_claim(
  tx: Transaction,
  policy: PolicyId,
  own_ref: OutputReference,
  own: Output,
  datum: BondDatum,
  bond_ix: Int,
  worker_ix: Int,
) -> Bool {
  let missed = and {
    !notice_is_over(datum),
    interval.is_entirely_after(
      tx.validity_range,
      datum.next_payday + datum.grace,
    ),
    worker_is_paid(tx, own_ref, datum, worker_ix),
  }
  if datum.covered > 1 {
    let next = BondDatum {
      ..datum,
      next_payday: datum.next_payday + datum.period,
      covered: datum.covered - 1,
    }
    let left = assets.add(
      own.value,
      datum.pay_policy,
      datum.pay_name,
      -datum.salary,
    )
    missed && continues(tx, own, next, left, bond_ix)
  } else {
    // The last covered salary: the bond ends and the worker gets all of it,
    // the ada deposit included.
    expect Some(paid) = list.at(tx.outputs, worker_ix)
    let everything = assets.add(own.value, policy, datum.bond_id, -1)
    and {
      missed,
      assets.match(paid.value, everything, >=),
      is_burnt(tx, policy, datum.bond_id),
    }
  }
}

/// GiveNotice: only the last payday changes, and only once.
pub fn validate_notice(
  tx: Transaction,
  own: Output,
  datum: BondDatum,
  bond_ix: Int,
) -> Bool {
  let next = BondDatum { ..datum, last_payday: Some(notice_until(datum)) }
  and {
    datum.last_payday == None,
    authorized(datum.employer, tx),
    continues(tx, own, next, own.value, bond_ix),
  }
}

/// Close: the employer may leave when every payday up to the last one is
/// settled. Before that the worker has to agree.
pub fn validate_close(
  tx: Transaction,
  policy: PolicyId,
  datum: BondDatum,
) -> Bool {
  and {
    authorized(datum.employer, tx),
    notice_is_over(datum) || authorized(datum.worker.payment_credential, tx),
    is_burnt(tx, policy, datum.bond_id),
  }
}

/// Whether every protected payday has been settled.
fn notice_is_over(datum: BondDatum) -> Bool {
  when datum.last_payday is {
    Some(last) -> datum.next_payday > last
    None -> False
  }
}

fn authorized(credential: Credential, tx: Transaction) -> Bool {
  authorization.is_authorized(credential, tx.extra_signatories, tx.withdrawals)
}

fn terms_are_valid(datum: BondDatum, params: Params, policy: PolicyId) -> Bool {
  and {
    datum.salary > 0,
    datum.covered >= 1 && datum.covered <= max_covered,
    datum.period > 0 && datum.period >= params.min_period,
    // A long grace period would make the guarantee worthless.
    datum.grace >= 0 && datum.grace <= datum.period,
    datum.last_payday == None,
    // The salary asset cannot be the bond's own state token.
    datum.pay_policy != policy,
    datum.pay_policy != assets.ada_policy_id || datum.pay_name == assets.ada_asset_name,
    credential_is_usable(datum.employer),
    datum.employer != Script(policy),
    address_is_payable(datum.worker),
    datum.worker.payment_credential != Script(policy),
  }
}

/// An address the ledger can pay. A malformed one would lock the reserve.
fn address_is_payable(addr: Address) -> Bool {
  credential_is_usable(addr.payment_credential) && when
    addr.stake_credential
  is {
    None -> True
    Some(Inline(stake)) -> credential_is_usable(stake)
    Some(_) -> False
  }
}

fn credential_is_usable(credential: Credential) -> Bool {
  when credential is {
    VerificationKey(hash) -> bytearray.length(hash) == 28
    Script(hash) -> bytearray.length(hash) == 28
  }
}

/// The salaries locked in a bond output. With an ada salary this counts the
/// whole ada balance, which also carries the ledger's minimum deposit.
fn reserve_in(out: Output, datum: BondDatum) -> Int {
  assets.quantity_of(out.value, datum.pay_policy, datum.pay_name)
}

/// A new bond holds ada, its state token and the salary asset, nothing else.
/// Extra tokens could make later transactions too large to build.
fn holds_only_its_assets(
  out: Output,
  policy: PolicyId,
  datum: BondDatum,
) -> Bool {
  list.all(
    assets.flatten(out.value),
    fn(entry) {
      let (entry_policy, entry_name, _) = entry
      or {
        entry_policy == assets.ada_policy_id,
        entry_policy == policy && entry_name == datum.bond_id,
        entry_policy == datum.pay_policy && entry_name == datum.pay_name,
      }
    },
  ) && assets.quantity_of(out.value, policy, datum.bond_id) == 1
}

/// Output `bond_ix` carries the bond on: same address, the expected datum, and
/// exactly the expected tokens with no less ada. The state token is part of the
/// value and is unique, so two bonds can never share one continuing output.
fn continues(
  tx: Transaction,
  own: Output,
  next: BondDatum,
  value: assets.Assets,
  bond_ix: Int,
) -> Bool {
  expect Some(out) = list.at(tx.outputs, bond_ix)
  let expected: Data = next
  and {
    out.address == own.address,
    out.datum == InlineDatum(expected),
    out.reference_script == None,
    assets.match(out.value, value, >=),
  }
}

/// Output `worker_ix` pays a full salary to the worker and is tagged with the
/// bond being spent, so it cannot also count for another bond.
fn worker_is_paid(
  tx: Transaction,
  own_ref: OutputReference,
  datum: BondDatum,
  worker_ix: Int,
) -> Bool {
  expect Some(out) = list.at(tx.outputs, worker_ix)
  let tag: Data = own_ref
  and {
    out.address == datum.worker,
    out.datum == InlineDatum(tag),
    out.reference_script == None,
    assets.quantity_of(out.value, datum.pay_policy, datum.pay_name) >= datum.salary,
  }
}

fn only_minted(
  tx: Transaction,
  policy: PolicyId,
  name: AssetName,
  quantity: Int,
) -> Bool {
  dict.to_pairs(assets.tokens(tx.mint, policy)) == [Pair(name, quantity)]
}

fn is_burnt(tx: Transaction, policy: PolicyId, name: AssetName) -> Bool {
  assets.quantity_of(tx.mint, policy, name) == -1
}

/// Burn: the transaction burns state tokens of this policy and mints none.
pub fn validate_burn(tx: Transaction, policy: PolicyId) -> Bool {
  tx.mint
    |> assets.tokens(policy)
    |> dict.to_pairs
    |> list.all(fn(entry) { entry.2nd < 0 })
}
