use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}

/// The value stored as `current` in the contracts-library Settings UTxO.
/// The library's typed Settings validator only accepts `Constr 0 [_]`, so every
/// parameter sits in one nested record.
pub type ProtocolSettings {
  params: Params,
}

pub type Params {
  /// Stops new bonds. It never blocks a payment, a claim, a notice or an exit.
  paused: Bool,
  /// Opening fee in basis points of the reserve. The bond validator refuses
  /// anything above its own hard cap, whatever Settings says.
  fee_bps: Int,
  /// Where the opening fee goes.
  treasury: Address,
  /// Shortest pay period a new bond may use, in milliseconds.
  min_period: Int,
}

/// Read the parameters in force from the Settings reference input.
pub fn read(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Params {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect settings: ProtocolSettings = datum.current
  settings.params
}
