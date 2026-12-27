# Five templates to begin with

An empty canvas invites people to draw a team of seven agents. A team that nobody has measured can be worse than one agent, and cost
several times as much. So begin with a shape that is known to work, and [compare it with one agent](#one-agent-instead) before you release it.

Each template is a whole package on the [made-up systems](local-stack.md): agents, a workflow, a business map with its sources, limits,
approvals, policies and at least ten test cases. They lie in `packages/agent-spec/templates`.

| Template | Take it when | Do not take it when | What is fixed in it |
| --- | --- | --- | --- |
| [`fixed-flow`](#fixed-flow) | You can write down the steps before the case begins | What to look at next depends on what was found | A model works only at named steps |
| [`supervisor`](#supervisor-with-helpers) | There is much to read, and it falls into parts that need nothing of each other | One agent can read everything in a few calls | Helpers only read |
| [`side-by-side`](#side-by-side-with-a-check) | Many equal items arrive together | The items have to be compared with each other | Code checks each result before they come together |
| [`maker-reviewer`](#maker-and-reviewer) | A mistake is costly, and somebody who sees the source can find it | A rule can find the mistake. Then write the rule | The reviewer sees the source and the result, and not why the maker is sure |
| [`handover`](#handover) | Another department goes on, or other rights are needed | Both may see and do the same | One owner at a time |

When two of them fit, take the one that stands higher in this table. It has fewer agents.

Do you look for a process rather than a shape, such as leave requests or offers? The [app store](app-store.md) has these five and nine more.

**The same in all five:** a model reads and proposes. Code looks at the business system again, a rule decides, and the action has its limit
and its approval. No model decides about money.

## Try one

In Studio, a new project begins empty or with one of the five. It becomes a package with the name of your project, and you change it on the canvas, in the forms or in its files.

With the [command](command-line.md):

```sh
nexgile-agents init claims --template side-by-side   # a folder with the whole process, under your name
bun infra/dev/fake-business.ts --port 4151           # the made-up business systems, in another window
export LEDGERLY_KEY=made-up-ledgerly-key             # `curl http://127.0.0.1:4151/_dev` names all of them
nexgile-agents test claims                           # its tests, with the model of your ANTHROPIC_API_KEY
nexgile-agents test claims --against one-agent       # is it worth it that several agents work on it?
```

Before the first test, write down which systems are there for tests, in `claims/.nexgile-dev.yaml`. [Test an agent](tests.md) explains each line:

```yaml
connections:
  ledgerly:
    kind: http
    settings: { url: "http://127.0.0.1:4151/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }
```

### Make it yours

"Refund from a letter" became "a supplier wants to be paid earlier" like this. The process has other data, another rule and another action, and the
same shape. Run `nexgile-agents check` after each step: it names what does not fit yet, with the line and how to repair it.

| Step | Before | After |
| --- | --- | --- |
| 1. What the agent reads: `agents/letter-reader.yaml` | Wish, invoice, amount, reason | Wish and number of days. The instructions say what each field means |
| 2. What it is about: `ontology/objects` and `ontology/reads` | Invoice | Supplier, with the days in which we pay |
| 3. The decision: `ontology/rules` | Is the invoice paid, and by this customer? | Is the supplier active, and does it want at least 7 days? |
| 4. What is done: `ontology/actions` | Book a refund, above 500 euros with a person | Change the days, below 14 with a person. Its `check` reads the supplier again |
| 5. Who may do it: `policies` | The workflow reads invoices and books | The workflow reads suppliers and changes them |
| 6. The steps: `workflows` | Read, clear or not, look up, decide, do | The same five, with the new names |
| 7. The tests | 14 cases | 13 cases: each row of the rule, the person who says yes, no or nothing, a lost answer, an order that is hidden in the letter |

Every entry of the business map says who decided it (`source`) and who is responsible (`owner`). Change these lines too: the ones of the
template name documents that do not exist in your company.

## Fixed flow

**The example:** a customer asks in a letter for money back. `letter-reader` fills in a form: what the customer wants, which invoice, how
much and why. Then code reads the invoice, the rule `refund-allowed` decides, and `book-refund` books. Above 500 euros a person says yes
or no first.

- **Take it** for most work. The agent has no tools and no rights, one small call is enough, and a test that fails shows at which step.
- **Do not take it** when you find yourself writing a branch for each kind of letter. Then the agent has to choose, so give it tools.
- **To make it yours,** change the form in `agents/letter-reader.yaml`, the read and the action, and the rows of the rule. Then change the
  tests: they say what your process does.

## Supervisor with helpers

**The example:** a customer complains. `case-lead` asks three helpers at the same time: `customer-file` looks at the customer, `purchases`
at the invoices and `money-back` at earlier refunds. The lead says which invoice it is about and how bad it is. A rule calculates the
goodwill, and code books it.

- **Take it** when the reading takes long and can be split: many letters, several systems, long documents. Each helper sees only its own
  part, so its text stays short.
- **Do not take it** when one agent gets the same with three calls of its own tools. Each handover costs a call and can lose something.
  An example as small as this one is easily such a case, so compare it before you release it.
- **What is fixed:** the helpers read and cannot change anything. The lead has no tools; it only asks. [Teams of agents](teams.md) has all rules.

## Side by side with a check

**The example:** all claims of a day. Every claim has a `claim-reader` of its own, five at a time, and none of them sees the others. For
each result, code reads the invoice, and the rule `claim-holds` says pay, refuse or person. Only what passed is booked, one after another.

- **Take it** when the items are equal and independent. A claim that nobody can read holds up no other one, and an order that somebody hid
  in one text does not reach the others.
- **Do not take it** when the result for one item depends on another, such as "the best three of them".
- **What is fixed:** the check stands inside `each`, in front of the join. A list that is joined first and checked later shows a wrong item to
  everybody who comes after it.

## Maker and reviewer

**The example:** a supplier writes that it has a new bank account. `clerk` takes the account out of the letter. `reviewer` gets the letter
and the account, says "right" or "wrong", and writes down which account it found itself. Code compares the two accounts. When they do not
agree, the clerk reads the letter once more, with the objections. When they do not agree then, a person reads it. A person says yes to every
change, also when both agree.

- **Take it** when a mistake costs much more than one more call, and the reviewer can see in the source that something is wrong.
- **Do not take it** for what a program can check. In the example a rule compares the sender with the address that we know.
- **What is fixed:** the reviewer does not hear why the maker is sure. A reviewer that reads good reasons agrees with them.
- **Test the reviewer alone, with planted mistakes.** Five tests give it a wrong result, such as the old account or the letter of another
  company, and one gives it a right one. A reviewer that always says yes finds 0 of 5, and the release fails.

The models do not see the account numbers. The Runtime shows them a [sign](content-checks.md#signs) instead, so no model can mistype one. It
can still take the wrong one, and that is what the reviewer looks for. The word of the reviewer alone was not enough: in 7 of 60 runs,
DeepSeek said "right" to an account with a missing digit. Since code compares what both found, it was 0 of 30.

## Handover

**The example:** a customer writes to the front desk. `front-desk` knows what was bought and answers questions itself. When it is about
money, it fills in a form, and from then on the case belongs to `finance-clerk`, which may see earlier refunds. Finance proposes, a rule
checks the proposal, and code books.

- **Take it** when the second one has other rights, or when another team is responsible for its instructions and its tests.
- **Do not take it** to give one agent "less to do". Two agents with the same rights are one agent with a longer way.
- **What is fixed:** the case has one owner at a time, and what is handed over has a form. Finance gets the form and not the message, so an
  order that somebody hid in the message does not reach the agent that proposes money. A test of the front desk alone looks at the form for
  that. A form with a gap goes to a person.

## What each of them costs beside one agent

Measured on 25 December 2026 with the cases of each template, in the real program, for one case on average:

| Template | Calls of a model | One agent alone | Tokens that the models read | One agent alone | Who needs less in the example |
| --- | --- | --- | --- | --- | --- |
| [`fixed-flow`](#fixed-flow) | 1 | 3.2 | 700 | 8,100 | The template |
| [`supervisor`](#supervisor-with-helpers) | 8 | 4 | 6,500 | 6,100 | **One agent** |
| [`side-by-side`](#side-by-side-with-a-check) | 1.9 | 6.1 | 1,200 | 17,700 | The template |
| [`maker-reviewer`](#maker-and-reviewer) | 1.5 | 3 | 1,100 | 10,000 | The template |
| [`handover`](#handover) | 4 | 4.8 | 4,100 | 18,000 | The template |

- **What saves is the code and not the number of agents.** In four of the five, code does the steps, and a model is asked only where somebody has to
  read. One agent alone is asked again after every step, and reads everything once more each time.
- **The supervisor loses.** Its example has a customer with a few purchases, which one agent looks up with three calls. The helpers work at
  the same time, but the longest chain is four calls with both, so nobody waits less either. Take a supervisor when each helper has much more
  to read than here.
- **Side by side saves time too.** Five claims wait as long as one. One agent does them one after another, up to nine calls in a row.

**How it was measured.** A made-up model answers, which does every case right and one step at a time. A token is four characters of a
request. So the table says how much work there is, and nothing about how well a model does it: both solve every case here, by design. Many vendors
charge less for a text that they have just read, so the difference in money is smaller than that in tokens. `templates.integration.ts` in
`apps/agent-runtime` measures the calls and the tokens again and fails when this table is wrong.

**Who solves more**, and what it costs, only a real model shows. Measured on 26 December 2026 with two models of DeepSeek, a small one and a
large one, each test three times. "Solved" is the share of the runs that passed. "Cost" is what one case costs with the template, beside
one agent alone with the same model:

| Template | Tests | Solved, small model | One agent alone | Solved, large model | One agent alone | Cost beside one agent |
| --- | --- | --- | --- | --- | --- | --- |
| `fixed-flow` | 14 | 100% | 100% | 100% | 93% | 12% and 15% |
| `supervisor` | 12 | 100% | 100% | 97% | 97% | **178% and 184%** |
| `side-by-side` | 11 | 100% | 100% | 97% | 100% | 16% and 17% |
| `maker-reviewer` | 10 | 100% | 97% | 100% | 100% | 29% and 32% |
| `handover` | 12 | 97% | 97% | 100% | 97% | 42% and 46% |

- **The costs say the same as the tokens in the table above**, with real tokens and real prices: four cost less than one agent, and the
  supervisor costs almost twice as much.
- **Nobody solves clearly more.** The cases are easy for both models, and [at least 14](compare-versions.md) are needed to see a
  difference. A template saves money and gives you fixed steps. That it is right more often is not shown.
- **Two templates were repaired with these runs**, `handover` and `maker-reviewer`: their instructions left open what to do with an amount
  above the invoice, and with a letter that names only the account that we know. The numbers of these two are from after the repair.

The command under [Try one](#try-one) with `--against one-agent` measures the same with your model. Do it with your own cases before you
decide.

## One agent instead

For every package with several agents, `oneAgentOf` makes the same package with one agent, without a change by hand:

```ts
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import { runTests } from '@nexgile/agent-runtime/evals'

const one = oneAgentOf(pkg)
if (one.ok) await runTests(bench, one.package, { runs: 3 })
else console.log(one.message) // Together they use 130 tools, and one agent has at most 100.
```

| The team | The one agent |
| --- | --- |
| A supervisor with helpers | The supervisor does the work of its helpers itself. It has their tools and their instructions |
| Any other workflow | One agent does the whole case. It gets the steps as they stand in the file, the instructions of every agent, and a tool for each read, rule, action and question |

It has the same budget, the same actions with their limits and approvals, the same policies and the same tests. Only the answers of people
move to the step of the one agent. It is there for tests and never becomes a release.

In a package that also has workflows with one agent, only those with a team change.

**Before a release** the [test report](test-report.md#a-team-beside-one-agent) has this comparison. A team that is not clearly better than
one agent needs a person who says why it is worth it.

It is not possible, and the message says so, when

| Word | Why |
| --- | --- |
| `too_many_tools` | One agent has at most 100 tools |
| `too_long` | The instructions together are longer than one agent can have |
| `waits` | A step waits for a time or an event |
| `own_code` | A step calls a function of the company, or starts another workflow |
| `budgets_differ` | The agents have budgets in several currencies, and the workflow has none |

## A new template

1. Write the package into `packages/agent-spec/templates/<id>`, only on the connection `ledgerly` and with the model `main`.
2. Add its id and its words to `packages/agent-spec/src/templates/index.ts`, and run `bun packages/agent-spec/scripts/templates.ts`.
3. Write a made-up model for each of its agents into `apps/agent-runtime/src/package-tests/__tests__/template-workers.ts`. The test
   `templates.integration.ts` beside it runs all cases in the real program, with the team and with one agent.
