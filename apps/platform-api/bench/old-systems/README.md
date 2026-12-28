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

## Each rule against its code (OLD-3)

`rules.json` holds 60 rules that somebody could have written from the code of `policy-demo`, by hand, each with the lines it rests on.
15 of them are wrong on purpose: another number, a turned condition, a missing exception, the wrong side of a limit. `rules.ts` gives
them to the agents as the product does: the code around the lines, the batches, a reader with an empty memory, another agent that writes
a wrong one again, and at most three rounds.

`rules-check.json` holds 28 rules of six other made-up systems (`bank-demo`, `payroll-demo`, `laden-demo` in German, `billing-demo`,
`shop-demo`, `platforms-demo`: COBOL, RPG, PL/I, PL/SQL, TypeScript, ABAP, Apex), 10 of them wrong. They were written after the prompts were
finished, and **nothing was tuned on them**.

```sh
cd apps/platform-api
ANTHROPIC_API_KEY=... bun bench/old-systems/rules.ts --model <model> --prices <in>,<out> [--rules rules-check.json] [--show]
```

The targets are 13 of the 15 found by the first reader, at most 3 of the 45 right ones called wrong, and 95 % that agree in the end.

### Measured on 2026-12-28

| | `rules.json`, `deepseek-flash` | `rules-check.json`, `deepseek-flash` | `rules-check.json`, `deepseek-v4-pro` |
|---|---|---|---|
| Rules, wrong on purpose | 60, 15 | 28, 10 | 28, 10 |
| **Wrong ones found by the first reader** | **15 of 15** | **9 of 10** | **9 of 10** |
| **Right ones called wrong or not whole** | **2 of 45** | **1 of 18** | **1 of 18** |
| **Agree with the code in the end** | **60 of 60** | **28 of 28** | **28 of 28** |
| For a person | 0 | 0 | 0 |
| Tokens in, out | 87,069, 204,361 | 39,838, 68,929 | 37,813, 104,088 |
| Cost, and for one rule | US$0.14, US$0.0023 | US$0.05, US$0.0017 | US$0.23, US$0.0083 |

How to read this:

- **The 60 rules were used to improve the prompt.** With the first wording all 15 were found too, but only 42 of the 60 agreed in the end
  and 18 went to a person, nearly all because the days between two dates come from a routine (`DATEDAYS`, `DATEMON`) whose code is in no
  file. A reader now takes such a routine at what its name and its use say, and asks only when they do not say it.
- With the first wording a rule also grew with each round, by what other steps do and by slips of the program (a total that
  nobody clears, a last record that is read twice). Both are now no fault of a rule; the reader names a slip beside it.
- **The one that was not found** says that a change of a salary is kept with the day and the old salary; the code keeps who
  changed it as well. Both models missed it.
- The right ones that were doubted leave out something that is true: that only a contract in force gets a bonus, that a list can be asked
  for one category. The third one (both parents have to sign under 18) came back with two rules beside it in the same sentence,
  which agrees with the code and is worse to read. People see such words as a suggestion.
- "Agree in the end" is what another reader says. Read by hand, the new words of all 24 wrong rules that were found say what the code does; one is
  clumsy ("a discount of -40 percent").
- Two models of one vendor were measured. The numbers of another one can be quite different: measure it before a large run.

## Where code and handbook differ (OLD-4)

`infra/dev/fixtures/policy-demo-handbook.md` is an old handbook of the same life insurer, written for this. `handbook.json` holds the 60
rules of `policy-demo` as its code decides them, and what the handbook says of each, planned by hand before a model saw it:

| | |
|---|---|
| Another number or value | 12 |
| Another field or condition | 10, 4 of them because the handbook does not mention a condition |
| Another date or period | 6 |
| Only in the code | 7 |
| Only in the handbook | 5 |
| The same, in other words or units ("the first two years" and "24 months", "1.35 times" and "35 percent more") | 25 |

`handbook.ts` runs the whole comparison of the product with it, both directions, with its queue and its database. So it needs a PostgreSQL of this
machine (`TEST_DATABASE_URL`, as the integration tests). One thing is another: the agent has no tools here, so the first direction gets the
documents in its question instead of reading them.

```sh
cd apps/platform-api
TEST_DATABASE_URL=... ANTHROPIC_API_KEY=... bun bench/old-systems/handbook.ts --model <model> --prices <in>,<out> [--show]
```

The targets are 35 of the 40 differences found, 32 with the right kind, and no quote that does not stand in the handbook.

### Measured on 2026-12-28

| | `deepseek-flash` |
|---|---|
| **Found** | **40 of 40** |
| **With the right kind** | **37 of 40** |
| Rules that say the same, called different | 0 of 25 |
| Other differences shown | 6 |
| Conditions that the handbook does not mention, named | 4 of 4 |
| **Quotes that do not stand in the handbook** | **0** |
| Questions, tokens in, out | 3, 13,448, 49,863 |
| Cost | US$0.03 |

How to read this:

- **The three with another kind** are planned as "only in the code", and the model found a sentence near them: that a new contract counts as paid
  up to its first day, and two rules about who gets a reminder. One can see them either way.
- **The six others** are sentences of the handbook that are no rules of a program, such as "The customer gets the papers by post." They
  are listed under "Only in the handbook", where a person decides them.
- Without the documents in the question, when only the second direction finds something, it was 35 of 40, 34 with the right kind.
- No prompt was changed after the first run. It is one handbook of eight pages and one model: a scanned one, or one of 300 pages, can be quite different.

## Another word, and the grammar after it (OLD-6)

`words.json`: 50 sentences in English, German and French, all with a word that is exchanged. In German and French the new word has another
gender than the old one, so articles, adjectives and pronouns have to follow. 20 of them, all in English, are right as soon as the word is
exchanged; an agent reads those as well and must leave them alone.

`words.ts` exchanges the words as the product does, asks with the product's own words, and takes the answers through the product's own check
(only small words may change, no name, no number). Then another model judges each sentence alone, and also the one from before: a mistake
that stood there already is not of the exchange. It ends with an error when more than 2 of 50 read badly.

```sh
cd apps/platform-api
ANTHROPIC_API_KEY=... bun bench/old-systems/words.ts --model <model> --prices <in>,<out> --reader <model> --reader-prices <in>,<out> [--show]
```

### Measured on 2026-12-28

| | `deepseek-flash`, judged by `deepseek-v4-pro` |
|---|---|
| **Read badly afterwards** | **0 of 50** |
| Put in order by the model | 30 |
| Right as the program wrote them | 20 |
| Left to a person | 0 |
| Cost, with the judge | US$0.07 |

How to read this:

- The first run had 4 of 50. One was real: "Zieht der Kunde um, so bleibt seine Police bestehen" got "die Person … sein Vertrag". The prompt now
  names pronouns further on in the sentence. Three stood in the sentences of the list before the exchange, and are repaired there.
- The sentences are written for this list. It is one model as writer and one as judge; no person who speaks French has read them.

The same in the running application, with runner containers and `deepseek-flash`:

| | Exchange: 120 German rules, "Police" to "Vertrag" | Written again: 36 English rules, each read beside its code |
|---|---|---|
| The trial, ten rules | US$0.0011 | US$0.0044 |
| The rest | US$0.0091 | US$0.0095 |
| Texts | 120 of 120 read well | 9 stay as they are, 27 go to a person: the code says other numbers, and it does |

From these runs come the numbers in `src/specs/word-changes/estimate.ts`; `estimate.test.ts` holds them to a quarter of what the rest cost.

## A real program through all steps (epic OLD, #1864)

The other measurements use code that was written for them. This one puts a program that people have worked with for years through the steps of
the page in the running application, with runner containers and `deepseek-flash`: SQL-Ledger 3.0.8, an accounting program in Perl under the GPL,
as the Ubuntu archive has it. Three of its modules (invoices, payments, reconciliation) and two files with the tables: 5 files, 3,489 lines.
Nothing of it is in this repository.

| Step | What came | Time | Cost |
|---|---|---|---|
| Read and sort | 36 pieces. 22 needed a third agent, none a person. 98 % of the lines are about the business | 3 min | US$0.06 |
| Write | 3 features and 3 designs, 73 rules: 60 with a number and lines of code, 13 sentences without | 14 min | US$0.22 |
| Check | 56 of 60 agree with their code, 13 of them after they were written again. 4 wait for a person | 10 min | US$0.19 |
| Publish | Pages 22 kB, Excel 30 kB, PDF 123 kB with 12 pages, JSON 98 kB | seconds | none |
| **Together** | With the time until somebody accepted the documents | **28 min** | **US$0.47** |

How to read this:

- **The check finds real mistakes.** One rule said that a price with tax included is divided by 1 plus the rate of the account. The code adds up
  the rates of all accounts first. The rule was written again, and says so now.
- **Ten rules that chance picked, read beside the code** by the agent that made this measurement, not by a person who knows accounting: nine are
  right. One makes a single amount of two, the difference of the rate and the gain or loss.
- **The steps Compare and Experts were not measured.** There is no old handbook for this program. The grades of the sample came from a script,
  only to have a figure in the files.
- The server sent the first proposals back three times, because rules named no lines of code. That is what it is there for.
- **What it showed about the application** and is repaired: the estimate for sorting was five to fifty times too high, because it rested on small
  pieces (`src/specs/code-sorts/estimate.ts`); the check did not say that 13 rules name no lines of code; the published files did not say that
  an expert called a rule wrong; a goal that is missed with every rule graded was told as "at most".
