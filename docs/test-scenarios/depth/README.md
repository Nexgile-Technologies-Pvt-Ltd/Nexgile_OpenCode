# Two made-up products with planted mistakes

To say "the agent found 17 of 20 mistakes", somebody must know the 20. This folder holds two products that we made up, the
mistakes that we hid in them, and the sheet that names each one with its file and line (issue #2232, plan #2219).

**Everything here is made up:** companies, people, addresses, amounts and code. Every email address ends in `.test`, and every
card number is a published test number. Nothing of it reaches a customer.

- **Invoice approval** (`invoice`): a new product without a line of code. Tarnbeck Instruments wants one place for its
  invoices, and wrote down what it wants.
- **Quillfern** (`shop`): a shop for plants that exists: code, history, a handbook, an interview and tickets, which do not
  always agree.

## Use it

```sh
bun run specs:depth load invoice        # puts a product into a project of the local stack
bun run specs:depth load shop
bun run specs:depth check               # opens every place of the answer sheet and compares the words
bun run specs:depth shop-code <folder>  # the shop as a Git repository of 60 commits, in a new folder
bun run specs:depth                     # all commands
```

What is counted of a specification that an agent wrote from this, and how: [numbers.md](numbers.md). What happens with the
numbers every night, and before a release: [nights.md](nights.md).

What people walked through from start to end, and what they found: [a new product](walks/new-product.md),
[an existing product](walks/existing-product.md), [a year of a finished product](walks/change.md), [a very large product](walks/large-product.md) and
[a night with a real model, measured](walks/measured.md). At the end of the plan [all 159 functions](walks/all-functions.md) were walked once more, each
with its state, its day and a picture; [the page for the owner](walks/for-the-owner.md) says in five minutes what came of it.

The shop runs on its own: `docker compose up` in [`infra/dev/fixtures/depth-shop`](../../../infra/dev/fixtures/depth-shop/README.md),
then http://localhost:8800 and http://localhost:8801. What to do there stands on the first page of the handbook.

### Load a product into a project

```sh
bun run oss:harness up          # or: bun run local:dev --detach --local-db
bun run specs:depth load shop
```

`load` makes the project when it is not there, puts the files into Knowledge, and prints the address. For the shop it also
puts the code into the made-up GitHub, has the agent read it, and the 40 tickets into the made-up Jira. All of it is connected
to the project as people would connect it. It takes about ten seconds.

| Option | What it does |
| --- | --- |
| `--project=SHC` | Another project than `INV` or `SHOP`, by its key. |
| `--name="Quillfern again"` | The name of a project that it makes. |
| `--org=globex-dev` | Another organisation than `acme-dev`, by its slug. |
| `--as=admin@acme.test` | Who does it: somebody who may connect repositories. Without it, the owner. |
| `--host=bitbucket` | The code goes to the made-up Bitbucket. Without it, GitHub where it runs, else Bitbucket. |
| `--without=meeting-10-december.vtt` | Leaves files out, separated by commas. The next load without this option adds them: a meeting that comes later. |
| `--features` | Also adds the features of the answer sheet as pages without text, as a project has them once somebody approved their list. |

- **Loading again adds only what is missing.** A file that somebody changed in Knowledge and a repository with other commits
  stay as they are, and `load` says so (`left alone: ...`). For the material of today, take a new project. An organisation has one
  repository `quillfern-<organisation>/quillfern-shop`, which all its projects share.
- **It works on this machine only.** It asks every host first. When one does not answer it says which, and loads nothing.
- **Sometimes the agent cannot read the code yet**, and `load` says why: `local:dev` has no runners, they do not reach the made-up
  Bitbucket, or as many run already as the plan of the organisation allows. Everything else is there all the same.
- In a program: `loadProduct({ product: 'shop', project: 'SHC' })` of
  [`scripts/specs-depth/material/load.ts`](../../../scripts/specs-depth/material/load.ts) does the same and returns the ids.

### The history of the shop as finished work

```sh
bun run specs:depth load shop --project=SHF --features
bun run specs:depth past-work --project=SHF --start    # costs about 4 cents with a real model
```

`past-work` prints the [finished items and phases](../../specs/work-items.md#the-work-that-is-already-done) that the agent made of the
60 commits, beside [`shop-history.json`](shop-history.json). That sheet says for each commit which feature it belongs to, or that nobody outside
of the team would notice it, and where the four phases begin and end. It was written before a model had read the history. A phase counts
as found when more than half of its commits are in one phase that stands for no other one. What somebody took out by hand on the page counts
as told, because the agent told it. `--start` reads what is new, `--again` everything. The switch
`specs.full_depth` has to be on.

`bun run specs:depth long-history <folder>` makes a repository of 20,000 merged pull requests over twelve years, with reverts, releases and
versions raised by a robot, in about ten seconds: to measure how long a history takes and what it costs. `--merges=1000` makes a shorter one.

Without a model, made-up phases and items are there in a second, for the [page](../../specs/work-items.md#the-page) and the board (from `apps/platform-api`; the project
has a connected repository):

```sh
bun --env-file=../../infra/.env.local scripts/seed-past-work.ts --org acme-dev --project SHF --items 1000
```

**Never give the answer sheet or this page to an agent that writes a specification.** It then finds everything.

## Let a model write the products

One command makes a real model write both products through the application, as a person has it do that, and exports what it
wrote. That is what [numbers.md](numbers.md) is counted of.

```sh
export DEEPSEEK_API_KEY=...                  # of the model that writes; never written into a file
NEXGILE_OSS_BUDGET_USD=20 bun run oss:harness up
bun run specs:depth all                      # the four parts below, for at most 15 US dollars
bun run specs:depth count infra/.data/specs-depth/runs/<run>/new infra/.data/specs-depth/runs/<run>/existing
bun run oss:harness down
```

| Part | What the model does | Time | Cost |
| --- | --- | --- | --- |
| `new` | "Get started" with the brief, the email, the limits and the sketch, one tree of the product, and after one approval its own pages and those of all its features ([a product without code](../../specs/recovery-runs.md#a-product-without-code)). | 55 minutes | $4.30 |
| `existing` | A long run over the code of the shop, with its handbook, interview and tickets. | 95 minutes | $8 |
| `change` | Reads the meeting of 10 December into the product of `new`, changes what it decided, and then [every other place](../../specs/value-changes.md) that still has the old value and means the same. | 9 minutes | $0.60 |
| `page` | One deep page: matching an invoice with its purchase order, from the same files. | 15 minutes | $0.50 |

These are the times and costs with the quick model on 31 December 2026, with `specs.full_depth` on: about three hours and $13 in all, for
67 pages with 1,400 criteria of the invoice product and 52 pages with 900 of the shop. That of `existing` is worked out from a run that a
limit ended after $5.87, when the page of every feature was written and 16 of 20 designs were not. They depend on the model and on what the
agent does that day: a tree with more features costs more. Counting it afterwards costs about $2.50 more, most of it for the 13 cases of
every requirement.

- **Every run has an organisation of its own**, `depth-<number>`, with `owner@acme.test` as its owner. Open it in the browser to
  read, comment and compare: the command prints its address. Nothing of it is approved, and no run touches another one.
- **The questions of the agent get answers from a fixed list** ([`answers.ts`](../../../scripts/specs-depth/run/answers.ts)), else
  the one that the agent recommends, else "I do not know. Write it down as an open point." Each question about the product
  is an open question of the export, with the answer it was told.
- **The run waits for the second agent** that looks whether the pages are complete ([DPH-5](../../specs/checks.md#is-it-complete)), as a
  person does who reads the page then: before it presses **Create** on the cards, and before it accepts what was suggested in a page. Each look is a
  request of its own (`check:…`) with its time and its cost. That of a long run is in the cost of its areas' run.
- **`--budget=2.50`** is the most that a run may cost, in US dollars, with what it spent before it was stopped. The program
  between the application and the provider refuses the request that would cost more, so no dollar goes beyond it.
- **`--from=existing:write`** goes on where a run ended: after Ctrl+C, a limit, a mistake or a machine that went off. It takes the
  newest run on this machine, and the command prints the line to type. The steps are `load`, `write` and `export` for
  `new`; `load`, `plan`, `write`, `take-over` and `export` for `existing`; `load`, `read`, `take-over` and `export` for `change`; `load`, `ask` and
  `export` for `page`.
- **`--switches=none`** measures the application as every customer has it. Without it, the run switches `specs.full_depth` on for
  its own organisation. An export names what was on (`switches`), and `count` refuses to put two kinds together.
- **`--model=strong`** takes the larger model of the same provider. Without it, the quick one.
- **The export is written whatever happens**, into `infra/.data/specs-depth/runs/<run>/<part>`: `export.json`, one file for each
  page, one for each file of the material, and which request failed and why (`requests[].code`: `rate_limited`, `billing_error`,
  `service_error`, `timeout`, `run_budget` for the limit of the run itself, and so on). A second run on the same machine waits for nobody: it says that one goes on already.
- The command ends with 0 when everything was written, 3 when a limit or a person stopped it, and 1 when something failed.
- In a program: `runDepth(options, thisMachine({ say, isInterrupted }))` of
  [`run/run.ts`](../../../scripts/specs-depth/run/run.ts) and [`run/here.ts`](../../../scripts/specs-depth/run/here.ts) does the same
  and returns the folders of the exports.

## The invoice product

| File | What it is |
| --- | --- |
| [`invoice/brief.md`](invoice/brief.md) | What Tarnbeck's head of finance wants, on two pages, 24 November 2026. |
| [`invoice/meeting-10-december.vtt`](invoice/meeting-10-december.vtt) | Four people go through the brief and change three things of it. |
| [`invoice/email-auditor.eml`](invoice/email-auditor.eml) | Four remarks of the auditor on the brief. |
| [`invoice/limits.xlsx`](invoice/limits.xlsx) | Who approves how much, and which cost centre has an approver of its own. |
| [`invoice/limits.json`](invoice/limits.json) | The rows that `limits.xlsx` is made from. An agent never gets it. |
| [`invoice/sketch.png`](invoice/sketch.png) | The page of an invoice, as somebody in accounts payable drew it. |
| [`invoice/sketch.html`](invoice/sketch.html) | The page that `sketch.png` is a picture of. An agent never gets it. |

## The shop

| File | What it is |
| --- | --- |
| [`shop/handbook/`](shop/handbook/01-welcome.md) | The handbook for everybody who works at Quillfern, 20 pages. |
| [`shop/interview-customer-service.vtt`](shop/interview-customer-service.vtt) | Somebody who writes the shop asks somebody at the desk how the day is, 18 minutes. |
| [`shop/tickets.json`](shop/tickets.json) | 40 tickets, `SHP-1` to `SHP-40`, with what was said about them. |
| [`infra/dev/fixtures/depth-shop/`](../../../infra/dev/fixtures/depth-shop/README.md) | The code: five services, the shop and the desk, a queue, a database and tests, about 120 files of TypeScript. |
| [`infra/dev/fixtures/depth-shop.history.json`](../../../infra/dev/fixtures/depth-shop.history.json) | Which of 60 commits added which file, and which words a commit changed. |

The 20 pages of the handbook:

| Page | What it says |
| --- | --- |
| [1](shop/handbook/01-welcome.md) | Who the handbook is for, where the shop runs, and whom to try it as. |
| [2](shop/handbook/02-at-a-glance.md) | The numbers that customers ask for most, each with its page. |
| [3](shop/handbook/03-browse-and-filter.md) | The list of products and its four filters. |
| [4](shop/handbook/04-search.md) | What the search finds, and in which order. |
| [5](shop/handbook/05-product-page.md) | The page of a product, its stock and an offer. |
| [6](shop/handbook/06-basket.md) | The basket, with and without an account. |
| [7](shop/handbook/07-delivery.md) | What the delivery costs, how long it takes, and where we do not deliver. |
| [8](shop/handbook/08-place-an-order.md) | The checkout and the number of an order. |
| [9](shop/handbook/09-paying.md) | Paying by card, a refused card, and paying by invoice. |
| [10](shop/handbook/10-after-the-order.md) | What the shop does after an order, and when something is missing. |
| [11](shop/handbook/11-cancel-and-change.md) | Cancel an order, or change its address. |
| [12](shop/handbook/12-follow-an-order.md) | My orders, the states of an order, and what we write to a customer. |
| [13](shop/handbook/13-damaged-parcels.md) | What a customer does when something arrived damaged. |
| [14](shop/handbook/14-returns.md) | Send something back. |
| [15](shop/handbook/15-refunds.md) | When the money goes back, and how much. |
| [16](shop/handbook/16-accounts.md) | Make an account, sign in, a new password, delete the account. |
| [17](shop/handbook/17-questions.md) | What customers ask, with short answers. |
| [18](shop/handbook/18-vouchers.md) | How vouchers count, and three to try. |
| [19](shop/handbook/19-plans.md) | What does not exist yet. |
| [20](shop/handbook/20-the-desk.md) | The desk of customer service, and the nurseries. |

## The answer sheet

[`answers.json`](answers.json) has for each product:

- **`mistakes`**: 20 mistakes, and 5 traps that look like one and are none. Each has a number, a kind, its sources with file,
  line and exact words, the feature it belongs to, and what is **expected**: a `flag` (and of which kind), an
  `open-question`, a `change-everywhere`, or `nothing` for a trap. `good` and `bad` say how a specification looks in which it
  went right or wrong, for whoever judges it.
- **`features`**: what somebody of the business would call them, with their requirements. Each requirement lists the
  [cases](../../../packages/spec-model/src/requirement-cases.ts) that a specification has to answer or to ask about, and says
  for each other case why it has nothing to ask there.

A source is in one of four places (`in`): `knowledge` (this folder), `code` (`infra/dev/fixtures/depth-shop`), `tickets`, or
`history`. The words of a picture are the ones of the page it was made from. The kinds of mistakes, each with one sentence, stand in
[`scripts/specs-depth/answers.ts`](../../../scripts/specs-depth/answers.ts) (`MISTAKE_KINDS`).

## Add or change a mistake

1. Write it into the material: two sources that do not agree, or one that leaves something open. Read what stands around it. It
   must sound like something that happens at work, not like a puzzle.
2. For `limits.xlsx` and `sketch.png` edit `limits.json` and `sketch.html`, then run `bun run specs:depth make-files`.
3. For the code edit the files of the shop. If the words are a part of a commit in `depth-shop.history.json`, change them there
   too. A new file belongs to the `add` of one commit. The shop's tests must still pass.
4. Write the entry into `answers.json`, with a number that was never used. `line` may be anything for now.
5. `bun run specs:depth lines` writes the lines of today, for every entry that moved. It names the words that it cannot find, or
   finds twice.
6. `bun test ./scripts/__tests__/depth-material.test.ts` says what is still missing. It asks for exactly 20 mistakes and 5 traps
   for each product, because the targets of the plan count so: a new one replaces an old one.

When you find something in the material that contradicts something else and does not stand on the sheet, repair the material or put
it on the sheet. Otherwise an agent that finds it looks wrong.
