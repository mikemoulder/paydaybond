# PaydayBond

**If payday is missed, the reserve pays the worker.**

PaydayBond is a salary guarantee on Cardano. An employer locks a few salaries
before work starts, then pays each salary through the bond. If a payday and its
grace period pass unpaid, anyone can trigger the payout, and it can only go to
the worker. No oracle, no committee and no dispute process.

![A worker's phone after a missed payday, with the button to claim the salary](docs/images/missed-payday.png)

## Team

**Ortiz Labs**

- Michael Ogundeji ([@mikemoulder](https://github.com/mikemoulder))

**[Open the app](https://paydaybond.pages.dev)**, live on preprod. A payday has already been missed there, and
[the reserve paid the worker](https://preprod.cardanoscan.io/transaction/a2e2dec4b0651a9cb681bdb540e2bb10b77be77ba32c751efc8244ed5f7f1750).

Contents: [the problem](#the-problem) | [how it works](#how-it-works) |
[use cases](#use-cases) | [try it](#try-it) | [business model](#business-model) |
[security](#security) | [measured costs](#measured-costs) |
[deployment](#deployment-on-preprod) | [build and test](#build-and-test)

## The problem

A remote worker lends their employer a month of work and hopes to be paid back.
If the money does not come, they are in another country with a chat history.

| | Covers a missed payday | Money locked | Who decides |
|---|---|---|---|
| Payment stream | No. It ends when the employer stops funding it | What is left in the stream | The employer |
| Escrow per job | Yes | The whole contract | Someone judges the work |
| **PaydayBond** | **Yes, up to the salaries covered** | **A few salaries** | **The date** |

## How it works

1. **Open.** The employer sets the salary, the paydays and how many to protect,
   and locks that many salaries.
2. **Pay.** Each payday the employer pays through the bond. The reserve does not
   move. Several salaries go out in one transaction.
3. **Missed?** After the grace period the reserve pays the worker. The worker, or
   anyone else, sends the claim.
4. **Leave.** The employer gives notice. The reserve stays locked until the last
   payday in the notice is settled, then goes back.

```mermaid
stateDiagram-v2
    [*] --> Open: employer locks the reserve
    Open --> Open: salary paid, reserve untouched
    Open --> Open: payday missed, reserve pays the worker
    Open --> Notice: employer gives notice
    Notice --> Notice: salary paid, or missed and claimed
    Notice --> [*]: last payday settled, reserve returns
    Open --> [*]: last covered salary claimed
    Notice --> [*]: last covered salary claimed
```

**Why there is no oracle.** A contract cannot see a bank transfer. So a payday
counts as paid only when the payment goes through the bond, in the same
transaction that moves it to the next payday. "Was it paid?" becomes a date
comparison the ledger can check by itself.

The full rules, guarantees and limits are in [the specification](spec/paydaybond.md).
The business case is in [the pitch](pitch/PaydayBond.pdf).

## Use cases

The amounts are examples. The bond works the same in ada or in any Cardano token.

**A developer in Lagos, a startup in Berlin.** Monthly salary, two salaries
locked. The startup sends the developer the bond's page before the first day. The
developer checks their own address, the amount and the dates on chain, then
starts. If the startup runs out of money in month five, two more salaries still
arrive.

**An agency with ten contractors.** Ten bonds, one for each person. Payday is one
transaction for all ten, and each payment is tied to its own bond, so nobody can
be skipped by mistake and still be marked as paid.

**A DAO with paid contributors.** Contributors know that a late or failed vote can
leave them unpaid. The contract accepts a script as the employer, so a DAO's
treasury can stand behind a bond, and a vote that stalls no longer stops this
month's salary. The app opens bonds from normal wallets only, for now.

**A domestic worker or tutor paid weekly.** Small amounts, short periods, one or
two weeks covered. The worker does not need to understand contracts. A keeper
sends the claim for them.

**A retainer.** A client pays a designer every month to stay available. If the
client goes quiet, the notice period is paid rather than argued about.

**A grant paid in stages by date.** The grantee hires people on the promise of the
next stage. The bond covers the stage that does not arrive.

**Where it does not fit:** pay that depends on the quality of the work, pay by the
hour with changing amounts, and employers who cannot lock even one salary.

## Try it

The app is hosted at **[paydaybond.pages.dev](https://paydaybond.pages.dev)**. To run
it yourself you need Node 22 and [`just`](https://just.systems). This runs against
preprod with no key and no Aiken:

```bash
just frontend        # http://localhost:5173
```

Use Lace or Eternl on preprod to send transactions. Looking at bonds needs no
wallet. One bond on the list is left unpaid on purpose, with 24 short paydays:
connect any wallet with a little test ada and make its reserve pay the worker.
To see both sides, open your own with "Every 5 minutes" as the payday.

![Three live bonds on preprod, each with its strip of protected paydays](docs/images/app.png)

**Check a bond before you start work.** Every bond has its own page, reached from
"Open its page". It shows the full worker address and, for a token, its policy id.

To use your own provider, copy `frontend/.env.example` to `frontend/.env` and set
a Blockfrost project id or a Koios token.

## Business model

**The employer pays 1% of the reserve, once, when the bond opens.** The contract
collects it in the opening transaction, so there is no billing and no bad debt.
The fee is a setting, and the script itself refuses anything above 2%. Claims cost
the worker nothing beyond the network fee.

| One bond (example) | |
|---|---|
| Salary | $1,500 |
| Salaries locked | 2 |
| Reserve | $3,000 |
| **Fee at 1%** | **$30** |

**Why an employer pays it.** $30 buys a promise that a candidate can check before
accepting. For a small company nobody has heard of, that is cheaper than offering
a higher salary or paying a month in advance.

| Yearly, by bonds opened | 1,000 | 1,400 | 5,000 |
|---|---|---|---|
| Fees at $30 | $30,000 | $42,000 | $150,000 |
| Security audit (assumed) | $30,000 | $30,000 | $30,000 |
| Running costs, $1,000 a month (assumed) | $12,000 | $12,000 | $12,000 |
| **Result, before salaries** | **-$12,000** | **$0** | **$108,000** |

These are assumptions, not a forecast. Costs stay flat as bonds grow because the
chain does the custody and the payouts. A year without an audit breaks even at
400 bonds.

**The weak point, and the answer to it.** The fee is charged once per bond, so
someone who stays two years brings in $30. Growth has to come from new bonds. That
points at partners who hire in volume: staffing agencies, payroll platforms and
DAOs. They can open bonds through [the off-chain library](off-chain/src/bond.ts),
and many of their hires are new each year.

**What we will not do.** We will not let outsiders fund reserves for a yield until
fake workers can be ruled out. An employer could invent a worker, miss a payday
and take the lenders' money.

## Security

The rules are in one file, [`bond.ak`](on-chain/lib/paydaybond/bond.ak). What an
attacker might try, and what stops it:

| Attack | Why it fails | Also tried on a live node |
|---|---|---|
| Employer takes the reserve and leaves | Close needs the notice to have run out, or the worker's signature | Yes |
| One payment used to settle two bonds | Each payment carries the reference of the bond it settles | Yes |
| Claimer sends the salary to themselves | The payment must be at the worker's address in the bond | Yes |
| Claim before the grace period ends | The transaction must prove its earliest time | Yes |
| Change the worker while paying | The next state is rebuilt on chain and compared whole | Yes |
| Pay one unit less than the salary | Checked against the bond's own amount | Yes |
| Take some of the reserve during a claim | The remaining value is checked too | Contract tests |
| Fake bond at the real address | No state token, so it is not a bond | Contract tests |
| Raise the fee or pause to trap money | Settings are read only at opening, and the fee is capped | Contract tests |
| Fill a bond with junk so it cannot be spent | Opening refuses extra tokens, scripts and odd addresses | Contract tests |

**The person who holds the Settings key** can pause new bonds and set the fee for
new bonds, within the cap. They cannot touch a live bond.

**The keeper** claims missed paydays without being asked. It needs no permission
and is trusted with nothing, because a claim can only pay the worker:

```bash
just -f off-chain/Justfile bond keeper 60     # look every minute
```

On preprod [one keeper transaction](https://preprod.cardanoscan.io/transaction/58fea5f1039144002b775b209d7c7d413ef7de14c072b7377ce7ec7ab736f125)
claimed two missed paydays for two different workers.

## Measured costs

Built against a live local node (Yaci DevKit). Fees are in ada.

| Bonds in one transaction | Payroll fee | Fee per salary | Claim fee |
|---|---|---|---|
| 1 | 0.453 | 0.453 | 0.459 |
| 5 | 0.611 | 0.122 | 0.637 |
| 10 | 0.841 | 0.084 | 0.891 |

Opening a bond costs 0.480 in network fees. Sixteen bonds fitted in one
transaction, which is as many as were tried.

## Build and test

```bash
just build           # contract, off-chain library and app
just test            # contract tests, unit tests, then a full run on a local node
```

`just build` and `just test` also need [Aiken](https://aiken-lang.org) 1.1.24.
The local node run uses [Yaci DevKit](https://devkit.yaci.xyz) and is skipped,
with a message, if it is not installed. `CARDANO_INIT_REQUIRE_DEVNET=1 just test`
makes a missing devnet a failure. The whole run takes about eight minutes, because
the devnet test waits for real paydays to pass.

| Suite | Count | Covers |
|---|---|---|
| Contract | 75 | Every action with one attack at a time, plus 8 property tests. One walks bonds through random histories of paid and missed paydays |
| Off-chain | 30 | Datum encoding, terms, status, Settings, provider setup, the keeper |
| Devnet | 5 | Whole bond lives on a node: paid, missed, claimed, batched, ended, paid in a token. Hostile transactions built by hand and refused by the compiled script |

## Deployment on preprod

<!-- deployment:start -->
| | |
|---|---|
| Bond script address | `addr_test1wpd0gr0ajzwvp43tejj9m7juln78ww4cw09vpjs730yk3pcf9cqky` |
| Bond policy id (same as its script hash) | `5af40dfd909cc0d62bcca45dfa5cfcfc773ab873cac0ca1e8bc96887` |
| Settings script address | `addr_test1wq3kupa4q2wxdnyftehznlmsd7lk4g8v782xyvt5p4cmuag4tcr88` |
| Settings policy id | `236e07b5029c66cc895e6e29ff706fbf6aa0ecf1d46231740d71be75` |

One bond's life on preprod, with a three minute pay period. The same test wallet
plays employer and worker in this one.

| Step | Transaction |
|---|---|
| Settings launched | [`1c5281d4`](https://preprod.cardanoscan.io/transaction/1c5281d4d52156240b1286a75435e24add34fbeb949c6e05b2cae372953149f4) |
| Bond opened, two salaries locked | [`530672c1`](https://preprod.cardanoscan.io/transaction/530672c151303f670d8f06a2560181855913820f68597f3a8cff8d56b14b7159) |
| Salary paid on time, reserve untouched | [`f38c4985`](https://preprod.cardanoscan.io/transaction/f38c4985374b8ea8fe86cf5e9416e7e0fa39777ac0d0d6a6ca1e07d7b95b87a1) |
| Payday missed, reserve paid the worker | [`a2e2dec4`](https://preprod.cardanoscan.io/transaction/a2e2dec4b0651a9cb681bdb540e2bb10b77be77ba32c751efc8244ed5f7f1750) |
| Keeper claimed two bonds at once | [`58fea5f1`](https://preprod.cardanoscan.io/transaction/58fea5f1039144002b775b209d7c7d413ef7de14c072b7377ce7ec7ab736f125) |
<!-- deployment:end -->

## Cardano tools used

- **[cardano-init](https://github.com/input-output-hk/cardano-init)** generated
  the project. It is the first commit.
- **[contracts-library](https://github.com/input-output-hk/contracts-library)**:
  a `Settings` instance holds the pause flag, the opening fee, the treasury and
  the shortest pay period. Every opening reads it as a reference input
  ([on chain](on-chain/lib/protocol_settings.ak),
  [off chain](off-chain/src/settings.ts)). Employer and worker signatures go
  through its `authorization` module, so the contract also accepts a
  script as employer, such as a multisig or a DAO.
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
