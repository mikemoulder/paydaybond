use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction, find_input}
use paydaybond/bond
use paydaybond/types.{
  BondDatum, Burn, ClaimMissed, Close, GiveNotice, MintAction, Open, Pay,
  SpendAction,
}
use protocol_settings

/// Payday bonds. One script is both the policy of the state tokens and the
/// address of the bonds. It is tied to one contracts-library Settings instance.
validator payday_bond(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(action: MintAction, policy: PolicyId, tx: Transaction) {
    when action is {
      Open { seed, bond_ix, fee_ix } -> {
        let params = protocol_settings.read(
          tx,
          settings_policy,
          settings_token_name,
        )
        bond.validate_open(tx, policy, seed, bond_ix, fee_ix, params)
      }
      Burn -> bond.validate_burn(tx, policy)
    }
  }

  spend(
    datum: Option<BondDatum>,
    action: SpendAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    expect Some(own_input) = find_input(tx.inputs, own_ref)
    let own = own_input.output
    expect Script(policy) = own.address.payment_credential
    // Only a bond opened through `Open` carries the state token. Anything else
    // sent to this address is not a bond and is not protected.
    expect assets.quantity_of(own.value, policy, datum.bond_id) == 1
    when action is {
      Pay { bond_ix, worker_ix } ->
        bond.validate_pay(tx, own_ref, own, datum, bond_ix, worker_ix)
      ClaimMissed { bond_ix, worker_ix } ->
        bond.validate_claim(tx, policy, own_ref, own, datum, bond_ix, worker_ix)
      GiveNotice { bond_ix } -> bond.validate_notice(tx, own, datum, bond_ix)
      Close -> bond.validate_close(tx, policy, datum)
    }
  }

  else(_) {
    fail
  }
}
