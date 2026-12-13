# Payday bond

An employer locks a few salaries as a reserve. Salaries are paid through the
bond as usual. If a payday and its grace period pass without a payment, anyone
can make the reserve pay the worker.

## Why no oracle is needed

A contract cannot see a bank transfer, so it cannot know that a salary was paid
somewhere else. The bond avoids the question. A payday counts as paid only when
the payment goes through the bond, in the same transaction that moves the bond to
its next payday. "Was it paid?" is then a plain comparison between the bond's
next payday and the transaction's validity range.

## State

One UTxO per bond, at the script's address without a stake part. It holds:

- a state token, minted once, named `blake2b_256(cbor(seed))` for a seed UTxO
  spent at opening;
- the reserve: `salary * covered`, in ada or one native token;
- an ada deposit (3 ada in the off-chain library).

| Field | Meaning |
|---|---|
| `bond_id` | Name of the state token |
| `employer` | Key or script that may give notice and close |
| `worker` | Address every salary goes to. It never changes |
| `pay_policy`, `pay_name`, `salary` | What one payday is worth |
| `period`, `grace` | Time between paydays, and extra time to pay. `grace <= period` |
| `next_payday` | The payday that has to be settled next |
| `covered` | Salaries left in the reserve, 1 to 24 at opening |
| `last_payday` | Set once, by a notice |

All times are POSIX milliseconds.

## Actions

| Action | Who | When | Effect |
|---|---|---|---|
| Open | Anyone, as employer | Not paused, before the first payday | Mints the token, locks the reserve, pays the opening fee |
| Pay | Anyone | Until the notice has run out | Worker gets a salary. `next_payday` moves one period. Reserve untouched |
| ClaimMissed | Anyone | After `next_payday + grace` | Worker gets a salary from the reserve. `covered` drops by one |
| ClaimMissed, last one | Anyone | Same | Worker gets the rest, deposit included. Token burnt, bond ends |
| GiveNotice | Employer | Once | `last_payday = next_payday + covered * period` |
| Close | Employer | `next_payday > last_payday`, or the worker signs too | Reserve returns. Token burnt |

Late payment is allowed: an employer who pays after the grace period but before
anyone claims has still settled that payday.

## What the validator enforces

1. **The reserve leaves in three ways only**: to the worker after a missed payday,
   to the employer after a notice has run out, or with both signatures.
2. **One salary settles one bond.** Each payment output carries the bond's
   `OutputReference` as its inline datum. Two bonds spent together need two
   payments, even for the same worker and the same amount. This is what makes
   batch payroll safe.
3. **Terms cannot change.** The next datum is rebuilt on chain and compared whole.
4. **A bond is complete when it appears.** Opening checks the reserve, the terms,
   the address and the fee. An output at the address without the state token is
   not a bond.
5. **Settings cannot reach a live bond.** Only Open reads Settings. A pause stops
   new bonds and nothing else, and the fee is capped at 2% in the script.
6. **A bond stays spendable.** Opening rejects malformed credentials, pointer
   addresses, extra tokens and reference scripts, which could make the worker
   unpayable or the UTxO too costly to spend.

## Settings

The bond reads a `Settings` instance of IOG's contracts-library as a reference
input at opening. Its value is:

```
ProtocolSettings { params: Params { paused, fee_bps, treasury, min_period } }
```

A change is proposed, then applied after a delay chosen at launch.

## Limits

- **A late claim can still be lost to a late payment.** Both pay the worker the
  same salary, so the worker does not lose by it.
- **Someone has to send the claim.** The contract cannot start a transaction. The
  worker can, anyone else can, and the keeper (`off-chain/src/keeper.ts`) does it
  unasked for as long as somebody runs one.
- **Protection is as deep as the reserve.** Two covered salaries protect two
  missed paydays. After that the bond is over.
- **The bond does not judge work.** It guarantees that an agreed salary arrives.
  Disputes about the work itself are outside it.
- **Payments outside the bond do not count.** An employer who pays by bank
  transfer has still missed the payday here.
- **Reserves are the employer's own money.** Outside lenders are left out on
  purpose: an employer could invent workers and drain them.
- **The contract and the contracts-library are unaudited.** Use test ada only.

## Tests

`on-chain/validators/payday_bond.test.ak` starts from a valid transaction for
each action and changes one thing at a time. Property tests cover random salaries,
paydays and fees, and walk bonds through random histories of paid and missed
paydays. `off-chain/src/bond.integration.test.ts` runs whole bond lives on a local
node and hands the compiled script hostile transactions built without the library.
