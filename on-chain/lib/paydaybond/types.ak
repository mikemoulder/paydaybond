use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

/// The state of one payday bond. It sits in a single UTxO that also holds the
/// bond's state token and the reserve. Times are POSIX milliseconds.
pub type BondDatum {
  /// Name of the state token. It is unique per bond.
  bond_id: AssetName,
  /// Who may give notice and take the reserve back after it. A key signs; a
  /// script (for example a company smart wallet) is invoked.
  employer: Credential,
  /// Where every salary goes, paid on time or taken from the reserve.
  worker: Address,
  /// The asset salaries are paid in. An empty policy means ada.
  pay_policy: PolicyId,
  pay_name: AssetName,
  /// Amount due every payday.
  salary: Int,
  /// Time between two paydays.
  period: Int,
  /// How long after payday the worker waits before the reserve pays.
  grace: Int,
  /// The oldest payday that is not settled yet.
  next_payday: Int,
  /// Number of salaries left in the reserve.
  covered: Int,
  /// Set by a notice: the last payday the bond protects.
  last_payday: Option<Int>,
}

pub type MintAction {
  /// Open a bond: spend `seed`, mint its state token, lock the reserve at
  /// output `bond_ix` and pay the fee at output `fee_ix`.
  Open { seed: OutputReference, bond_ix: Int, fee_ix: Int }
  /// Burn the state token. The spending rules decide when that is allowed.
  Burn
}

pub type SpendAction {
  /// Settle the next payday with fresh money. Anyone may pay.
  Pay { bond_ix: Int, worker_ix: Int }
  /// Settle a missed payday from the reserve. Anyone may trigger it: the money
  /// can only go to the worker.
  ClaimMissed { bond_ix: Int, worker_ix: Int }
  /// The employer announces the last payday the bond will protect.
  GiveNotice { bond_ix: Int }
  /// The employer takes the reserve back, after the notice has run out or with
  /// the worker's agreement.
  Close
}
