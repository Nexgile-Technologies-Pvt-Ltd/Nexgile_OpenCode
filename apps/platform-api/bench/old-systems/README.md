# Measurements for the old systems page

How well a real model does what the page **What the old system does** builds on (epic OLD, #1864). The prompts, the batches
and the way answers are joined are those of the product; only the queue and the database are left out.

## Business or technical (OLD-2)

`pieces.json` holds 200 pieces of code sorted by hand: the repository, the file, the piece and what it is. The code is that
of three made-up old systems in `infra/dev/fixtures`, all written for this repository, none taken from anybody:

| Repository | What it is | Pieces |
|---|---|---|
| `policy-demo` | A life insurer: COBOL, copybooks, jobs, assembler, a customer portal in Java | 159 |
| `bank-demo` | A savings bank: COBOL, PL/I, RPG, DDS, CL, assembler, screens, jobs | 29 |
| `payroll-demo` | A payroll: COBOL, a job, PL/SQL, a feed | 12 |

They were sorted by reading the code with the meaning of the three words that the prompts give (`MEANING` in
`packages/spec-model/src/code-kinds.ts`), before a model saw them. The rules for the close cases:

- Data of a program is `technical` when it holds layouts, switches and work fields only, `mixed` when a rate, a limit or the
  meaning of a code stands beside them, `business` when it holds nothing else.
- A piece that only calls other pieces is `technical`, also when it stops after the first refusal.
- Taking the next record is `technical`, also with a condition that says which records are still open.
- A piece that decides and writes down what it decided is `business`; one that also opens, closes, checks error codes, commits or
  goes on to the next record is `mixed`.

`check.json` holds 111 more pieces, of seven other made-up systems (`billing-demo`, `shop-demo`, `laden-demo`, `jsp-demo`,
`platforms-demo`, `dotnet-demo`, `rules-demo`: TypeScript, Java, JSP, .NET, ABAP, Apex, COBOL). They were sorted after the
prompts were finished and before a model saw them, and **nothing was tuned on them**.

```sh
cd apps/platform-api
ANTHROPIC_API_KEY=... bun bench/old-systems/kinds.ts --model <model> --prices <in>,<out> [--strong <model> --strong-prices <in>,<out>] [--pieces check.json] [--show]
```

Only a key of your own counts, never one of a customer: the pieces are sent to the vendor. The targets are 92 % of the
settled pieces right, and under 2 % of the pieces with a rule called technical. The cost for 100,000 lines is worked out
from what these pieces cost. `--keep <folder>` keeps the answers, so that a run that broke off is not paid for twice.

### Measured on 2026-12-28

`deepseek-flash` for the first two looks, `deepseek-v4-pro` for the third:

| | `pieces.json` | `check.json` |
|---|---|---|
| Pieces | 200 | 111 |
| First look alone right | 96.5 % | 87.4 % |
| Second look alone right | 97.5 % | 88.3 % |
| Settled by two, by three, for a person | 194, 3, 3 | 103, 7, 1 |
| **Right among the settled ones** | **98.0 %** (193 of 197) | **88.2 %** (97 of 110) |
| Right about whether there is a rule in it | 98.0 % | 91.8 % (101 of 110) |
| **Business or mixed called technical** | **1.4 %** (1 of 72) | **0 %** (0 of 36) |
| Tokens in, out | 69,038, 138,832 | 34,919, 106,905 |
| Cost, and worked out for 100,000 lines of code | US$0.13, US$8.83 | US$0.10, US$14.41 |

How to read this:

- **The 200 pieces were used to improve the prompts.** With the first wording 90.5 % were right and 2.8 % of the rules were lost.
  The models called reading a record "a task for the machine" and the loop that picks the rows of an amount "technical", so
  `MEANING` now says what both are.
- **Three of the 200 were sorted wrongly by hand** and were corrected after that first run, because they went against the rules above:
  `HRFEED.cbl TAKE-OVER` (writes alone: technical), `SURREND1.cbl` (its data has codes with a meaning: mixed) and
  `ClaimService.report` (writes down what it decided: business). With the labels as they were first, the same answers are 96.4 % right, and
  2.8 % (2 of 72) of the rules are lost.
- **On code that nothing was tuned on it is less good, on the safe side.** No rule was lost, but the target of 92 % is missed:
  the models see a rule where the hand saw none, such as a session that ends after 30 minutes, the categories of a product or the order of a list. Such a
  piece costs a rule that somebody deletes.
- One model was measured, of one vendor. The numbers of another one can be quite different: measure it before a large run.
