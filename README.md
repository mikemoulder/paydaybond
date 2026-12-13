# PaydayBond

**If payday is missed, the reserve pays the worker.**

PaydayBond is a salary guarantee on Cardano. An employer locks a few salaries
before work starts, then pays each salary through the bond. If a payday and its
grace period pass unpaid, anyone can trigger the payout, and it can only go to
the worker. No oracle, no committee and no dispute process.

![A worker's phone after a missed payday, with the button to claim the salary](docs/images/missed-payday.png)

## Team

- Michael Ogundeji ([@mikemoulder](https://github.com/mikemoulder))

## Who it is for

Remote workers and contractors paid in ada or a Cardano token by someone they
have never met. Today they work a month first and hope. A payment stream does not
fix that, because it stops when the employer stops funding it. Escrow locks the
whole contract and needs someone to judge the work. A bond locks only a few
salaries, and only a missed date can move them.

## How it works

1. **Open.** The employer sets the salary, the paydays and how many to protect,
   and locks that many salaries.
2. **Pay.** Each payday the employer pays through the bond. The reserve does not
   move. Several salaries go out in one transaction.
3. **Missed?** After the grace period the reserve pays the worker. The worker, or
   anyone else, sends the claim.
4. **Leave.** The employer gives notice. The reserve stays locked until the last
   payday in the notice is settled, then goes back.

The full rules, guarantees and limits are in [the specification](spec/paydaybond.md).
The business case is in [the pitch](pitch/PaydayBond.pdf).

## Try it

You need Node 22 and [`just`](https://just.systems). This runs the app against
preprod with no key and no Aiken:

```bash
just frontend        # http://localhost:5173
```

Use Lace or Eternl on preprod to send transactions. Looking at bonds needs no
wallet. Pick "Every 5 minutes" as the payday to watch a missed payday happen.

To use your own provider, copy `frontend/.env.example` to `frontend/.env` and set
a Blockfrost project id or a Koios token.

## Build and test

```bash
just build           # contract, off-chain library and app
just test            # contract tests, unit tests, then a full run on a local node
```

`just build` and `just test` also need [Aiken](https://aiken-lang.org) 1.1.24.
The local node run uses [Yaci DevKit](https://devkit.yaci.xyz) and is skipped,
with a message, if it is not installed. `CARDANO_INIT_REQUIRE_DEVNET=1 just test`
makes a missing devnet a failure. The whole run takes about six minutes, because
the devnet test waits for real paydays to pass.

| Suite | Count | Covers |
|---|---|---|
| Contract | 71 | Every action, with one attack at a time, plus 4 property tests |
| Off-chain | 21 | Datum encoding, terms, status, Settings |
| Devnet | 3 | Whole bond lives on a node: paid, missed, claimed, batched, ended |

## Deployment on preprod

<!-- deployment:start -->
Not deployed yet.
<!-- deployment:end -->

## Cardano tools used

- **[cardano-init](https://github.com/input-output-hk/cardano-init)** generated
  the project. It is the first commit.
- **[contracts-library](https://github.com/input-output-hk/contracts-library)**:
  a `Settings` instance holds the pause flag, the opening fee, the treasury and
  the shortest pay period. Every opening reads it as a reference input
  ([on chain](on-chain/lib/protocol_settings.ak),
  [off chain](off-chain/src/settings.ts)). Employer and worker signatures go
  through its `authorization` module, so an employer can also be a script, such
  as a multisig or a DAO.
- **[Aiken](on-chain)** for the validator, **[Mesh](off-chain)** for transactions,
  **[Yaci DevKit](devnet)** for the local node.

## Layout

```
on-chain/    The validator and its tests
off-chain/   Transaction library and command line
frontend/    The app
devnet/      Local node run used by `just test`
blueprint/   Compiled contract, committed so the app builds without Aiken
deployments/ Public details of the preprod deployment
spec/        The specification
pitch/       The pitch, as PDF
```

## Command line

```bash
cp off-chain/.env.example off-chain/.env     # then add a test wallet's seed words
just -f off-chain/Justfile settings-init     # launch the protocol
just -f off-chain/Justfile bond              # list every command
```

## Status

A hackathon build for testnet. Neither this contract nor the contracts-library
has been audited. Do not use it with real money.
